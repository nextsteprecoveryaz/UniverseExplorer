"""Persistent work history and safe recovery actions across image providers."""
import asyncio
import json
import time
import uuid
from pathlib import Path
from typing import Literal
from fastapi import APIRouter,HTTPException,Query
from pydantic import BaseModel,Field,ValidationError
import science
import gpu_resources

router=APIRouter(prefix='/api/jobs',tags=['Jobs'])
ACTIVE={}

def root():
    path=science.IMAGES.parent/'work-jobs';path.mkdir(parents=True,exist_ok=True);return path

def path(ident):
    if len(ident)!=32 or any(c not in '0123456789abcdef' for c in ident):raise HTTPException(404,'Job not found.')
    return root()/(ident+'.json')

def read(ident):
    p=path(ident)
    if not p.exists():raise HTTPException(404,'Job not found.')
    return json.loads(p.read_text(encoding='utf-8'))

def write(job):
    p=path(job['id']);tmp=p.with_suffix('.tmp');tmp.write_text(json.dumps(job,allow_nan=False),encoding='utf-8');tmp.replace(p);return job

def update(ident,**values):
    job=read(ident);job.update(values,updated_at=time.time());return write(job)

class CloudJob(BaseModel):
    image_id:str=Field(pattern=r'^[0-9a-f]{32}$')
    provider:Literal['cloud','topaz']
    settings:dict=Field(default_factory=dict,max_length=30)

async def run_cloud(ident,check=False):
    import app as application
    import topaz_ai
    record=read(ident)
    try:
        update(ident,status='running',message='Checking existing Topaz result' if check else 'Processing with '+record['provider'])
        if check:
            async with application.CLOUD_BUSY:result=await topaz_ai.check_existing(record['image_id'])
        elif record['provider']=='topaz':result=await application.enhance_topaz(record['image_id'],application.TopazEdit(**record['settings']))
        else:result=await application.enhance_cloud(record['image_id'],application.CloudEdit(**record['settings']))
        update(ident,status='completed',message='Result saved in Image Lab',result_image_id=result['id'],result_variant=result.get('cloud_ai',{}).get('variant'))
    except asyncio.CancelledError:
        update(ident,status='interrupted',message='The app stopped while waiting. Check the provider before starting another paid request.');raise
    except Exception as error:
        pending=science.metadata(record['image_id']).get('topaz_pending') if record['provider']=='topaz' else None
        message=getattr(error,'detail',None) or str(error) or 'The request did not finish.'
        update(ident,status='awaiting_result' if pending else 'failed',message=str(message)[:900])
    finally:ACTIVE.pop(ident,None)

def start_task(record,check=False):
    write(record);task=asyncio.create_task(run_cloud(record['id'],check));ACTIVE[record['id']]=task;return record

def busy(image_id):return any(read(ident)['image_id']==image_id for ident in list(ACTIVE))

@router.post('/cloud',status_code=202)
async def start_cloud(body:CloudJob):
    import app as application
    science.metadata(body.image_id)
    if busy(body.image_id):raise HTTPException(409,'This image already has an active job. Open Jobs to follow it.')
    try:settings=(application.TopazEdit(**body.settings) if body.provider=='topaz' else application.CloudEdit(**body.settings)).model_dump()
    except ValidationError as error:raise HTTPException(422,'Choose valid enhancement settings.') from error
    if body.provider=='topaz' and science.metadata(body.image_id).get('topaz_pending'):
        raise HTTPException(409,'A Topaz result is already saved for checking. Use Check existing result in Jobs.')
    return start_task({'id':uuid.uuid4().hex,'image_id':body.image_id,'provider':body.provider,'settings':settings,'status':'queued','created_at':time.time(),'message':'Queued'})

