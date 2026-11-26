"""Prepare reusable tour stories/audio and portable, credential-free ZIP packages."""
import asyncio
import hashlib
import io
import json
from pathlib import Path
import re
import uuid
import zipfile
from copy import deepcopy

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import Field
from PIL import Image

import expeditions
import elevenlabs_narration as voice
import object_research
import science
import tour_stories
import tour_surveys
from integrations import now

router=APIRouter(prefix='/api/tour-packages',tags=['Tour preparation and backup'])
ROOT=Path(__file__).parent/'data'/'tour-preparation'
ACTIVE={}
MAX_PACKAGE=256*1024*1024
MAX_FILE=32*1024*1024


class Prepare(expeditions.Strict):
    revision:int=Field(ge=1)
    survey:str='saved'
    audio:bool=True
    generate_missing:bool=True


class PinnedClip(expeditions.Strict):
    text:str=Field(min_length=1,max_length=3500)
    voice_id:str=Field(pattern=r'^[A-Za-z0-9]{10,64}$')


def payload(route):return {k:route[k] for k in expeditions.Route.model_fields}


def guide_ready(guide):
    return bool(guide and (guide.get('research_id') or guide.get('edited') or guide.get('story_quality') in ('researched','authored')))


def clip_spec(stop,text):
    selected=(stop.get('guide') or {}).get('voice_id') or voice.settings()['voice_id']
    return voice.identity(voice.ClipRequest(text=text),selected)


def cached_story(stop):
    guide=stop.get('guide')
    if guide_ready(guide) and (not guide.get('story_survey') or guide['story_survey']==stop['survey']):return {'narration':guide['narration'],'sources':guide.get('sources',[]),'preserved':True}
    target=None
    if guide and guide.get('note_id'):
        import discovery_notebook
        try:
            note=discovery_notebook.read(guide['note_id']);r=note['research']
            obj=discovery_notebook.selected_object(r,r.get('selected_id'))
            if obj:target=discovery_notebook.target_for(obj)
        except HTTPException:pass
    elif (stop.get('source') or {}).get('kind')=='featured':
        obj=expeditions.resolve_source(stop['source'])
        if obj and obj.get('available'):target=object_research.Target(id=obj['id'],name=obj['name'],catalog=obj['catalog'],ra=obj['ra'],dec=obj['dec'],type=obj.get('type',''),source_url=obj.get('source_url',''))
    if target:
        saved=object_research.find_saved(target)
        if saved and saved.get('research'):return saved['research']
    context=tour_stories.context_for(expeditions.Stop.model_validate(stop))
    return tour_stories.read_cache(tour_stories.cache_key(context),context)


def status_for(route,survey='saved'):
    try:effective=tour_surveys.clone_route(route,survey)
    except ValueError as error:raise HTTPException(422,str(error)) from None
    rows=[]
    for i,stop in enumerate(effective['stops']):
        error=None;story=None;audio=None
        guide=stop.get('guide') or {}
        frozen=guide_ready(guide) and (not guide.get('story_survey') or guide['story_survey']==stop['survey'])
        try:
            story=cached_story(stop)
            if story:
                playback=stop if frozen else {**stop,'guide':freeze_story(stop,story,persist=False)}
                spec=clip_spec(playback,story['narration']);audio=voice.cached_clip(spec,voice.cache_key(spec))
        except HTTPException as problem:error=problem.detail
        snapshot=False
        if guide.get('image_id'):
            try:snapshot=science.metadata(guide['image_id'])['sha256']==guide.get('image_sha256')
            except (ValueError,KeyError,OSError):pass
        rows.append({'index':i,'title':stop['title'],'survey':stop['survey'],'story_ready':bool(story),'audio_ready':bool(audio),
                     'story_frozen':frozen,'snapshot_ready':snapshot,'error':error})
    return {'route_id':route['id'],'revision':route['revision'],'title':route['title'],'survey':survey,'rows':rows,
            'stories_missing':sum(not r['story_ready'] for r in rows),'audio_missing':sum(not r['audio_ready'] for r in rows),
            'stories_to_save':sum(r['story_ready'] and not r['story_frozen'] for r in rows),
            'ready':bool(rows) and all(r['story_ready'] and r['story_frozen'] and r['audio_ready'] and not r['error'] for r in rows),
            'note':'Preparation saves stories and ElevenLabs audio. Map tiles load from the selected survey; missing coverage stays empty. ZIP packages include existing snapshots and audio, not a full offline sky survey.'}


def job_path(ident):
    if not re.fullmatch(r'[a-f0-9]{32}',ident):raise HTTPException(404,'Preparation job not found.')
    return ROOT/(ident+'.json')


