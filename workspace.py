"""Source information and local organization without modifying original records."""
import json
import sqlite3
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

import atlas
import atlas_cache as cache
import discovery_notebook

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


def survey_info(ident):
    survey=atlas.SURVEYS.get(ident)
    if not survey:raise HTTPException(404,'Unknown sky survey.')
    url=survey['url']+'/properties';properties={};item=cache.get(cache.key('tile:'+url))
    if item:
        try:
            for line in item['path'].read_text(encoding='utf-8').splitlines():
                if '=' in line and not line.lstrip().startswith('#'):
                    k,v=line.split('=',1);properties[k.strip()]=v.strip()
        except (OSError,UnicodeError):pass
    return {'id':ident,'name':survey['name'],'source_url':survey.get('source_url',survey['url']),
            'description':survey.get('description',''),'observation_start':properties.get('t_min'),'observation_end':properties.get('t_max'),
            'tile_release':properties.get('hips_release_date') or properties.get('hips_creation_date'),
            'last_checked':item['metadata'].get('created_at') if item else None,
            'cached':bool(item),'online':not atlas.CACHED_ONLY,'max_order':properties.get('hips_order'),
            'pixel_scale_degrees':properties.get('hips_pixel_scale'),
            'coverage_fraction':properties.get('moc_sky_fraction'),
            'note':'Checking a map refreshes its source metadata. It does not change observation dates or add a separately published survey.'}


@router.get('/surveys/{ident}')
def survey_status(ident:str):return survey_info(ident)


@router.post('/surveys/{ident}/check')
def check_survey(ident:str):
    if atlas.CACHED_ONLY:raise HTTPException(409,'Turn off cached-only mode in Downloads before checking the online source.')
    if ident not in atlas.SURVEYS:raise HTTPException(404,'Unknown sky survey.')
    url=atlas.SURVEYS[ident]['url']+'/properties'
    try:atlas.fetch_tile(ident,'properties',url,cache.key('tile:'+url),refresh=True)
    except Exception as exc:raise HTTPException(503,'The map source could not be checked. Your cached images remain available.') from exc
    return survey_info(ident)
