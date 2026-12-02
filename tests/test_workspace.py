import copy
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
import workspace
import atlas
import atlas_cache


@pytest.fixture
def client(tmp_path,monkeypatch):
    monkeypatch.setattr(workspace,'PATH',tmp_path/'organization.sqlite3')
    monkeypatch.setattr(atlas_cache,'ROOT',tmp_path/'atlas-cache')
    monkeypatch.setattr(atlas,'CACHED_ONLY',False)
    application=FastAPI();application.include_router(workspace.router)
    return TestClient(application)


def test_notebook_organization_does_not_modify_saved_story(client,monkeypatch):
    notes=[{'id':str(i),'title':f'Object {i}','research':{'story':'A saved story.','story_quality':'researched'},'body':'','tags':[]} for i in range(107)]
    original=copy.deepcopy(notes)
    monkeypatch.setattr(workspace.discovery_notebook,'all_notes',lambda:notes)
    monkeypatch.setattr(workspace.discovery_notebook,'read',lambda ident:notes[int(ident)])
    response=client.patch('/api/workspace/notebook/104/organization',json={'favorite':True,'tags':['galaxy','galaxy',' nearby ']})
    assert response.status_code==200 and response.json()['tags']==['galaxy','nearby']
    page=client.get('/api/workspace/notebook?page=5&page_size=24').json()
    assert page['total']==107 and len(page['rows'])==11 and page['pages']==5
    found=client.get('/api/workspace/notebook?favorite=true&tag=galaxy&q=104').json()
    assert [r['id'] for r in found['rows']]==['104']
    assert notes==original


def test_notebook_status_does_not_present_catalog_fallback_as_story(client,monkeypatch):
    monkeypatch.setattr(workspace.discovery_notebook,'all_notes',lambda:[
        {'id':'a','title':'Catalog only','research':{'story':'Coordinates and catalog notes','story_quality':'catalog'}},
        {'id':'b','title':'Researched','research':{'story':'An interesting story','story_quality':'researched'}},
        {'id':'c','title':'Authored','research':{'edited_narration':'My own saved story'}},
        {'id':'d','title':'Refreshing','research':{'story':'Earlier story','story_quality':'researched','status':'researching'}}])
    assert [r['id'] for r in client.get('/api/workspace/notebook?status=ready').json()['rows']]==['b','c']
    assert [r['id'] for r in client.get('/api/workspace/notebook?status=unfinished').json()['rows']]==['a','d']
    assert client.get('/api/workspace/notebook?status=anything').status_code==422


def test_source_information_distinguishes_release_and_retrieval(client,monkeypatch):
    survey={'id':'example','name':'Example map','url':'https://example.invalid/hips','source_url':'https://example.invalid/source'}
    monkeypatch.setattr(atlas,'SURVEYS',{'example':survey})
    url=survey['url']+'/properties'
    atlas_cache.put(atlas_cache.key('tile:'+url),b'hips_release_date = 2026-01-01\nhips_order = 11\nt_min = 55000\n','text/plain',{'created_at':'2026-11-26T12:00:00+00:00'})
    def forbidden(*args,**kwargs):raise AssertionError('Read-only source details must not request the network')
    monkeypatch.setattr(atlas,'fetch_tile',forbidden)
    result=client.get('/api/workspace/surveys/example').json()
    assert result['tile_release']=='2026-01-01'
    assert result['last_checked']=='2026-11-26T12:00:00+00:00'
    assert result['observation_start']=='55000' and result['cached'] and result['online']
    assert result['max_order']==11
    assert result['hips_tile_width'] is None and result['pixel_scale_degrees'] is None
    assert client.get('/api/workspace/surveys/unknown').status_code==404
    monkeypatch.setattr(atlas,'CACHED_ONLY',True)
    assert client.post('/api/workspace/surveys/example/check').status_code==409


def cached_survey(monkeypatch, text):
    survey={'id':'resolution','name':'Resolution example','url':'https://example.invalid/native'}
    monkeypatch.setattr(atlas,'SURVEYS',{'resolution':survey})
    if text is not None:
        atlas_cache.put(atlas_cache.key('tile:'+survey['url']+'/properties'),text.encode(),
                        'text/plain',{'created_at':'2026-12-02T12:00:00+00:00'})
    def forbidden(*args,**kwargs):raise AssertionError('Reading resolution must not fetch tiles or metadata')
    monkeypatch.setattr(atlas,'fetch_tile',forbidden)


def test_native_sampling_uses_tile_geometry_and_preserves_publisher_scale(client,monkeypatch):
    cached_survey(monkeypatch,'hips_order = 11\nhips_tile_width = 512\nhips_tile_format = jpeg  png fits\nhips_pixel_scale = 5e-5\n')
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['max_order']==11 and result['hips_tile_width']==512
    assert result['hips_tile_format']=='jpeg png fits'
    assert result['hips_pixel_scale']==5e-5
    assert result['pixel_scale_degrees']*3600==pytest.approx(.20129803194242613)
    assert result['pixel_scale_source']=='healpix'


