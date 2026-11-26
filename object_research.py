"""Permanent object stories, independent of notebooks, tours and paid audio."""
import asyncio
import hashlib
import json
from pathlib import Path
import re
import threading
from copy import deepcopy

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field

import elevenlabs_narration as voice
import expeditions
from integrations import now
import tour_stories

ROOT=Path(__file__).parent/'data'/'object-research'
router=APIRouter(prefix='/api/object-research',tags=['Saved object research'])
_inflight={}
LOCK=threading.RLock()


class Target(expeditions.Strict):
    id:str=Field(min_length=1,max_length=400)
    name:str=Field(min_length=1,max_length=200)
    catalog:str=Field(min_length=1,max_length=100)
    ra:float=Field(ge=0,lt=360)
    dec:float=Field(ge=-90,le=90)
    type:str=Field(default='',max_length=200)
    source_url:str=Field(default='',max_length=2000)


class Lookup(expeditions.Strict):
    target:Target


class Research(Lookup):
    retry:bool=False
    refresh:bool=False
    revision:int|None=Field(default=None,ge=1)


class StoryEdit(expeditions.Strict):
    revision:int=Field(ge=1)
    title:str=Field(min_length=3,max_length=160)
    narration:str=Field(min_length=80,max_length=3500)


class MetadataEdit(expeditions.Strict):
    revision:int=Field(ge=1)
    favorite:bool=False
    tags:list[str]=Field(default_factory=list,max_length=20)


class AddToTour(expeditions.Strict):
    view:expeditions.View
    route_id:str|None=Field(default=None,pattern=r'^[a-f0-9]{32}$')
    route_revision:int|None=Field(default=None,ge=1)
    title:str=Field(default='My object tour',min_length=1,max_length=200)


def object_id(target):
    # Canonical catalog identifiers survive panning, zoom, survey changes and restarts.
    canonical=lambda s:re.sub(r'\b(m|ngc|ic)[ -]+(\d+)\b',r'\1 \2',' '.join(s.casefold().split()))
    return hashlib.sha256(json.dumps([canonical(target.catalog),canonical(target.id)],ensure_ascii=False).encode()).hexdigest()


def canonical_name(target):
    """Only merge checked aliases, never a merely nearby star/galaxy component."""
    import destination_catalog
    import object_map
    def clean(value):
        value=re.sub(r'^simbad:', '',value.strip(),flags=re.I)
        return re.sub(r'[^\w]+','',value.casefold())
    labels={clean(target.id),clean(target.name)}
    for d in destination_catalog.DESTINATIONS:
        known={clean(d['id']),clean(d['name']),clean(d['research_name']),clean(d['object_id'])}
        if labels&known and object_map.separation(target.ra,target.dec,d['ra'],d['dec'])<=.01:
            return 'object:'+clean(d['object_id'])
    if target.catalog.casefold()=='simbad' or target.id.casefold().startswith('simbad:'):
        return 'object:'+clean(target.id)
    return target.catalog.casefold()+':'+clean(target.id)


def find_saved(target):
    """Keep all legacy files and paid clips; reuse the best existing alias record."""
    direct=read(object_id(target))
    key=canonical_name(target);matches=[direct] if direct else []
    for path in ROOT.glob('*.json'):
        if not re.fullmatch(r'[a-f0-9]{64}',path.stem) or (direct and path.stem==direct['id']):continue
        try:
            saved=read(path.stem)
            if canonical_name(Target.model_validate(saved['target']))==key:matches.append(saved)
        except HTTPException:continue
    return max(matches,key=lambda r:(bool(r.get('research')),r.get('updated_at',r.get('created_at','')))) if matches else None


def remember_revision(saved):
    history=list(saved.get('versions',[]))
    if saved.get('research') and not any(v['revision']==saved['revision'] for v in history):
        history.append({k:deepcopy(saved.get(k)) for k in ('revision','research','voice_id','updated_at')})
    return history


def path_for(ident):
    if not re.fullmatch(r'[a-f0-9]{64}',ident):raise HTTPException(404,'Object research not found.')
    return ROOT/(ident+'.json')


