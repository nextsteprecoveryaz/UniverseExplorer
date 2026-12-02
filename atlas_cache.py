"""Bounded, local cache of derived atlas files; saved packs pin their files."""
import hashlib
import json
import os
import re
import shutil
import sqlite3
import threading
import time
import atexit
from collections import OrderedDict
from contextlib import contextmanager
from copy import deepcopy
from pathlib import Path

ROOT=Path(__file__).parent/'data'/'atlas-cache'
GIB=1024**3
CACHE_LIMITS=(1,4,8,16,32,64)
LOCK=threading.RLock()
HOT_LIMIT=128*1024*1024
HOT_MAX_ITEMS=1024
TOUCH_INTERVAL=30
HOT=OrderedDict()
HOT_BYTES=0
HOT_ROOT=None
TOUCHES={}
LAST_TOUCH_FLUSH=0
SCHEMA_PATH=None


def memory_root():
    """Keep process memory scoped to this cache, including isolated test caches."""
    global HOT_ROOT,HOT_BYTES,LAST_TOUCH_FLUSH
    root=str(ROOT)
    if HOT_ROOT!=root:
        HOT.clear();TOUCHES.clear();HOT_BYTES=0;LAST_TOUCH_FLUSH=time.monotonic();HOT_ROOT=root


def forget_hot(ident):
    global HOT_BYTES
    old=HOT.pop(ident,None)
    if old:HOT_BYTES-=len(old[1])


def flush_touches(connection):
    global LAST_TOUCH_FLUSH
    if TOUCHES:
        connection.executemany('UPDATE files SET used=? WHERE id=?',[(used,ident) for ident,used in TOUCHES.items()])
        TOUCHES.clear()
    LAST_TOUCH_FLUSH=time.monotonic()


def flush_pending_touches():
    with LOCK:
        if HOT_ROOT==str(ROOT) and TOUCHES and (ROOT/'cache.sqlite3').is_file():
            try:
                with connect() as c:flush_touches(c)
            except (OSError,sqlite3.Error):pass  # Recency is advisory; saved pixels remain intact.


atexit.register(flush_pending_touches)


def signature(p):
    stat=p.stat()
    return stat.st_size,stat.st_mtime_ns,stat.st_ino


def remember(item,data,stamp):
    global HOT_BYTES
    forget_hot(item['id'])
    if len(data)>HOT_LIMIT:return
    while HOT and (HOT_BYTES+len(data)>HOT_LIMIT or len(HOT)>=HOT_MAX_ITEMS):
        forget_hot(next(iter(HOT)))
    HOT[item['id']]=({**item,'metadata':deepcopy(item['metadata'])},data,stamp)
    HOT_BYTES+=len(data)

def read_limit():
    try:
        value=json.loads((ROOT/'settings.json').read_text(encoding='utf-8'))['limit_gib']
        if type(value) is int and value in CACHE_LIMITS:return value*GIB
    except (OSError,ValueError,KeyError,TypeError):pass
    return 8*GIB

LIMIT=read_limit()

def set_limit(gib):
    """Persist a quota without allocating disk space or removing existing downloads."""
    global LIMIT
    if type(gib) is not int or gib not in CACHE_LIMITS:raise ValueError('Choose a supported cache size.')
    with LOCK,connect() as c:
        used=c.execute('SELECT coalesce(sum(size),0) FROM files').fetchone()[0]
        if gib*GIB<used:raise ValueError('Choose a cache size at least as large as the files already stored.')
        tmp=ROOT/'settings.json.part'
        tmp.write_text(json.dumps({'limit_gib':gib})+'\n',encoding='utf-8')
        os.replace(tmp,ROOT/'settings.json')
        LIMIT=gib*GIB
    return status()

def key(value):return hashlib.sha256(value.encode()).hexdigest()

@contextmanager
def connect():
    global SCHEMA_PATH
    ROOT.mkdir(parents=True,exist_ok=True)
    db=ROOT/'cache.sqlite3';initialize=SCHEMA_PATH!=db or not db.exists()
    c=sqlite3.connect(ROOT/'cache.sqlite3',timeout=20);c.row_factory=sqlite3.Row
    try:
        if initialize:
            c.executescript('''CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,size INTEGER,used REAL,mime TEXT,metadata TEXT);
            CREATE TABLE IF NOT EXISTS pins(pack TEXT,id TEXT,PRIMARY KEY(pack,id));
            CREATE TABLE IF NOT EXISTS packs(id TEXT PRIMARY KEY,payload TEXT);''')
            SCHEMA_PATH=db
        with c:yield c
    finally:c.close()