@pytest.mark.parametrize(('order','width','reported','arcseconds'),[
    (9,512,.229,.8051921277697045),  # DSS2 metadata has a coarse stale scale.
    (14,512,.229,.025162253992803266),  # Webb outreach uses the same stale scale.
    (3,128,.01431,206.12918470904435),  # H-alpha tiles are 128px, not 512px.
])
def test_published_scale_mismatch_does_not_override_real_tile_sampling(client,monkeypatch,order,width,reported,arcseconds):
    text=f'hips_order = {order}\nhips_tile_width = {width}\nhips_pixel_scale = {reported}\n'
    cached_survey(monkeypatch,text)
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['hips_pixel_scale']==reported
    assert result['pixel_scale_source']=='healpix'
    assert result['pixel_scale_degrees']*3600==pytest.approx(arcseconds)
    stored=atlas_cache.get(atlas_cache.key('tile:https://example.invalid/native/properties'))
    assert stored['path'].read_text()==text


@pytest.mark.parametrize(('width','arcseconds'),[(512,.20129803194242613),(1024,.10064901597121306)])
def test_missing_publisher_scale_derives_area_sampling_from_declared_tile_width(client,monkeypatch,width,arcseconds):
    cached_survey(monkeypatch,f'hips_order = 11\nhips_tile_width = {width}\nhips_tile_format = png\n')
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['hips_pixel_scale'] is None
    assert result['pixel_scale_source']=='healpix'
    assert result['pixel_scale_degrees']*3600==pytest.approx(arcseconds)


@pytest.mark.parametrize('text',[None,'','hips_order = 11\n','hips_tile_width = 512\n'])
def test_incomplete_resolution_metadata_stays_unknown_without_default_dimensions(client,monkeypatch,text):
    cached_survey(monkeypatch,text)
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['hips_pixel_scale'] is None and result['pixel_scale_degrees'] is None
    assert result['pixel_scale_source'] is None


@pytest.mark.parametrize('text',[
    'hips_order = -1\nhips_tile_width = 512\n',
    'hips_order = 9.5\nhips_tile_width = 512\n',
    'hips_order = 99999999999999999999\nhips_tile_width = 512\n',
    'hips_order = 11\nhips_tile_width = 0\n',
    'hips_order = 11\nhips_tile_width = 513\n',
    'hips_order = 11\nhips_tile_width = NaN\n',
    'hips_pixel_scale = NaN\nhips_tile_format = <script>alert(1)</script>\n',
    'hips_pixel_scale = Infinity\n',
    'hips_pixel_scale = 0\n',
    'hips_pixel_scale = -1\n',
    'hips_pixel_scale = 181\n',
])
def test_malformed_resolution_values_never_become_display_numbers(client,monkeypatch,text):
    cached_survey(monkeypatch,text)
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['hips_pixel_scale'] is None and result['pixel_scale_degrees'] is None
    assert result['pixel_scale_source'] is None and result['hips_tile_format'] is None


def test_order_zero_is_valid_and_invalid_scale_can_use_complete_geometry(client,monkeypatch):
    cached_survey(monkeypatch,'hips_order = 0\nhips_tile_width = 512\nhips_pixel_scale = NaN\n')
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['max_order']==0 and result['hips_tile_width']==512
    assert result['hips_pixel_scale'] is None and result['pixel_scale_source']=='healpix'
    assert 0<result['pixel_scale_degrees']<1


def test_declared_sampling_survives_unknown_order_and_tile_geometry(client,monkeypatch):
    cached_survey(monkeypatch,'hips_order = bad\nhips_tile_width = bad\nhips_pixel_scale = 1e-7\nhips_tile_format = invented\n')
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['max_order'] is None and result['hips_tile_width'] is None and result['hips_tile_format'] is None
    assert result['hips_pixel_scale']==1e-7 and result['pixel_scale_source']=='hips_pixel_scale'


def test_rubin_2026_webp_only_properties_preserve_actual_sampling(client,monkeypatch):
    # Resolution fields from the verified Rubin July 2026 properties snapshot.
    cached_survey(monkeypatch,'''creator_did = ivo://org.rubinobs/lsst
obs_title = Ocean COSMOS m18 gri pretty_coadd
hips_release_date = 2026-07-22T21:00:10Z
hips_order = 11
hips_order_min = 3
hips_tile_width = 512
hips_tile_format = webp
hips_pixel_scale = 5.5916119984e-05
''')
    result=client.get('/api/workspace/surveys/resolution').json()
    assert result['hips_tile_format']=='webp'
    assert result['max_order']==11 and result['hips_tile_width']==512
    assert result['pixel_scale_source']=='healpix'
    assert result['hips_pixel_scale']==5.5916119984e-05
    assert result['pixel_scale_degrees']*3600==pytest.approx(.2012980319424)
    assert result['tile_release']=='2026-07-22T21:00:10Z'


@pytest.mark.parametrize('formats',['webp','png webp','jpeg webp fits'])
def test_webp_is_valid_alone_or_with_other_tile_formats(client,monkeypatch,formats):
    cached_survey(monkeypatch,f'hips_tile_format = {formats}\n')
    assert client.get('/api/workspace/surveys/resolution').json()['hips_tile_format']==formats