def save_job(job):voice.atomic_json(job_path(job['id']),job)


async def shutdown():
    """Finish the current bounded provider call so already-paid output is saved."""
    active=list(ACTIVE.values())
    for entry in active:entry['job']['cancelled']=True;save_job(entry['job'])
    if active:await asyncio.gather(*(entry['task'] for entry in active),return_exceptions=True)


def read_job(ident):
    path=job_path(ident)
    if not path.exists():raise HTTPException(404,'Preparation job not found.')
    value=json.loads(path.read_text(encoding='utf-8'))
    if value['state'] in ('queued','running') and ident not in ACTIVE:value={**value,'state':'interrupted','message':'Preparation stopped when the app restarted. Saved stories and audio remain reusable.'}
    return value


def freeze_story(stop,story,*,persist=True):
    """Build a frozen guide; export/preflight may reuse it without writing files."""
    text=story['narration'];sources=story.get('sources',[])
    old=stop.get('guide') or {}
    if old.get('note_id'):
        guide={**old,'narration':text,'description':text,'sources':sources,'story_quality':'researched','voice_id':old.get('voice_id') or voice.settings()['voice_id'],'story_survey':story.get('context',{}).get('survey')}
        return expeditions.NotebookGuide.model_validate(guide).model_dump()
    target=object_research.Target(id='field:'+hashlib.sha256(json.dumps({k:stop[k] for k in ('ra','dec','fov','survey')},sort_keys=True).encode()).hexdigest(),
        name=story.get('story',{}).get('title',stop['title']),catalog='Prepared tour field',ra=stop['ra'],dec=stop['dec'])
    saved=None
    if story.get('context',{}).get('scope')=='object':
        for path in object_research.ROOT.glob('*.json'):
            if not re.fullmatch(r'[a-f0-9]{64}',path.stem):continue
            try:
                existing=object_research.read(path.stem)
                if (existing.get('research') or {}).get('narration')==text and existing['context']==story['context']:
                    saved=existing;break
            except HTTPException:continue
    with object_research.LOCK:
        saved=saved or object_research.find_saved(target)
        if not saved:
            saved={'id':object_research.object_id(target),'target':target.model_dump(),'revision':1,'context':story.get('context',{}),
                   'research':story,'voice_id':voice.settings()['voice_id'],'created_at':now(),'updated_at':now(),'aliases':[stop['title']]}
            if persist:object_research.write(saved)
        elif (saved.get('research') or {}).get('narration')!=text:
            saved={**saved,'versions':object_research.remember_revision(saved),'revision':saved['revision']+1,
                   'research':story,'context':story.get('context',{}),'updated_at':now(),'error':None}
            if persist:object_research.write(saved)
    return expeditions.ObjectGuide(research_id=saved['id'],research_revision=saved['revision'],narration=text,description=text,sources=sources,
        identity_label=saved['target']['name'],researched_at=story.get('created_at',now()),voice_id=saved['voice_id'],story_survey=story.get('context',{}).get('survey')).model_dump()


async def prepare_work(job,request):
    try:
        route=expeditions.read(job['route_id']);job['state']='running';save_job(job)
        for i in range(len(route['stops'])):
            if job.get('cancelled'):break
            effective=tour_surveys.clone_route(route,request.survey);stop=effective['stops'][i]
            job.update(index=i,message=f'Preparing stop {i+1} of {len(route["stops"])}: {stop["title"]}');save_job(job)
            story=cached_story(stop)
            if not story:
                if not request.generate_missing:raise HTTPException(409,'A cached story is no longer available. Check preparation again; no new research was requested.')
                story=await tour_stories.story(tour_stories.Request(stop=stop,retry=True))
            if not guide_ready(stop.get('guide')) or ((stop.get('guide') or {}).get('story_survey') and stop['guide']['story_survey']!=stop['survey']):
                changed=payload(route);changed['stops'][i]['guide']=freeze_story(stop,story)
                route=expeditions.update_route(route['id'],expeditions.Update(**changed,revision=route['revision']))
                job['route_revision']=route['revision'];save_job(job)
                stop=route['stops'][i]
            if request.audio and not job.get('cancelled'):
                spec=clip_spec(stop,story['narration'])
                if not request.generate_missing and not voice.cached_clip(spec,voice.cache_key(spec)):
                    raise HTTPException(409,'A cached recording is no longer available. Check preparation again; no new audio was requested.')
                await voice.clip_for_voice(voice.ClipRequest(text=story['narration']),spec['voice_id'])
            job['completed']=i+1;save_job(job)
        job.update(state='cancelled' if job.get('cancelled') else 'complete',message='Remaining preparation cancelled; completed work is saved.' if job.get('cancelled') else 'Tour preparation saved on this PC.',finished_at=now())
    except Exception as error:
        job.update(state='failed',message=str(error.detail) if isinstance(error,HTTPException) else 'Preparation could not finish. Completed stories and recordings remain saved.',finished_at=now())
    finally:save_job(job);ACTIVE.pop(job['id'],None)


