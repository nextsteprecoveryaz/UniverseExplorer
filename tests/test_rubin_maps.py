"""Official Rubin maps keep their native tiles, coverage and cached originals."""
import io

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


def test_webp_only_allsky_and_highest_order_tiles_are_preserved_and_cached(tmp_path,monkeypatch):
    monkeypatch.setattr(cache,'ROOT',tmp_path/'cache')
    monkeypatch.setattr(atlas,'CACHED_ONLY',False)
    output=io.BytesIO()
    Image.new('RGB',(16,16),(25,50,75)).save(output,format='WEBP',lossless=True)
    content=output.getvalue();requested=[]
    def fetch(url):
        requested.append(url)
        return content,'image/webp',url
    monkeypatch.setattr(atlas,'read_tile_remote',fetch)
    with TestClient(app) as client:
        for part in ['Norder3/Allsky.webp','Norder11/Dir10000/Npix12345.webp']:
            path='/api/atlas/surveys/rubin-2026/'+part
            fresh=client.get(path)
            assert fresh.status_code==200 and fresh.content==content
            assert fresh.headers['content-type']=='image/webp'
            assert fresh.headers['x-atlas-retrieval-url']==atlas.SURVEYS['rubin-2026']['url']+'/'+part
            monkeypatch.setattr(atlas,'CACHED_ONLY',True)
            saved=client.get(path)
            assert saved.content==content and saved.headers['x-atlas-cache']=='hit'
            monkeypatch.setattr(atlas,'CACHED_ONLY',False)
    assert len(requested)==2
    assert not atlas.tile_path('Norder3/Allsky.webp?url=https://other.invalid')
    assert not atlas.tile_path('Norder3/Allsky.svg')


def test_rubin_metadata_keeps_native_detail_and_minimum_order():
    original=b'hips_order = 11\nhips_order_min = 3\nhips_tile_width = 512\nhips_tile_format = webp\n'
    rewritten=atlas.rewrite_survey_properties('rubin-2026',original)
    assert rewritten.startswith(original)
    assert b'/api/atlas/surveys/rubin-2026' in rewritten
