import asyncio
from copy import deepcopy
import hashlib
import io
import json
import zipfile

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
import pytest

import discovery_notebook as notebook
import expeditions
import object_research as objects
import science
import tour_packages as packages
from test_tour_stories import STORY,TEXTS,URL
from test_elevenlabs_narration import MP3


@pytest.fixture
def environment(tmp_path,monkeypatch):
    monkeypatch.setattr(objects,'ROOT',tmp_path/'objects')
    monkeypatch.setattr(objects,'_inflight',{})
    monkeypatch.setattr(objects.voice,'ROOT',tmp_path/'audio')
    monkeypatch.setattr(objects.voice,'settings',lambda:{'voice_id':objects.voice.DEFAULT_VOICE})
    monkeypatch.setattr(objects.voice,'get_key',lambda:pytest.fail('No paid narration expected'))
    monkeypatch.setattr(objects.tour_stories,'ROOT',tmp_path/'stories')
    monkeypatch.setattr(objects.tour_stories,'make_client',lambda:pytest.fail('No paid research expected'))
    monkeypatch.setattr(expeditions,'PATH',tmp_path/'routes.sqlite3')
    monkeypatch.setattr(notebook,'PATH',tmp_path/'notes.sqlite3')
    monkeypatch.setattr(packages,'ROOT',tmp_path/'preparation')
    monkeypatch.setattr(packages,'ACTIVE',{})
    images=tmp_path/'images';images.mkdir();monkeypatch.setattr(science,'IMAGES',images)
    app=FastAPI();app.include_router(objects.router);app.include_router(packages.router);app.include_router(objects.voice.router)
    return TestClient(app)


def saved_record(target=None):
    target=objects.Target(**(target or {'id':'andromeda','catalog':'Featured guide','name':'Andromeda Galaxy','ra':10.68471,'dec':41.26875}))
    research={'story':deepcopy(STORY),'narration':'\n\n'.join(TEXTS),'sources':[{'title':'NASA','url':URL}],'created_at':'2026-01-01','context':{'scope':'object'}}
    record={'id':objects.object_id(target),'revision':1,'target':target.model_dump(),'research':research,'context':{'scope':'object'},'created_at':'2026-01-01','voice_id':objects.voice.DEFAULT_VOICE}
    objects.write(record);return record


def cached_audio(text,voice_id=None):
    spec=objects.voice.identity(objects.voice.ClipRequest(text=text),voice_id or objects.voice.DEFAULT_VOICE)
    key=objects.voice.cache_key(spec);audio,meta,_=objects.voice.paths(key);audio.parent.mkdir(parents=True,exist_ok=True);audio.write_bytes(MP3)
    objects.voice.atomic_json(meta,{'identity':spec,'sha256':hashlib.sha256(MP3).hexdigest(),'bytes':len(MP3),'created_at':'2026-01-01'})
    return key


def test_checked_aliases_reuse_saved_biography_without_rewriting_it(environment):
    saved=saved_record();before=objects.path_for(saved['id']).read_bytes()
    target={'id':'simbad:M 31','catalog':'SIMBAD','name':'M31','ra':10.684708,'dec':41.26875}
    reply=environment.post('/api/object-research/lookup',json={'target':target})
    assert reply.status_code==200 and reply.json()['id']==saved['id']
    assert objects.path_for(saved['id']).read_bytes()==before
    # A distinct component/field is not merged simply for being close.
    target.update(id='simbad:M 31 component',name='M31 component')
    assert environment.post('/api/object-research/lookup',json={'target':target}).json()['status']=='empty'


def test_library_prefers_completed_alias_before_status_filtering(environment):
    saved=saved_record()
    newer=saved_record({'id':'simbad:M 31','catalog':'SIMBAD','name':'M31','ra':10.684708,'dec':41.26875})
    newer.update(research=None,updated_at='2026-11-26');objects.write(newer)
    assert environment.get('/api/object-research').json()['rows'][0]['id']==saved['id']
    assert environment.get('/api/object-research?status=unfinished').json()['rows']==[]
    assert objects.path_for(newer['id']).exists()


def test_edits_keep_exact_old_story_and_audio_and_searchable_metadata(environment):
    saved=saved_record();key=cached_audio(saved['research']['narration'])
    text=saved['research']['narration'].replace(TEXTS[0],TEXTS[0]+' We can return to this field and compare it with its previous view.')
    reply=environment.put('/api/object-research/'+saved['id']+'/story',json={'revision':1,'title':'An updated story','narration':text})
    assert reply.status_code==200,reply.text
    assert reply.json()['revision']==2 and reply.json()['audio'] is None
    history=environment.get('/api/object-research/'+saved['id']+'/versions').json()['rows']
    assert history[0]['research']==saved['research'] and history[0]['audio']['cache_key']==key
    patched=environment.patch('/api/object-research/'+saved['id']+'/metadata',json={'revision':2,'favorite':True,'tags':['Galaxy',' Galaxy ']}).json()
    assert patched['tags']==['Galaxy']
    rows=environment.get('/api/object-research',params={'favorite':True,'tag':'galaxy'}).json()['rows']
    assert len(rows)==1 and rows[0]['id']==saved['id']
    assert environment.put('/api/object-research/'+saved['id']+'/story',json={'revision':1,'title':'Stale edit','narration':text}).status_code==409