@router.get('/jobs')
def jobs():return {'rows':[read_job(p.stem) for p in sorted(ROOT.glob('*.json'),key=lambda p:p.stat().st_mtime,reverse=True)[:50] if re.fullmatch(r'[a-f0-9]{32}',p.stem)]}


@router.get('/jobs/{ident}')
def get_job(ident:str):return read_job(ident)


@router.post('/jobs/{ident}/cancel')
def cancel_job(ident:str):
    job=ACTIVE.get(ident,{}).get('job')
    if job:job['cancelled']=True;save_job(job)
    return read_job(ident)


@router.post('/clip')
async def pinned_clip(body:PinnedClip):return await voice.clip_for_voice(voice.ClipRequest(text=body.text),body.voice_id)


@router.get('/{route_id}/status')
def check(route_id:str,survey:str='saved'):return status_for(expeditions.read(route_id),survey)


@router.post('/{route_id}/prepare',status_code=202)
async def prepare(route_id:str,body:Prepare):
    route=expeditions.read(route_id)
    if route['kind']!='waypoints' or not route['stops']:raise HTTPException(422,'Choose a waypoint tour with at least one stop.')
    if route['revision']!=body.revision:raise HTTPException(409,'The route changed. Check preparation again before starting.')
    status_for(route,body.survey)
    for active in ACTIVE.values():
        if active['job']['route_id']==route_id:return active['job']
    job={'id':uuid.uuid4().hex,'route_id':route_id,'route_revision':route['revision'],'title':route['title'],'state':'queued','completed':0,
         'total':len(route['stops']),'survey':body.survey,'created_at':now(),'cancelled':False,'message':'Preparation queued.'}
    save_job(job);task=asyncio.create_task(prepare_work(job,body));ACTIVE[job['id']]={'job':job,'task':task}
    return job


def json_bytes(value):return json.dumps(value,ensure_ascii=False,allow_nan=False,indent=2).encode('utf-8')