@router.post('/topaz/{image_id}/check',status_code=202)
async def check_topaz(image_id:str):
    pending=science.metadata(image_id).get('topaz_pending')
    if not pending:raise HTTPException(409,'There is no pending Topaz result for this image.')
    if busy(image_id):raise HTTPException(409,'This image already has a job running. Follow its progress in Jobs.')
    return start_task({'id':uuid.uuid4().hex,'image_id':image_id,'provider':'topaz','settings':{},'status':'queued','created_at':time.time(),'message':'Checking saved result; no new submission'},True)

def cloud_record(record):
    if record['status'] in ('queued','running') and record['id'] not in ACTIVE:
        record=update(record['id'],status='interrupted',message='The app restarted while waiting. Check the existing Topaz result or your OpenAI account before another submission.')
    return {**record,'kind':'cloud','can_cancel':False,'can_check':record['provider']=='topaz' and bool(science.metadata(record['image_id']).get('topaz_pending'))}

@router.get('/cloud/{ident}')
def get_cloud(ident:str):return cloud_record(read(ident))

@router.get('')
def list_jobs(limit:int=Query(default=100,ge=1,le=500)):
    import gpu_enhancement as gpu
    import image_3d
    import tour_packages
    rows=[];seen=set()
    for p in root().glob('*.json'):
        try:
            record=cloud_record(json.loads(p.read_text(encoding='utf-8')));rows.append(record)
            if record.get('can_check'):seen.add(record['image_id'])
        except (OSError,ValueError,KeyError,HTTPException):continue
    for p in gpu.JOBS.glob('*.json'):
        try:
            job=gpu.get_job(p.stem);rows.append({**job,'kind':'gpu','provider':'Local GPU','can_cancel':job['status'] not in gpu.TERMINAL})
        except (OSError,ValueError,KeyError,HTTPException):continue
    for p in (image_3d.STORE/'jobs').glob('*.json'):
        try:
            job=json.loads(p.read_text(encoding='utf-8'));rows.append({**job,'kind':'3d','provider':'3D '+job.get('mode',''),'status':job['state'],'message':job.get('error') or job.get('progress'),'can_cancel':job['state'] in ('queued','running')})
        except (OSError,ValueError,KeyError):continue
    for p in tour_packages.ROOT.glob('*.json'):
        try:
            job=tour_packages.read_job(p.stem);rows.append({**job,'kind':'tour','provider':'Tour preparation','status':job['state'],'message':job.get('message','')+f" · {job.get('completed',0)} / {job.get('total',0)} stops",'can_cancel':job['state'] in ('queued','running')})
        except (OSError,ValueError,KeyError,HTTPException):continue
    for p in science.IMAGES.glob('*.json'):
        if len(p.stem)!=32:continue
        try:
            m=science.metadata(p.stem);pending=m.get('topaz_pending')
            if pending and m['id'] not in seen:rows.append({'id':m['id'],'image_id':m['id'],'kind':'pending','provider':'Topaz','status':'awaiting_result','message':'An existing result is saved. Check it without another submission.','created_at':pending.get('created_at',''),'can_check':True,'can_cancel':False})
        except (ValueError,OSError):continue
    def stamp(row):
        value=row.get('created_at',0)
        if isinstance(value,(int,float)):return value
        try:
            from datetime import datetime
            return datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()
        except (ValueError,TypeError):return 0
    rows.sort(key=stamp,reverse=True)
    return {'rows':rows[:limit],'gpu':gpu_resources.status(),'total':len(rows)}

@router.post('/{kind}/{ident}/cancel')
def cancel(kind:Literal['gpu','3d','tour'],ident:str):
    if kind=='gpu':
        import gpu_enhancement
        return gpu_enhancement.cancel(ident)
    if kind=='3d':
        import image_3d
        return image_3d.cancel_job(ident)
    import tour_packages
    return tour_packages.cancel_job(ident)

async def shutdown():
    tasks=list(ACTIVE.values())
    for task in tasks:task.cancel()
    if tasks:await asyncio.gather(*tasks,return_exceptions=True)