def test_notebook_catalog_notes_reuse_object_story_without_generation(environment):
    saved=saved_record();obj={'id':'simbad:M31','name':'M31','catalog':'SIMBAD','ra':10.68471,'dec':41.26875,'type':'Galaxy','source_url':URL,'separation_arcsec':0}
    note={'ra':obj['ra'],'dec':obj['dec'],'provenance':{}}
    result=notebook.compose(note,{'catalog_available':True,'candidates':[obj]})
    assert result['story_quality']=='researched' and result['story']==saved['research']['narration']
    assert result['object_research_id']==saved['id']


def make_route():
    stream=io.BytesIO();Image.new('RGB',(20,15),(20,60,120)).save(stream,format='PNG')
    image=science.import_image(stream.getvalue(),'test.png')
    guide=expeditions.NotebookGuide(note_id='a'*32,note_revision=1,narration='This is a saved, user-authored tour story.',description='This is a saved, user-authored tour story.',
        edited=True,story_quality='authored',sources=[{'title':'NASA','url':URL}],image_id=image['id'],image_sha256=image['sha256'],voice_id=objects.voice.DEFAULT_VOICE)
    route=expeditions.create(expeditions.Route(title='Portable tour',stops=[expeditions.Stop(ra=10,dec=20,title='Test field',guide=guide)]))
    return route,image


def test_package_restores_snapshot_and_audio_without_keys_or_overwriting_original(environment,tmp_path,monkeypatch):
    route,image=make_route();key=cached_audio(route['stops'][0]['guide']['narration'])
    checked=environment.get('/api/tour-packages/'+route['id']+'/status').json()
    assert checked['ready'] and checked['rows'][0]['snapshot_ready']
    package=environment.get('/api/tour-packages/'+route['id']+'/export')
    assert package.status_code==200
    with zipfile.ZipFile(io.BytesIO(package.content)) as z:
        assert set(z.namelist())=={'manifest.json','audio/'+key+'.mp3','snapshots/'+image['id']+'.png'}
    monkeypatch.setattr(objects.voice,'ROOT',tmp_path/'restored-audio')
    other=tmp_path/'restored-images';other.mkdir();monkeypatch.setattr(science,'IMAGES',other)
    imported=environment.post('/api/tour-packages/import',files={'file':('tour.zip',package.content,'application/zip')})
    assert imported.status_code==200,imported.text
    restored=imported.json();guide=restored['stops'][0]['guide']
    assert restored['id']!=route['id'] and guide['image_id']!=image['id']
    assert science.metadata(guide['image_id'])['sha256']==guide['image_sha256']
    played=environment.post('/api/tour-packages/clip',json={'text':guide['narration'],'voice_id':guide['voice_id']})
    assert played.status_code==200 and played.json()['cached'] and played.json()['cache_key']==key


def test_package_keeps_legacy_recording_without_marking_its_script_ready(environment):
    route,_=make_route();guide=route['stops'][0]['guide']
    guide.update(edited=False,story_quality='legacy')
    key=cached_audio(guide['narration'])
    assert not packages.guide_ready(guide)
    content=packages.export_bytes(route)
    restored,assets=packages.validate_package(content)
    assert any(entry['name']=='audio/'+key+'.mp3' for entry,_ in assets)
    assert not packages.guide_ready(restored.stops[0].guide.model_dump())


def test_guideless_cached_tour_exports_script_citations_and_audio_without_mutating_saved_data(environment):
    route=expeditions.create(expeditions.Route(title='Cached field',stops=[expeditions.Stop(ra=10,dec=20,survey='2mass',title='A field')]))
    context=objects.tour_stories.context_for(expeditions.Stop.model_validate(route['stops'][0]))
    story={'story':deepcopy(STORY),'context':context,'sources':[{'title':'NASA','url':URL}],'created_at':'2026-01-01'}
    cache=objects.tour_stories.ROOT/(objects.tour_stories.cache_key(context)+'.json')
    objects.voice.atomic_json(cache,story);key=cached_audio('\n\n'.join(TEXTS))
    before=deepcopy(route);cache_before=cache.read_bytes()
    status=environment.get('/api/tour-packages/'+route['id']+'/status').json()
    assert status['stories_missing']==status['audio_missing']==0
    assert status['stories_to_save']==1 and not status['ready']
    response=environment.get('/api/tour-packages/'+route['id']+'/export')
    assert response.status_code==200,response.text
    restored,assets=packages.validate_package(response.content);guide=restored.stops[0].guide
    assert guide.narration=='\n\n'.join(TEXTS) and guide.sources[0].url==URL
    assert guide.voice_id==objects.voice.DEFAULT_VOICE and guide.story_survey=='2mass'
    assert any(entry['name']=='audio/'+key+'.mp3' for entry,_ in assets)
    assert route==before and expeditions.read(route['id'])==before and cache.read_bytes()==cache_before
    assert not list(objects.ROOT.glob('*.json'))