def export_bytes(route):
    portable=deepcopy(payload(route))
    for stop in portable['stops']:
        # Do not replace a frozen or legacy guide. For a stop without a guide,
        # take any already-paid story from local caches into this portable copy.
        if not stop.get('guide'):
            story=cached_story(stop)
            if story:stop['guide']=freeze_story(stop,story,persist=False)
    manifest={'schema':'universe-explorer-tour-package','version':1,'created_at':now(),'route':portable,'files':[],
              'note':'Saved stories, citations, available snapshots and ElevenLabs recordings. Continuous map tiles are not included.'}
    entries={}
    def add(name,content,kind,**extra):
        if name in entries:return
        if len(content)>MAX_FILE or sum(map(len,entries.values()))+len(content)>MAX_PACKAGE-2*1024*1024:raise HTTPException(413,'This tour package is too large. Split it into smaller routes.')
        entries[name]=content;manifest['files'].append({'name':name,'kind':kind,'sha256':hashlib.sha256(content).hexdigest(),'bytes':len(content),**extra})
    for stop in portable['stops']:
        guide=stop.get('guide') or {}
        # Keep an old recording in backups even when its script needs review.
        # guide_ready still prevents that script from being narrated/prepared.
        if guide.get('narration'):
            spec=clip_spec(stop,guide['narration']);key=voice.cache_key(spec)
            if voice.cached_clip(spec,key):add('audio/'+key+'.mp3',voice.paths(key)[0].read_bytes(),'audio',identity=spec)
        if guide.get('image_id'):
            try:
                image=science.metadata(guide['image_id'])
                if image['sha256']==guide.get('image_sha256'):
                    add('snapshots/'+image['id']+'.png',science.render(image['id'],'asinh').read_bytes(),'snapshot',image_id=image['id'],original_sha256=image['sha256'],credit=guide.get('credit',''))
            except (ValueError,OSError,KeyError):pass
    buffer=io.BytesIO()
    with zipfile.ZipFile(buffer,'w',zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('manifest.json',json_bytes(manifest))
        for name,content in entries.items():archive.writestr(name,content)
    return buffer.getvalue()


@router.get('/{route_id}/export')
def export_package(route_id:str):
    route=expeditions.read(route_id)
    return Response(export_bytes(route),media_type='application/zip',headers={'Content-Disposition':'attachment; filename="universe-tour-'+route_id[:8]+'.zip"'})


def validate_package(content):
    if not content or len(content)>MAX_PACKAGE:raise ValueError('Choose a tour package smaller than 256 MiB.')
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            infos=archive.infolist();names=[i.filename for i in infos]
            if len(infos)>202 or len(set(names))!=len(names) or 'manifest.json' not in names:raise ValueError('Invalid package contents.')
            if any(i.flag_bits&1 or i.file_size>MAX_FILE or i.is_dir() for i in infos) or sum(i.file_size for i in infos)>MAX_PACKAGE:raise ValueError('Package size limits exceeded.')
            meta=archive.getinfo('manifest.json')
            if meta.file_size>2*1024*1024:raise ValueError('Package manifest is too large.')
            manifest=json.loads(archive.read(meta))
            if manifest.get('schema')!='universe-explorer-tour-package' or manifest.get('version')!=1:raise ValueError('Unsupported tour package.')
            route=expeditions.Route.model_validate(manifest['route']);files=manifest['files']
            if not isinstance(files,list) or len(files)>200 or set(names)!={'manifest.json',*(f['name'] for f in files)}:raise ValueError('Unlisted package files.')
            assets=[];audio_specs={voice.cache_key(clip_spec(s,s['guide']['narration'])):clip_spec(s,s['guide']['narration']) for s in route.model_dump()['stops'] if (s.get('guide') or {}).get('narration')}
            for entry in files:
                name=entry['name'];kind=entry['kind']
                if kind=='audio' and re.fullmatch(r'audio/[a-f0-9]{64}\.mp3',name):
                    key=Path(name).stem;spec=entry['identity']
                    if audio_specs.get(key)!=spec or voice.cache_key(spec)!=key:raise ValueError('Audio does not match a saved tour script and voice.')
                elif kind=='snapshot' and re.fullmatch(r'snapshots/[a-f0-9]{32}\.png',name):
                    if entry.get('image_id')!=Path(name).stem or not re.fullmatch(r'[a-f0-9]{64}',entry.get('original_sha256','')):raise ValueError('Invalid snapshot identity.')
                    if not any(s.guide and isinstance(s.guide,expeditions.NotebookGuide) and s.guide.image_id==entry['image_id'] and s.guide.image_sha256==entry['original_sha256'] for s in route.stops):raise ValueError('Snapshot is not referenced by this route.')
                else:raise ValueError('Unsupported package file path.')
                raw=archive.read(name)
                if len(raw)!=entry['bytes'] or hashlib.sha256(raw).hexdigest()!=entry['sha256']:raise ValueError('Package file checksum mismatch.')
                if kind=='audio':
                    if not raw or len(raw)>voice.MAX_AUDIO_BYTES or not voice.mp3_signature(raw):raise ValueError('Invalid narration audio.')
                    voice.cached_clip(spec,key)  # Damaged local paid clips are never overwritten.
                else:
                    with Image.open(io.BytesIO(raw)) as image:
                        if image.format!='PNG' or image.width*image.height>25_000_000:raise ValueError('Invalid snapshot dimensions or format.')
                        image.verify()
                assets.append((entry,raw))
            return route,assets
    except HTTPException:raise
    except (ValueError,TypeError,KeyError,OSError,zipfile.BadZipFile,RuntimeError):raise ValueError('The package is invalid, damaged, or exceeds supported limits.') from None


@router.post('/import')
async def import_package(file:UploadFile=File(...)):
    content=await file.read(MAX_PACKAGE+1)
    try:route,assets=validate_package(content)
    except ValueError as error:raise HTTPException(422,str(error)) from None
    value=route.model_dump();images={}
    for entry,raw in assets:
        if entry['kind']=='snapshot':
            saved=science.import_image(raw,'Imported tour snapshot.png','Tour package',{'original_snapshot_sha256':entry['original_sha256'],'credit':entry.get('credit','')});images[entry['image_id']]=saved
        else:
            spec=entry['identity'];key=voice.cache_key(spec)
            if not voice.cached_clip(spec,key):
                audio,meta,_=voice.paths(key);audio.parent.mkdir(parents=True,exist_ok=True)
                temporary=audio.with_suffix('.'+uuid.uuid4().hex+'.tmp')
                try:temporary.write_bytes(raw);temporary.replace(audio)
                finally:temporary.unlink(missing_ok=True)
                voice.atomic_json(meta,{'identity':spec,'created_at':now(),'sha256':entry['sha256'],'bytes':len(raw),'imported':True,'ai_generated':True})
    for stop in value['stops']:
        guide=stop.get('guide') or {};saved=images.get(guide.get('image_id'))
        if saved:guide.update(image_id=saved['id'],image_sha256=saved['sha256'])
    return expeditions.create(expeditions.Route.model_validate(value))
