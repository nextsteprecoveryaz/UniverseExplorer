"""Official Rubin maps keep their native tiles, coverage and cached originals."""
import io
import pytest

from fastapi.testclient import TestClient
from PIL import Image

from app import app
import atlas
import atlas_cache as cache


def test_rubin_releases_are_distinct_and_never_enable_science_overlays():
    surveys={s['id']:s for s in TestClient(app).get('/api/config').json()['surveys']}
    recent=surveys['rubin-2026']
    assert recent['url']=='https://images.rubinobservatory.org/hips/oceancosmosm18/color_gri'
    assert [f['name'] for f in recent['explore_fields']]==['COSMOS · distant galaxies','Ocean of Stars · Lupus']
    for field in recent['explore_fields']:
        assert 0<=field['ra']<360 and -90<=field['dec']<=90 and 0<field['fov']<5
    assert recent['explore_links'][0]['url'].endswith('/news-images/noirlab2625a')
    for key in ['rubin-2026','rubin-first-look']:
        assert surveys[key]['auto_science'] is False and surveys[key]['rendered_views'] is False
    assert surveys['rubin-first-look']['url'].endswith('/Rubin/CDS_P_Rubin_FirstLook')


@pytest.mark.parametrize('survey_id,parts', [
    ('rubin-2026', ['Norder3/Allsky.webp', 'Norder11/Dir27910000/Npix27913971.webp']),
    ('rubin-first-look', ['Norder3/Allsky.webp', 'Norder12/Dir118330000/Npix118339291.webp']),
])
def test_webp_only_allsky_and_highest_order_tiles_are_preserved_and_cached(tmp_path,monkeypatch,survey_id,parts):
    monkeypatch.setattr(cache,'ROOT',tmp_path/'cache')
    monkeypatch.setattr(atlas,'CACHED_ONLY',False)
    output=io.BytesIO()
    Image.new('RGB',(512,512),(25,50,75)).save(output,format='WEBP',lossless=True)
    content=output.getvalue();requested=[]
    def fetch(url):
        requested.append(url)
        return content,'image/webp',url
    monkeypatch.setattr(atlas,'read_tile_remote',fetch)
    with TestClient(app) as client:
        for part in parts:
            path='/api/atlas/surveys/'+survey_id+'/'+part
            fresh=client.get(path)
            assert fresh.status_code==200 and fresh.content==content
            assert fresh.headers['content-type']=='image/webp'
            assert fresh.headers['x-atlas-retrieval-url']==atlas.SURVEYS[survey_id]['url']+'/'+part
            assert Image.open(io.BytesIO(fresh.content)).size==(512,512)
            monkeypatch.setattr(atlas,'CACHED_ONLY',True)
            saved=client.get(path)
            assert saved.content==content and saved.headers['x-atlas-cache']=='hit'
            monkeypatch.setattr(atlas,'CACHED_ONLY',False)
    assert len(requested)==2
    assert not atlas.tile_path('Norder3/Allsky.webp?url=https://other.invalid')
    assert not atlas.tile_path('Norder3/Allsky.svg')


@pytest.mark.parametrize('survey_id,order,minimum,formats', [('rubin-2026',11,3,'webp'),('rubin-first-look',12,0,'png webp')])
def test_rubin_metadata_keeps_native_detail_and_minimum_order(survey_id,order,minimum,formats):
    original=f'hips_order = {order}\nhips_order_min = {minimum}\nhips_tile_width = 512\nhips_tile_format = {formats}\n'.encode()
    rewritten=atlas.rewrite_survey_properties(survey_id,original)
    assert rewritten.startswith(original)
    assert ('/api/atlas/surveys/'+survey_id).encode() in rewritten


def test_rubin_original_downloads_use_verified_fullsize_publisher_files():
    surveys={s['id']:s for s in TestClient(app).get('/api/config').json()['surveys']}
    expected=[('rubin-2026','noirlab2618a',55536,30291,'10.09 GB'),
              ('rubin-2026','noirlab2616a',56428,29949,'10.14 GB'),
              ('rubin-first-look','noirlab2521a',97943,51536,'15.14 GB'),
              ('rubin-first-look','noirlab2521b',84000,51500,'25.96 GB'),
              ('rubin-2026','noirlab2625a',16185,14875,'1.44 GB')]
    for survey_id,filename,width,height,size in expected:
        url='/api/rubin-originals/'+filename+'/download'
        link=next(link for link in surveys[survey_id]['explore_links'] if link['url']==url)
        assert f'{width:,} × {height:,}' in link['description']
        assert size in link['name'] and 'original TIFF' in link['name']
