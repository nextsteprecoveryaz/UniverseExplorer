"""Original release bytes and local derived tiles stay separate from image imports."""
import hashlib
import io
import json
import os
import struct

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image

import atlas
import release_images as releases


@pytest.fixture
def release_client(tmp_path, monkeypatch):
    output = io.BytesIO()
    image = Image.new('RGB', (12, 6), (12, 34, 56))
    image.putpixel((5, 3), (201, 103, 17))
    image.save(output, format='PNG')
    content = output.getvalue()
    item = {**releases.GAIA, 'width': 12, 'height': 6, 'bytes': len(content),
            'filename': 'test-original.png', 'sha256': hashlib.sha256(content).hexdigest()}
    monkeypatch.setattr(releases, 'GAIA', item)
    monkeypatch.setattr(releases, 'RELEASES', {item['id']: item})
    monkeypatch.setattr(releases, 'ROOT', tmp_path / 'originals')
    monkeypatch.setattr(releases, 'HIPS_ROOT', tmp_path / 'hips')
    monkeypatch.setattr(atlas, 'SURVEYS', {item['id']: {
        'id': item['id'], 'local_release': item['id'], 'url': 'http://localhost/local-hips'}})
    releases.ROOT.mkdir()
    path = releases.ROOT / item['filename']
    path.write_bytes(content)

    def forbidden(*args, **kwargs):
        raise AssertionError('A local release must not request remote pixels or use the tile cache.')

    monkeypatch.setattr(atlas, 'read_tile_remote', forbidden)
    monkeypatch.setattr(atlas, 'fetch_tile', forbidden)
    monkeypatch.setattr(atlas.cache, 'get', forbidden)
    application = FastAPI()
    application.include_router(releases.router)
    application.include_router(atlas.router)
    with TestClient(application, follow_redirects=False) as client:
        yield client, item, path, content


def prepared_map(item, content):
    root = releases.HIPS_ROOT / item['id']
    (root / 'Norder3' / 'Dir0').mkdir(parents=True)
    (root / 'properties').write_text('hips_order = 3\nhips_frame = galactic\nhips_tile_width = 512\nhips_tile_format = png\n', encoding='utf-8')
    (root / 'Norder3' / 'Allsky.png').write_bytes(content)
    (root / 'Norder3' / 'Dir0' / 'Npix0.png').write_bytes(content)
    (root / 'Moc.fits').write_bytes(b'LOCAL TEST MOC')
    (root / 'ready.json').write_text(json.dumps({'source_sha256': item['sha256'], 'max_order': 3}), encoding='utf-8')
    return root


def test_manifest_exposes_native_dimensions_and_relative_asset_urls(release_client):
    client, item, path, content = release_client
    response = client.get('/api/releases/gaia-dr4')
    assert response.status_code == 200
    manifest = response.json()
    assert manifest['local'] is True and manifest['map_available'] is False
    assert (manifest['width'], manifest['height'], manifest['bytes']) == (12, 6, len(content))
    assert manifest['sha256'] == hashlib.sha256(content).hexdigest()
    assert manifest['original_url'] == '/api/releases/gaia-dr4/original'
    assert manifest['download_url'] == '/api/releases/gaia-dr4/original?download=true'
    assert manifest['viewer_url'] == '/release-image.html?id=gaia-dr4'
    assert manifest['source_url'] == item['source_url']
    assert 'filename' not in manifest and str(path) not in response.text


def test_original_and_download_preserve_publisher_bytes(release_client):
    client, item, path, content = release_client
    for suffix in ['', '?download=true']:
        response = client.get('/api/releases/gaia-dr4/original' + suffix)
        assert response.status_code == 200 and response.content == content
        assert response.headers['content-type'] == 'image/png'
        assert int(response.headers['content-length']) == len(content)
        assert response.headers['cache-control'] == 'private, max-age=86400'
        if suffix:
            assert 'attachment;' in response.headers['content-disposition']
            assert item['filename'] in response.headers['content-disposition']
    assert path.read_bytes() == content


@pytest.mark.parametrize('range_value,start,end', [('bytes=0-23', 0, 23), ('bytes=24-', 24, None), ('bytes=-12', -12, None)])
def test_original_supports_byte_ranges_without_reencoding(release_client, range_value, start, end):
    client, _, _, content = release_client
    response = client.get('/api/releases/gaia-dr4/original', headers={'Range': range_value})
    assert response.status_code == 206
    assert response.content == content[start:end + 1 if end is not None else None]
    assert response.headers['accept-ranges'] == 'bytes'
    assert response.headers['content-range'].endswith('/' + str(len(content)))


def test_out_of_range_request_is_rejected(release_client):
    client, _, _, content = release_client
    response = client.get('/api/releases/gaia-dr4/original', headers={'Range': f'bytes={len(content)+100}-'})
    assert response.status_code == 416


@pytest.mark.parametrize('suffix', ['', '/original', '/hips/properties'])
def test_unknown_release_never_selects_an_arbitrary_file(release_client, suffix):
    client, _, _, _ = release_client
    assert client.get('/api/releases/unknown' + suffix).status_code == 404