def test_export_preserves_existing_frozen_script_and_voice_when_defaults_change(environment,monkeypatch):
    route,_=make_route();guide=deepcopy(route['stops'][0]['guide']);key=cached_audio(guide['narration'],guide['voice_id'])
    monkeypatch.setattr(objects.voice,'settings',lambda:{'voice_id':'AnotherVoice012345'})
    restored,assets=packages.validate_package(packages.export_bytes(route))
    assert restored.stops[0].guide.model_dump()==guide
    assert any(entry['name']=='audio/'+key+'.mp3' for entry,_ in assets)


def test_reuse_only_prepare_never_generates_if_cached_work_disappears(environment):
    route=expeditions.create(expeditions.Route(title='No generation',stops=[expeditions.Stop(ra=10,dec=20,title='Missing cached field')]))
    with environment as client:
        response=client.post('/api/tour-packages/'+route['id']+'/prepare',json={'revision':route['revision'],'generate_missing':False})
        import time
        for _ in range(50):
            job=client.get('/api/tour-packages/jobs/'+response.json()['id']).json()
            if job['state'] not in ('queued','running'):break
            time.sleep(.01)
        assert job['state']=='failed' and 'no new research' in job['message']
        assert expeditions.read(route['id'])==route


@pytest.mark.parametrize('mutation',['traversal','checksum','identity','extra'])
def test_package_rejects_bad_files_before_importing_anything(environment,mutation):
    route,_=make_route();cached_audio(route['stops'][0]['guide']['narration'])
    content=packages.export_bytes(route)
    with zipfile.ZipFile(io.BytesIO(content)) as z:files={n:z.read(n) for n in z.namelist()}
    manifest=json.loads(files['manifest.json']);entry=manifest['files'][0]
    if mutation=='traversal':files['../secret']=files.pop(entry['name']);entry['name']='../secret'
    elif mutation=='checksum':entry['sha256']='0'*64
    elif mutation=='identity':entry['identity']['text']='A different story.'
    else:files['secrets/key.txt']=b'never import this'
    files['manifest.json']=json.dumps(manifest).encode();out=io.BytesIO()
    with zipfile.ZipFile(out,'w') as z:
        for name,raw in files.items():z.writestr(name,raw)
    before=set(science.IMAGES.iterdir())
    response=environment.post('/api/tour-packages/import',files={'file':('bad.zip',out.getvalue())})
    assert response.status_code==422 and set(science.IMAGES.iterdir())==before


def test_preparation_reuses_ready_stories_and_audio_and_keeps_route_revision(environment):
    route,_=make_route();cached_audio(route['stops'][0]['guide']['narration'])
    with environment as client:
        response=client.post('/api/tour-packages/'+route['id']+'/prepare',json={'revision':route['revision']})
        assert response.status_code==202,response.text
        import time
        for _ in range(50):
            job=client.get('/api/tour-packages/jobs/'+response.json()['id']).json()
            if job['state'] not in ('queued','running'):break
            time.sleep(.01)
        assert job['state']=='complete' and job['completed']==1
        assert expeditions.read(route['id'])['revision']==route['revision']


def test_explicit_prepare_freezes_new_prose_before_audio_and_preserves_saved_survey(environment,monkeypatch):
    route=expeditions.create(expeditions.Route(title='Unprepared',stops=[expeditions.Stop(ra=10,dec=20,survey='2mass',title='A field')]))
    calls=[]
    async def story(request):
        calls.append(request.stop.survey)
        return {'story':deepcopy(STORY),'narration':'\n\n'.join(TEXTS),'sources':[{'title':'NASA','url':URL}],
                'created_at':'2026-01-01','context':objects.tour_stories.context_for(request.stop)}
    monkeypatch.setattr(objects.tour_stories,'story',story)
    with environment as client:
        assert client.get('/api/tour-packages/'+route['id']+'/status').json()['stories_missing']==1
        assert not calls
        response=client.post('/api/tour-packages/'+route['id']+'/prepare',json={'revision':route['revision'],'audio':False})
        import time
        for _ in range(50):
            job=client.get('/api/tour-packages/jobs/'+response.json()['id']).json()
            if job['state'] not in ('queued','running'):break
            time.sleep(.01)
        assert job['state']=='complete',job
        saved=expeditions.read(route['id']);guide=saved['stops'][0]['guide']
        assert calls==['2mass'] and guide['narration']=='\n\n'.join(TEXTS)
        assert saved['stops'][0]['survey']=='2mass' and guide['story_survey']=='2mass'
        assert not list(objects.voice.ROOT.glob('*.mp3'))
