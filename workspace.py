"""Source information and local organization without modifying original records."""
import json
import math
import re
import sqlite3
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

import atlas
import atlas_cache as cache
import discovery_notebook
import release_images
from datetime import datetime, timezone

router=APIRouter(prefix='/api/workspace',tags=['Workspace'])
PATH=Path(__file__).parent/'data'/'library-organization.sqlite3'


def connect():
    PATH.parent.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(PATH,timeout=20);db.row_factory=sqlite3.Row
    db.execute('CREATE TABLE IF NOT EXISTS organization (id TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT "[]")')
    return db


def organizations():
    with connect() as db:
        return {r['id']:{'favorite':bool(r['favorite']),'tags':json.loads(r['tags'])} for r in db.execute('SELECT * FROM organization')}


class Organization(BaseModel):
    model_config=ConfigDict(extra='forbid')
    favorite:bool=False
    tags:list[str]=Field(default_factory=list,max_length=20)


@router.get('/notebook')
def notebook(q:str=Query('',max_length=300),status:Literal['all','ready','unfinished']='all',favorite:bool=False,tag:str=Query('',max_length=60),page:int=Query(1,ge=1),page_size:int=Query(24,ge=1,le=100)):
    org=organizations();rows=[]
    for note in discovery_notebook.all_notes():
        note={**note,**org.get(note['id'],{'favorite':False,'tags':[]})}
        research=note.get('research') or {}
        ready=bool(research.get('edited_narration') or research.get('story_quality')=='researched' and research.get('story')) and research.get('status') not in ('queued','researching')
        haystack=' '.join(str(v or '') for v in [note['title'],note.get('body'),research.get('identity_label'),research.get('story'),' '.join(note['tags'])]).casefold()
        if q.casefold() not in haystack or favorite and not note['favorite'] or tag and tag not in note['tags']:continue
        if status=='ready' and not ready or status=='unfinished' and ready:continue
        rows.append(note)
    total=len(rows);pages=max(1,(total+page_size-1)//page_size);page=min(page,pages)
    return {'rows':rows[(page-1)*page_size:page*page_size],'total':total,'page':page,'page_size':page_size,'pages':pages}


@router.get('/notebook-organization')
def notebook_organization():return {'items':organizations()}


@router.patch('/notebook/{ident}/organization')
def organize_note(ident:str,body:Organization):
    discovery_notebook.read(ident)
    tags=list(dict.fromkeys(t.strip() for t in body.tags if t.strip()))
    if any(len(t)>60 for t in tags):raise HTTPException(422,'Tags may contain up to 60 characters.')
    with connect() as db:
        db.execute('INSERT INTO organization(id,favorite,tags) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET favorite=excluded.favorite,tags=excluded.tags',(ident,body.favorite,json.dumps(tags)))
    return {'favorite':body.favorite,'tags':tags}


def survey_resolution(properties):
    """Derive tile sampling from valid geometry, retaining the publisher's scale."""
    def integer(key, minimum, maximum):
        value=str(properties.get(key,'')).strip()
        if not re.fullmatch(r'[0-9]{1,10}',value):return None
        number=int(value)
        return number if minimum<=number<=maximum else None

    order=integer('hips_order',0,29)
    width=integer('hips_tile_width',1,65536)
    if width is not None and width & (width-1):width=None
    try:declared=float(properties.get('hips_pixel_scale',''))
    except (TypeError,ValueError,OverflowError):declared=None
    if declared is not None and (not math.isfinite(declared) or not 0<declared<=180):declared=None
    formats=' '.join(str(properties.get('hips_tile_format','')).strip().lower().split())
    if not formats or any(value not in {'jpeg','png','fits','tsv','webp'} for value in formats.split()):formats=None
    sampling=declared
    source='hips_pixel_scale' if declared is not None else None
    if order is not None and width is not None:
        # Square root of HEALPix cell area: an approximate sampling scale,
        # not the telescope PSF, resolving power, or original detector scale.
        # hips_pixel_scale should describe this grid (HiPS 1.0 section 4.4.1),
        # but some publishers have stale values. Keep their value separately.
        sampling=math.degrees(math.sqrt(math.pi/3)/(2**order*width))
        source='healpix'
    return {'max_order':order,'hips_tile_width':width,'hips_tile_format':formats,
            'hips_pixel_scale':declared,'pixel_scale_degrees':sampling,'pixel_scale_source':source}


def survey_info(ident):
    survey=atlas.SURVEYS.get(ident)
    if not survey:raise HTTPException(404,'Unknown sky survey.')
    url=survey['url']+'/properties';properties={};item=cache.get(cache.key('tile:'+url))
    local_release=survey.get('local_release')
    metadata_path=release_images.map_file(local_release,'properties') if local_release else item['path'] if item else None
    if metadata_path:
        try:
            for line in metadata_path.read_text(encoding='utf-8').splitlines():
                if '=' in line and not line.lstrip().startswith('#'):
                    k,v=line.split('=',1);properties[k.strip()]=v.strip()
        except (OSError,UnicodeError):pass
    return {'id':ident,'name':survey['name'],'source_url':survey.get('source_url',survey['url']),
            'description':survey.get('description',''),'observation_start':properties.get('t_min'),'observation_end':properties.get('t_max'),
            'tile_release':properties.get('hips_release_date') or properties.get('hips_creation_date'),
            'last_checked':datetime.fromtimestamp(metadata_path.stat().st_mtime,timezone.utc).isoformat() if local_release else item['metadata'].get('created_at') if item else None,
            'cached':bool(local_release or item),'local':bool(local_release),'online':not atlas.CACHED_ONLY,**survey_resolution(properties),
            'coverage_fraction':properties.get('moc_sky_fraction'),
            'note':'Local PNG tiles projected from ESA’s original Gaia DR4 image. Source sampling is 81 arcseconds per pixel at the equator; the finer tile sampling adds no new detail.' if local_release else 'Checking a map refreshes its source metadata. It does not change observation dates or add a separately published survey.'}


@router.get('/surveys/{ident}')
def survey_status(ident:str):return survey_info(ident)


@router.post('/surveys/{ident}/check')
def check_survey(ident:str):
    if ident not in atlas.SURVEYS:raise HTTPException(404,'Unknown sky survey.')
    if atlas.SURVEYS[ident].get('local_release'):return survey_info(ident)
    if atlas.CACHED_ONLY:raise HTTPException(409,'Turn off cached-only mode in Downloads before checking the online source.')
    url=atlas.SURVEYS[ident]['url']+'/properties'
    try:atlas.fetch_tile(ident,'properties',url,cache.key('tile:'+url),refresh=True)
    except Exception as exc:raise HTTPException(503,'The map source could not be checked. Your cached images remain available.') from exc
    return survey_info(ident)