def read(ident):
    path=path_for(ident)
    if not path.exists():return None
    try:
        saved=json.loads(path.read_text(encoding='utf-8'))
        if object_id(Target.model_validate(saved['target']))!=ident or saved['id']!=ident:raise ValueError()
        if saved.get('research'):
            r=saved['research']
            if tour_stories.spoken_text(tour_stories.Story.model_validate(r['story']))!=r['narration']:raise ValueError()
        return saved
    except (ValueError,TypeError,KeyError,OSError):
        raise HTTPException(409,'Saved object research needs repair. Keep its files; it will not be overwritten or regenerated automatically.') from None


def write(saved):
    try:voice.atomic_json(path_for(saved['id']),saved)
    except OSError:raise HTTPException(500,'Could not save object research on this PC. Check available disk space.') from None


def require_research(ident):
    saved=read(ident)
    if not saved or not saved.get('research'):raise HTTPException(409,'Research this object first. Its saved story is used unchanged for narration and tours.')
    return saved


def document(saved,ident):
    if not saved:return {'id':ident,'status':'empty','research':None,'audio':None,'error':None}
    result={**saved,'status':'researching' if ident in _inflight else 'ready' if saved.get('research') else 'unfinished',
            'audio':None,'audio_error':None,'audio_status':'empty'}
    result.update(favorite=saved.get('favorite',False),tags=saved.get('tags',[]),aliases=sorted(set(saved.get('aliases',[])+[saved['target']['name'],saved['target']['id']])))
    if saved.get('research'):
        spec=voice.identity(voice.ClipRequest(text=saved['research']['narration']),saved['voice_id'])
        key=voice.cache_key(spec)
        try:result['audio']=voice.cached_clip(spec,key)
        except HTTPException as error:result['audio_error']=error.detail
        result['audio_status']='ready' if result['audio'] else 'creating' if key in voice._inflight else 'empty'
    return result


@router.post('/lookup')
async def lookup(body:Lookup):
    saved=find_saved(body.target)
    return document(recover_saved(saved),saved['id'] if saved else object_id(body.target))


def recover_saved(saved):
    # Reopening a failed card can recover paid-for output after a parser fix.
    # This never requests new research or audio and never changes a ready story.
    if not saved or saved.get('research') or saved['id'] in _inflight:return saved
    try:research=tour_stories.recover_cache(saved['context'])
    except tour_stories.ResearchValidationError as error:
        message=tour_stories.validation_message(error).replace('Replay narration','Retry research')
        if saved.get('error')!=message:
            saved={**saved,'error':message};write(saved)
        return saved
    except OSError:raise HTTPException(500,'Could not recover saved research on this PC. Check available disk space.') from None
    if research:
        saved={**saved,'research':research,'error':None,'updated_at':now()}
        write(saved)
    return saved


async def generate(saved,retry):
    try:
        research=await tour_stories.research_context(saved['context'],retry)
        with LOCK:
            latest=read(saved['id']) or saved
            versions=remember_revision(latest)
            saved={**latest,'context':saved['context'],'research':research,'error':None,'updated_at':now(),
                   'versions':versions,'revision':latest['revision']+(1 if latest.get('research') else 0)}
            write(saved)
        result=document(saved,saved['id']);result['status']='ready';return result
    except HTTPException as error:
        # Research is durable before audio is even possible. A failure cannot erase it.
        with LOCK:
            saved=read(saved['id']) or saved
            saved['error']=str(error.detail).replace('Replay narration','Retry research').replace('Replay explicitly','Retry research explicitly')
            write(saved)
        raise HTTPException(error.status_code,saved['error']) from None