def test_missing_original_redirects_only_to_the_allowlisted_publisher(release_client):
    client, item, path, _ = release_client
    path.unlink()
    assert client.get('/api/releases/gaia-dr4').json()['local'] is False
    for suffix in ['', '?download=true']:
        response = client.get('/api/releases/gaia-dr4/original' + suffix)
        assert response.status_code == 307
        assert response.headers['location'] == item['publisher_url']


@pytest.mark.parametrize('damage', ['short', 'signature', 'dimensions', 'same_size_pixels'])
def test_corrupt_local_original_is_not_served_as_a_verified_release(release_client, damage):
    client, item, path, content = release_client
    # Warm any identity cache first, then change the file while preserving its
    # length/header in the pixel-corruption case.
    assert client.get('/api/releases/gaia-dr4').json()['local'] is True
    changed = bytearray(content)
    if damage == 'short':
        changed = changed[:-1]
    elif damage == 'signature':
        changed[:8] = b'NOT A PNG'
    elif damage == 'dimensions':
        changed[16:20] = struct.pack('>I', 13)
    else:
        index = changed.find(b'IDAT') + 4
        changed[index] ^= 1
    previous = path.stat().st_mtime_ns
    path.write_bytes(changed)
    os.utime(path, ns=(previous + 1_000_000_000, previous + 1_000_000_000))
    assert client.get('/api/releases/gaia-dr4').json()['local'] is False
    response = client.get('/api/releases/gaia-dr4/original')
    assert response.status_code == 307 and response.headers['location'] == item['publisher_url']


@pytest.mark.parametrize('damage', ['missing', 'invalid_json', 'wrong_source', 'wrong_order', 'missing_allsky'])
def test_incomplete_or_stale_projection_is_not_published(release_client, damage):
    client, item, _, content = release_client
    root = prepared_map(item, content)
    if damage == 'missing':
        (root / 'ready.json').unlink()
    elif damage == 'invalid_json':
        (root / 'ready.json').write_text('{unfinished', encoding='utf-8')
    elif damage == 'missing_allsky':
        (root / 'Norder3' / 'Allsky.png').unlink()
    else:
        marker = {'source_sha256': item['sha256'], 'max_order': 3}
        marker['source_sha256' if damage == 'wrong_source' else 'max_order'] = '0' * 64 if damage == 'wrong_source' else 4
        (root / 'ready.json').write_text(json.dumps(marker), encoding='utf-8')
    assert client.get('/api/releases/gaia-dr4').json()['map_available'] is False
    assert client.get('/api/releases/gaia-dr4/hips/properties').status_code == 404


@pytest.mark.parametrize('cached_only', [False, True])
def test_local_hips_preserves_tile_bytes_without_network_or_cache(release_client, monkeypatch, cached_only):
    client, item, _, content = release_client
    root = prepared_map(item, content)
    monkeypatch.setattr(atlas, 'CACHED_ONLY', cached_only)
    assert client.get('/api/releases/gaia-dr4').json()['map_available'] is True
    direct = client.get('/api/releases/gaia-dr4/hips/Norder3/Dir0/Npix0.png')
    mapped = client.get('/api/atlas/surveys/gaia-dr4/Norder3/Dir0/Npix0.png')
    assert direct.status_code == mapped.status_code == 200
    assert direct.content == mapped.content == content
    assert mapped.headers['content-type'] == 'image/png'
    assert mapped.headers['x-atlas-cache'] == 'local-original-projection'
    original_properties = (root / 'properties').read_bytes()
    properties = client.get('/api/atlas/surveys/gaia-dr4/properties')
    assert properties.status_code == 200 and properties.content.startswith(original_properties)
    assert b'hips_order = 3' in properties.content and b'hips_frame = galactic' in properties.content
    assert b'/api/atlas/surveys/gaia-dr4' in properties.content
    assert (root / 'properties').read_bytes() == original_properties
    assert client.get('/api/releases/gaia-dr4/hips/Moc.fits').content == b'LOCAL TEST MOC'


@pytest.mark.parametrize('part', ['../original.png', 'Norder3/../../original.png', r'Norder3\Dir0\Npix0.png',
                                  'Norder4/Dir0/Npix0.png', 'Norder3/Dir0/Npix0.jpg', 'ready.json',
                                  'Norder3/Dir0/Npix0.png?source=https://other.invalid'])
def test_local_hips_rejects_traversal_and_non_tile_paths(release_client, part):
    _, item, _, content = release_client
    prepared_map(item, content)
    with pytest.raises(HTTPException) as error:
        releases.map_file(item['id'], part)
    assert error.value.status_code == 404


def test_missing_valid_tile_returns_404_without_remote_fallback(release_client):
    client, item, _, content = release_client
    prepared_map(item, content)
    assert client.get('/api/atlas/surveys/gaia-dr4/Norder3/Dir0/Npix999.png').status_code == 404
    assert client.get('/api/releases/gaia-dr4/hips/%2e%2e/%2e%2e/original.png').status_code == 404