def path(ident):
    if not re.fullmatch('[a-f0-9]{64}',ident):raise ValueError('Invalid cache identifier.')
    return ROOT/ident

def get(ident):
    p=path(ident)
    with LOCK,connect() as c:
        memory_root();flush_touches(c)
        r=c.execute('SELECT * FROM files WHERE id=?',(ident,)).fetchone()
        try:present=r and p.stat().st_size==r['size']
        except OSError:present=False
        if not present:
            forget_hot(ident);return None
        c.execute('UPDATE files SET used=? WHERE id=?',(time.time(),ident))
        return {'id':ident,'size':r['size'],'mime':r['mime'],'metadata':json.loads(r['metadata']),'path':p}


def read(ident):
    """Read exact tile bytes with a bounded hot cache; never serve deleted files.

    Frequent hits update LRU timestamps in memory. Flush in batches or before
    cache mutations so eviction still respects recently visited sky fields.
    """
    p=path(ident)
    with LOCK:
        memory_root()
        cached=HOT.get(ident)
        if cached:
            item,data,stamp=cached
            try:current=signature(p)
            except OSError:current=None
            if current==stamp:
                HOT.move_to_end(ident);TOUCHES[ident]=time.time()
                if len(TOUCHES)>=4096 or time.monotonic()-LAST_TOUCH_FLUSH>=TOUCH_INTERVAL:
                    with connect() as c:flush_touches(c)
                return {**item,'metadata':deepcopy(item['metadata'])},data
            forget_hot(ident)
        item=get(ident)
        if not item:return None
        try:
            before=signature(p);data=p.read_bytes();after=signature(p)
        except OSError:return None
        if before!=after or len(data)!=item['size']:return None
        remember(item,data,after)
        return item,data


def put(ident,data,mime,metadata=None,pin=None):
    p=path(ident)
    data=bytes(data)
    encoded=json.dumps(metadata or {},allow_nan=False)
    with LOCK:
        memory_root()
        with connect() as c:
            flush_touches(c)
            old=c.execute('SELECT size FROM files WHERE id=?',(ident,)).fetchone()
            total=c.execute('SELECT coalesce(sum(size),0) FROM files').fetchone()[0]-(old[0] if old else 0)
            victims=[]
            if total+len(data)>LIMIT:
                victims=c.execute('SELECT id,size FROM files WHERE id!=? AND id NOT IN (SELECT id FROM pins) ORDER BY used',(ident,)).fetchall()
                if total+len(data)-sum(r['size'] for r in victims)>LIMIT:raise ValueError('The atlas cache is full of saved downloads. Increase its size in Downloads & cache or remove a download pack.')
            for r in victims:
                if total+len(data)<=LIMIT:break
                forget_hot(r['id'])
                path(r['id']).unlink(missing_ok=True);c.execute('DELETE FROM files WHERE id=?',(r['id'],));total-=r['size']
            forget_hot(ident)
            tmp=p.with_suffix('.part');tmp.write_bytes(data);os.replace(tmp,p)
            c.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?)',(ident,len(data),time.time(),mime,encoded))
            if pin:c.execute('INSERT OR IGNORE INTO pins VALUES(?,?)',(pin,ident))
        # Publish process-memory entries only after the tracking row commits.
        item={'id':ident,'size':len(data),'mime':mime,'metadata':json.loads(encoded),'path':p}
        remember(item,data,signature(p))
        return item

def pin(pack,ident):
    with LOCK,connect() as c:
        if c.execute('SELECT 1 FROM files WHERE id=?',(ident,)).fetchone():c.execute('INSERT OR IGNORE INTO pins VALUES(?,?)',(pack,ident))

def save_pack(pack):
    with LOCK,connect() as c:c.execute('INSERT OR REPLACE INTO packs VALUES(?,?)',(pack['id'],json.dumps(pack,allow_nan=False)))

def packs():
    with LOCK,connect() as c:return [json.loads(r[0]) for r in c.execute('SELECT payload FROM packs ORDER BY rowid DESC')]

def remove_pack(ident):
    with LOCK,connect() as c:
        c.execute('DELETE FROM pins WHERE pack=?',(ident,));c.execute('DELETE FROM packs WHERE id=?',(ident,))

def status():
    with LOCK,connect() as c:
        total,count=c.execute('SELECT coalesce(sum(size),0),count(*) FROM files').fetchone()
        pinned=c.execute('SELECT coalesce(sum(size),0) FROM files WHERE id IN (SELECT id FROM pins)').fetchone()[0]
    return {'bytes':total,'files':count,'pinned_bytes':pinned,'limit_bytes':LIMIT,'disk_free_bytes':shutil.disk_usage(ROOT).free,'packs':packs()}