@router.post('/research')
async def research(body:Research):
    saved=find_saved(body.target);ident=saved['id'] if saved else object_id(body.target)
    if saved and saved.get('research') and not body.refresh:return document(saved,ident)
    if body.refresh and (not saved or saved['revision']!=body.revision):raise HTTPException(409,'This research changed. Reload the saved story before refreshing.')
    task=_inflight.get(ident)
    if task is None:
        if saved is None:
            target=body.target.model_dump()
            context={'version':tour_stories.VERSION,'scope':'object','ra':target['ra'],'dec':target['dec'],'fov':.01,
                     'target_hint':tour_stories.normalize_name(target['name']),'catalog':target['catalog'],
                     'classification':target['type'],'publisher_url':target['source_url']}
            saved={'id':ident,'revision':1,'target':target,'context':context,'research':None,'error':None,
                   'voice_id':voice.settings()['voice_id'],'created_at':now(),'aliases':[target['name'],target['id']]}
            write(saved)
        elif body.refresh:
            saved={**saved,'context':{**saved['context'],'refresh_revision':saved['revision']+1}}
        task=asyncio.create_task(generate(saved,body.retry));_inflight[ident]=task
        def completed(done):
            if _inflight.get(ident) is done:_inflight.pop(ident,None)
            if not done.cancelled():done.exception()
        task.add_done_callback(completed)
    return await asyncio.shield(task)


@router.post('/clip')
async def tour_clip(guide:expeditions.ObjectGuide):
    # Exported tours contain the script and voice; they also work without the object library.
    return await voice.clip_for_voice(voice.ClipRequest(text=guide.narration),guide.voice_id)


