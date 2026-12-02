"""Spitzer's official panorama preserves native tiles and existing object stories."""
from copy import deepcopy
import io

from astropy.coordinates import SkyCoord
import astropy.units as units
from fastapi.testclient import TestClient
from PIL import Image
import pytest

from app import app
import atlas
import atlas_cache as cache
from destination_catalog import DESTINATIONS
import expeditions
import object_research
import tour_surveys

SURVEY = 'spitzer-glimpse360'
SOURCE = 'https://www.spitzer.caltech.edu/zoomable/glimpse-aladin#aladin'


def test_spitzer_registration_and_official_galactic_navigation():
    survey=next(s for s in TestClient(app).get('/api/config').json()['surveys'] if s['id']==SURVEY)
    assert survey['url']=='https://irsa.ipac.caltech.edu/data/hips/Spitzer/GLIMPSE360'
    assert survey['source_url']==SOURCE
    assert survey['auto_science'] is False and survey['rendered_views'] is False
    assert 'WISE' in survey['description'] and '3%' in survey['description']
    fields=survey['explore_fields']
    assert len(fields)==19 and len({f['id'] for f in fields})==19
    assert [f['name'] for f in fields]==[
        'Galactic Center','Trifid Nebula','Omega Nebula','Eagle Nebula','W44','W51','Cygnus X',
        'Heart & Soul Nebula','GUM 22 & 25','Carina Nebula',"Cat's Paw Nebula",'Galactic Snake',
        'RCW79','Canis Major','Nebula','Maffei 2','HIZSS46','ESO 560-4','Young Stellar Cluster']
    assert fields[0]['ra']==pytest.approx(266.40498829,abs=1e-7)
    assert fields[0]['dec']==pytest.approx(-28.93617776,abs=1e-7)
    for field in fields:
        galactic=SkyCoord(ra=field['ra']*units.deg,dec=field['dec']*units.deg,frame='icrs').galactic
        assert ((galactic.l.deg-field['galactic_l']+180)%360)-180==pytest.approx(0,abs=1e-8)
        assert galactic.b.deg==pytest.approx(field['galactic_b'],abs=1e-8)
        assert field['coordinate_source_url']==SOURCE
        assert 0<field['fov']<=18
    assert {f['name'] for f in fields if not f['researchable']}=={'Canis Major','Nebula','Young Stellar Cluster'}


@pytest.mark.parametrize('name,catalog_id',[
    ('Trifid Nebula','trifid'),('Omega Nebula','omega'),('Eagle Nebula','pillars'),
    ('Carina Nebula','carina-nebula'),("Cat's Paw Nebula",'cats-paw')])
def test_existing_dss2_research_and_paid_audio_keep_the_same_object_key(name,catalog_id):
    original=next(d for d in DESTINATIONS if d['id']==catalog_id)
    field=next(f for f in atlas.SURVEYS[SURVEY]['explore_fields'] if f['name']==name)
    def target(d,ra,dec):
        return object_research.Target(id=d['object_id'],name=d['research_name'],catalog=d['catalog'],ra=ra,dec=dec)
    old=target(original,original['ra'],original['dec'])
    new=target(field,field['object_ra'],field['object_dec'])
    assert field['researchable'] is True
    assert object_research.object_id(new)==object_research.object_id(old)
    assert object_research.canonical_name(new)==object_research.canonical_name(old)
    assert field.get('videos')==original.get('videos')


def test_spitzer_native_jpeg_tiles_are_cached_without_resampling(tmp_path,monkeypatch):
    monkeypatch.setattr(cache,'ROOT',tmp_path/'cache')
    monkeypatch.setattr(atlas,'CACHED_ONLY',False)
    output=io.BytesIO();Image.new('RGB',(512,512),(25,50,75)).save(output,format='JPEG')
    content=output.getvalue();requested=[]
    def fetch(url):
        requested.append(url)
        return content,'image/jpeg',url
    monkeypatch.setattr(atlas,'read_tile_remote',fetch)
    part='Norder9/Dir1840000/Npix1845129.jpg'
    with TestClient(app) as client:
        fresh=client.get('/api/atlas/surveys/'+SURVEY+'/'+part)
        assert fresh.status_code==200 and fresh.content==content
        assert fresh.headers['content-type']=='image/jpeg'
        monkeypatch.setattr(atlas,'CACHED_ONLY',True)
        saved=client.get('/api/atlas/surveys/'+SURVEY+'/'+part)
        assert saved.status_code==200 and saved.content==content
        assert saved.headers['x-atlas-cache']=='hit'
    assert requested==[atlas.SURVEYS[SURVEY]['url']+'/'+part]
    original=b'hips_order = 9\nhips_frame = equatorial\nhips_tile_width = 512\nhips_tile_format = jpeg\n'
    assert atlas.rewrite_survey_properties(SURVEY,original).startswith(original)


def test_saved_spitzer_tour_preserves_camera_path_resume_and_original_route():
    stop=expeditions.stop_for({'kind':'featured','id':'spitzer-test','title':'Spitzer field','ra':266.4,'dec':-28.9,'survey':SURVEY})
    assert stop.survey==SURVEY
    route={'stops':[stop.model_dump()],'track':[{'ra':270,'dec':-23,'survey':SURVEY,'t':2}],
           'progress':{'origin':{'ra':266.4,'dec':-28.9,'survey':SURVEY}}}
    original=deepcopy(route)
    copied=tour_surveys.clone_route(route,'saved')
    assert copied==original and copied is not route
    copied['track'][0]['survey']='optical'
    assert route==original
    assert SURVEY not in tour_surveys.ALLOWED_SURVEYS  # Narrow coverage is not a continuous-sky tour override.
