"""Provider calls are mocked; no paid requests are submitted."""
import asyncio
import io
import time
import threading
from fastapi.testclient import TestClient
from PIL import Image
import pytest
import app as application
import science
import jobs
import gpu_enhancement
import image_3d
import topaz_ai
import tour_packages

@pytest.fixture(autouse=True)
def isolated(tmp_path,monkeypatch):
    images=tmp_path/'images';images.mkdir();gpu=tmp_path/'gpu';gpu.mkdir()
    monkeypatch.setattr(science,'IMAGES',images);monkeypatch.setattr(gpu_enhancement,'JOBS',gpu);monkeypatch.setattr(image_3d,'STORE',tmp_path/'3d')
    monkeypatch.setattr(jobs,'ACTIVE',{})
    monkeypatch.setattr(tour_packages,'ROOT',tmp_path/'tour-jobs')

def source():
    output=io.BytesIO();Image.new('RGB',(24,24),'navy').save(output,format='PNG');return science.import_image(output.getvalue(),'source.png')

def finished(client,ident):
    for _ in range(100):
        record=client.get('/api/jobs/cloud/'+ident).json()
        if record['status'] not in ('queued','running'):return record
        time.sleep(.01)
    raise AssertionError('Mock job did not finish')

def test_background_job_survives_navigation_and_reads_do_not_submit_again(monkeypatch):
    image=source();calls=[];release=threading.Event()
    async def mocked(image_id,body):
        calls.append((image_id,body.quality))
        while not release.is_set():await asyncio.sleep(.01)
        return science.metadata(image_id)
    monkeypatch.setattr(application,'enhance_cloud',mocked)
    with TestClient(application.app) as client:
        response=client.post('/api/jobs/cloud',json={'image_id':image['id'],'provider':'cloud','settings':{'quality':'low'}})
        assert response.status_code==202;ident=response.json()['id']
        assert client.post('/api/jobs/cloud',json={'image_id':image['id'],'provider':'cloud'}).status_code==409
        release.set()
        assert finished(client,ident)['status']=='completed'
        assert client.get('/api/jobs').json()['rows'][0]['id']==ident
        assert client.get('/api/jobs/cloud/'+ident).json()['status']=='completed'
    assert calls==[(image['id'],'low')] and jobs.read(ident)['status']=='completed'

def test_pending_topaz_has_explicit_check_that_cannot_submit(monkeypatch):
    image=source();science.update_metadata(image['id'],lambda value:value.update(topaz_pending={'process_id':'saved-process'}));calls=[]
    async def check(image_id):
        calls.append(image_id);return science.update_metadata(image_id,lambda value:value.pop('topaz_pending'))
    async def forbidden(*args,**kwargs):raise AssertionError('Must not submit a paid job')
    monkeypatch.setattr(topaz_ai,'check_existing',check);monkeypatch.setattr(application,'enhance_topaz',forbidden)
    with TestClient(application.app) as client:
        assert client.get('/api/jobs').json()['rows'][0]['can_check'] is True
        assert client.post('/api/jobs/cloud',json={'image_id':image['id'],'provider':'topaz'}).status_code==409
        job=client.post('/api/jobs/topaz/'+image['id']+'/check').json()
        assert finished(client,job['id'])['status']=='completed'
    assert calls==[image['id']]

def test_interrupted_openai_job_is_not_resubmitted_and_settings_validated():
    image=source();ident='e'*32;jobs.write({'id':ident,'image_id':image['id'],'provider':'cloud','status':'running','created_at':time.time()})
    with TestClient(application.app) as client:
        record=client.get('/api/jobs/cloud/'+ident).json();assert record['status']=='interrupted' and not record['can_check']
        assert client.post('/api/jobs/cloud',json={'image_id':image['id'],'provider':'cloud','settings':{'quality':'invalid'}}).status_code==422
        assert client.post('/api/jobs/cloud',json={'image_id':'../outside','provider':'cloud'}).status_code==422

def test_processing_and_organization_endpoints_preserve_original():
    image=source()
    with TestClient(application.app) as client:
        assert client.get('/api/images/'+image['id']+'/display-native').status_code==200
        response=client.patch('/api/images/'+image['id']+'/organization',json={'favorite':True,'tags':[' galaxy ','galaxy','tour']})
        assert response.json()['tags']==['galaxy','tour'] and response.json()['sha256']==image['sha256']
        assert client.get('/api/images?favorite=true&tag=galaxy').json()['total']==1
        copy=client.post('/api/images/'+image['id']+'/processing-copy',json={'colors':{'red':.5}}).json()
        assert copy['id']!=image['id'] and copy['width']==image['width']
        assert client.post('/api/images/'+image['id']+'/processing-copy',json={'colors':{'red':2}}).status_code==422