@router.get('')
def library(q:str='',status:str='all',favorite:bool=False,tag:str=Query('',max_length=60),page:int=Query(1,ge=1),page_size:int=Query(24,ge=1,le=100)):
    rows=[];best={};damaged=0
    def rank(saved):return (bool(saved.get('research')),saved.get('updated_at',saved.get('created_at','')))
    for path in sorted(ROOT.glob('*.json'),key=lambda p:p.stat().st_mtime,reverse=True):
        if not re.fullmatch(r'[a-f0-9]{64}',path.stem):continue
        try:
            saved=read(path.stem);key=canonical_name(Target.model_validate(saved['target']))
            if key not in best or rank(saved)>rank(best[key]):best[key]=saved
        except HTTPException:damaged+=1
    for saved in sorted(best.values(),key=lambda r:r.get('updated_at',r.get('created_at','')),reverse=True):
        try:
            # Resolve aliases before filtering so an unfinished alias cannot hide
            # the reusable biography or appear as a second unfinished object.
            record=document(saved,saved['id'])
            haystack=json.dumps([record['target'],record['aliases'],record['tags']],ensure_ascii=False).casefold()
            if q.casefold() not in haystack or (favorite and not record['favorite']):continue
            if tag and tag.casefold() not in [t.casefold() for t in record['tags']]:continue
            if status=='ready' and not record.get('research'):continue
            if status=='audio' and not record.get('audio'):continue
            if status=='unfinished' and record.get('research'):continue
            rows.append(record)
        except HTTPException:damaged+=1
    start=(page-1)*page_size
    return {'rows':rows[start:start+page_size],'total':len(rows),'page':page,'page_size':page_size,'pages':max(1,(len(rows)+page_size-1)//page_size),'damaged':damaged}


@router.patch('/{ident}/metadata')
def edit_metadata(ident:str,body:MetadataEdit):
    with LOCK:
        saved=read(ident)
        if not saved:raise HTTPException(404,'Object research not found.')
        if saved['revision']!=body.revision:raise HTTPException(409,'This object changed. Reload before saving.')
        tags=list(dict.fromkeys(t.strip()[:60] for t in body.tags if t.strip()))
        saved={**saved,'favorite':body.favorite,'tags':tags,'revision':saved['revision']+1,'updated_at':now()};write(saved)
        return document(saved,ident)


@router.put('/{ident}/story')
def edit_saved_story(ident:str,body:StoryEdit):
    with LOCK:
        saved=require_research(ident)
        if ident in _inflight or saved['revision']!=body.revision:raise HTTPException(409,'This research changed or is being refreshed. Reopen the editor.')
        sources=saved['research']['sources'];urls=[s['url'] for s in sources][:5]
        try:
            story=tour_stories.Story(title=body.title,identified=saved['research']['story']['identified'],
                paragraphs=[tour_stories.Paragraph(text=p.strip(),source_urls=urls) for p in re.split(r'\n\s*\n',body.narration) if p.strip()])
            narration=tour_stories.spoken_text(story)
        except ValueError:raise HTTPException(422,'Use three to five complete prose paragraphs, 100–420 words total, without URLs, headings or technical coordinate labels.') from None
        research={**saved['research'],'story':story.model_dump(),'narration':narration,'created_at':now(),'provider':'User-edited saved research','edited':True}
        saved={**saved,'versions':remember_revision(saved),'research':research,'revision':saved['revision']+1,'updated_at':now()};write(saved)
        return document(saved,ident)


@router.get('/{ident}/versions')
def versions(ident:str):
    saved=require_research(ident)
    rows=[*saved.get('versions',[]),{k:saved.get(k) for k in ('revision','research','voice_id','updated_at')}]
    for row in rows:
        spec=voice.identity(voice.ClipRequest(text=row['research']['narration']),row['voice_id'])
        try:row['audio']=voice.cached_clip(spec,voice.cache_key(spec))
        except HTTPException:row['audio']=None
    return {'rows':rows}


@router.get('/{ident}/tour-usage')
def tour_usage(ident:str):
    require_research(ident);rows=[]
    with expeditions.connect() as connection:
        for row in connection.execute('SELECT * FROM routes'):
            route=expeditions.document(row)
            if any(s.get('guide',{} ) and s['guide'].get('research_id')==ident for s in route['stops']):
                rows.append({k:route[k] for k in ('id','title','revision')})
    return {'rows':rows}


class Adopt(expeditions.Strict):
    route_id:str=Field(pattern=r'^[a-f0-9]{32}$')
    revision:int=Field(ge=1)


@router.post('/{ident}/adopt')
def adopt_story(ident:str,body:Adopt):
    saved=require_research(ident);route=expeditions.read(body.route_id)
    payload={k:route[k] for k in ('title','description','kind','stops','track')};payload['revision']=body.revision
    for stop in payload['stops']:
        guide=stop.get('guide')
        if guide and guide.get('research_id')==ident:
            guide.update(narration=saved['research']['narration'],description=saved['research']['narration'],sources=saved['research']['sources'],
                         research_revision=saved['revision'],researched_at=saved['research']['created_at'],voice_id=saved['voice_id'])
    return expeditions.update_route(body.route_id,expeditions.Update(**payload))


@router.get('/{ident}')
async def get_research(ident:str):
    saved=recover_saved(read(ident))
    if not saved:raise HTTPException(404,'Object research not found.')
    return document(saved,ident)


@router.post('/{ident}/narration')
async def create_narration(ident:str):
    saved=require_research(ident)
    return await voice.clip_for_voice(voice.ClipRequest(text=saved['research']['narration']),saved['voice_id'])


@router.post('/{ident}/tour')
def add_to_tour(ident:str,body:AddToTour):
    saved=require_research(ident);r=saved['research'];target=saved['target']
    guide=expeditions.ObjectGuide(research_id=ident,research_revision=saved['revision'],narration=r['narration'],
        description=r['narration'],sources=r['sources'],identity_label=target['name'],researched_at=r['created_at'],voice_id=saved['voice_id'])
    view=body.view.model_dump();view.update(ra=target['ra'],dec=target['dec'])
    stop=expeditions.Stop(**view,title=r['story']['title'],guide=guide,hold=30)
    if not body.route_id:
        return expeditions.create(expeditions.Route(title=body.title,description='Saved object stories with source links and reusable ElevenLabs narration.',stops=[stop]))
    route=expeditions.read(body.route_id)
    if route['kind']!='waypoints':raise HTTPException(422,'Choose a waypoint tour; recordings cannot contain object stops.')
    if route['revision']!=body.route_revision:raise HTTPException(409,'This tour changed. Reopen Add to tour before saving.')
    if len(route['stops'])>=100:raise HTTPException(422,'This tour already has 100 stops. Choose another tour.')
    payload={k:route[k] for k in ('title','description','kind','stops','track','revision')}
    payload['stops']=[*payload['stops'],stop.model_dump()]
    return expeditions.update_route(body.route_id,expeditions.Update(**payload))
