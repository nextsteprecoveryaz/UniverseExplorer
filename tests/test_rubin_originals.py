"""Original downloads preserve bytes and resume only from the same publisher file."""
import hashlib
import io
import json
import os
import struct
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
from PIL import Image
import pytest

import download_rubin_originals as downloader
import rubin_originals as originals


@pytest.fixture
def source(tmp_path, monkeypatch):
    stream = io.BytesIO()
    Image.new('RGB', (12, 6), (19, 37, 83)).save(stream, format='TIFF')
    content = stream.getvalue()
    ident = 'noirlab2618a'
    monkeypatch.setattr(originals, 'ROOT', tmp_path / 'rubin')
    originals.ROOT.mkdir()
    monkeypatch.setattr(originals, 'RELEASES', {ident: {
        'title': 'Test original', 'width': 12, 'height': 6, 'bytes': len(content),
        'source_url': 'https://rubinobservatory.org/test'}})
    monkeypatch.setattr(downloader, 'RESERVE', 0)
    monkeypatch.setattr(downloader, 'CHUNK', 16)
    monkeypatch.setattr(downloader.time, 'sleep', lambda _: None)
    return originals.release(ident), content


def mock_publisher(monkeypatch, item, content, handler=None):
    calls = []
    headers = {'etag': '"unchanged-source"', 'last-modified': 'Wed, 02 Dec 2026 12:00:00 GMT',
               'content-length': str(len(content)), 'content-type': 'image/tiff'}
    def serve(request):
        assert str(request.url) == item['publisher_url']
        calls.append(request)
        if handler:
            answer = handler(request, headers)
            if answer is not None:
                return answer
        if request.method == 'HEAD':
            return httpx.Response(200, headers=headers)
        start = int(request.headers.get('Range', 'bytes=0-').split('=')[1].split('-')[0])
        if start:
            return httpx.Response(206, headers={**headers, 'content-length': str(len(content)-start),
                'content-range': f'bytes {start}-{len(content)-1}/{len(content)}'}, stream=httpx.ByteStream(content[start:]))
        return httpx.Response(200, headers=headers, stream=httpx.ByteStream(content))
    client_type = httpx.Client
    monkeypatch.setattr(downloader.httpx, 'Client', lambda **kwargs: client_type(transport=httpx.MockTransport(serve), **kwargs))
    return calls, headers


def make_partial(item, content, headers, size=32):
    partial = originals.ROOT / (item['filename'] + '.part')
    partial.write_bytes(content[:size])
    metadata = {'publisher_url': item['publisher_url'], 'bytes': item['bytes'], **downloader.validator(headers)}
    downloader.write_json(partial.with_suffix(partial.suffix + '.json'), metadata)
    return partial


def test_complete_download_records_original_bytes_dimensions_and_checksum(source, monkeypatch):
    item, content = source
    calls, _ = mock_publisher(monkeypatch, item, content)
    result = downloader.download_one(item['id'])
    final = originals.ROOT / item['filename']
    assert final.read_bytes() == content
    assert result['sha256'] == hashlib.sha256(content).hexdigest()
    assert result['bytes'] == len(content) and (result['width'], result['height']) == (12, 6)
    assert result['state'] == 'complete'
    assert not final.with_suffix('.tif.part').exists()
    assert [request.method for request in calls] == ['HEAD', 'GET']
    assert originals.local_original(item['id'])[0] == final
    # Already verified originals never incur another transfer or full-file hash.
    monkeypatch.setattr(downloader.hashlib, 'file_digest', lambda *args: pytest.fail('No repeat hash'))
    downloader.download_one(item['id'])
    assert len(calls) == 2


def test_network_interruption_resumes_with_if_range_and_preserves_exact_bytes(source, monkeypatch):
    item, content = source
    first = True
    class Interrupted(httpx.SyncByteStream):
        def __iter__(self):
            yield content[:32]
            raise httpx.ReadError('Connection interrupted')
    def handler(request, headers):
        nonlocal first
        if request.method == 'GET' and first:
            first = False
            return httpx.Response(200, headers=headers, stream=Interrupted())
    calls, _ = mock_publisher(monkeypatch, item, content, handler)
    manifest = downloader.download_one(item['id'])
    requests = [request for request in calls if request.method == 'GET']
    assert len(requests) == 2 and requests[1].headers['Range'] == 'bytes=32-'
    assert requests[1].headers['If-Range'] == '"unchanged-source"'
    assert (originals.ROOT / item['filename']).read_bytes() == content
    assert manifest['sha256'] == hashlib.sha256(content).hexdigest()


def test_restart_preserves_partial_when_source_validator_changes(source, monkeypatch):
    item, content = source
    calls, headers = mock_publisher(monkeypatch, item, content)
    partial = make_partial(item, content, {**headers, 'etag': '"older-source"'})
    before = partial.read_bytes()
    with pytest.raises(ValueError, match='source changed'):
        downloader.download_one(item['id'])
    assert partial.read_bytes() == before
    assert [request.method for request in calls] == ['HEAD']


def test_resume_does_not_append_when_server_ignores_range(source, monkeypatch):
    item, content = source
    def handler(request, headers):
        if request.method == 'GET':
            return httpx.Response(200, headers=headers, content=content)
    _, headers = mock_publisher(monkeypatch, item, content, handler)
    partial = make_partial(item, content, headers)
    with pytest.raises(ValueError, match='safe byte-range resume'):
        downloader.download_one(item['id'])
    assert partial.read_bytes() == content[:32]
    assert not (originals.ROOT / item['filename']).exists()


def test_wrong_tiff_dimensions_never_publish_a_complete_original(source, monkeypatch):
    item, content = source
    monkeypatch.setitem(originals.RELEASES[item['id']], 'width', 13)
    mock_publisher(monkeypatch, item, content)
    with pytest.raises(ValueError, match='TIFF dimensions'):
        downloader.download_one(item['id'])
    assert not (originals.ROOT / item['filename']).exists()
    assert originals.release_status(item['id'])['complete'] is False


def test_unknown_existing_tiff_is_preserved_without_adoption(source, monkeypatch):
    item, content = source
    path = originals.ROOT / item['filename']
    path.write_bytes(content)
    calls, _ = mock_publisher(monkeypatch, item, content)
    with pytest.raises(ValueError, match='without adoption'):
        downloader.download_one(item['id'])
    assert path.read_bytes() == content
    assert originals.local_original(item['id'])[0] is None
    assert [request.method for request in calls] == ['HEAD']


def test_changed_publisher_length_stops_before_download(source, monkeypatch):
    item, content = source
    def handler(request, headers):
        return httpx.Response(200, headers={**headers, 'content-length': str(len(content) + 1)})
    calls, _ = mock_publisher(monkeypatch, item, content, handler)
    with pytest.raises(ValueError, match='byte length changed'):
        downloader.download_one(item['id'])
    assert [request.method for request in calls] == ['HEAD']


def test_transient_publisher_metadata_failure_is_retried_before_download(source, monkeypatch):
    item, content = source
    head_count = 0
    def handler(request, headers):
        nonlocal head_count
        if request.method == 'HEAD':
            head_count += 1
            if head_count == 1:
                return httpx.Response(503)
    calls, _ = mock_publisher(monkeypatch, item, content, handler)
    downloader.download_one(item['id'], attempts=3)
    assert [request.method for request in calls] == ['HEAD', 'HEAD', 'GET']
    assert (originals.ROOT / item['filename']).read_bytes() == content


def test_permanent_metadata_failure_is_not_retried_or_downloaded(source, monkeypatch):
    item, content = source
    calls, _ = mock_publisher(monkeypatch, item, content,
                              lambda request, headers: httpx.Response(404))
    with pytest.raises(httpx.HTTPStatusError):
        downloader.download_one(item['id'], attempts=3)
    assert [request.method for request in calls] == ['HEAD']
    assert not (originals.ROOT / item['filename']).exists()


def test_existing_verified_file_is_not_relabelled_as_a_changed_publisher_revision(source, monkeypatch):
    item, content = source
    changed = False
    def handler(request, headers):
        if changed:
            return httpx.Response(200, headers={**headers, 'etag': '"new-publisher-revision"'})
    calls, _ = mock_publisher(monkeypatch, item, content, handler)
    manifest = downloader.download_one(item['id'])
    manifest['state'] = 'verified'  # Interrupted after publishing, before completion record.
    downloader.write_json(originals.ROOT / (item['id'] + '.json'), manifest)
    changed = True
    with pytest.raises(ValueError, match='source changed'):
        downloader.download_one(item['id'])
    assert (originals.ROOT / item['filename']).read_bytes() == content
    saved = originals.read_json(originals.ROOT / (item['id'] + '.json'))
    assert saved['etag'] == '"unchanged-source"' and saved['state'] == 'verified'
    assert [request.method for request in calls] == ['HEAD', 'GET', 'HEAD']


def test_verified_final_recovers_without_space_for_another_complete_copy(source, monkeypatch):
    item, content = source
    calls, _ = mock_publisher(monkeypatch, item, content)
    manifest = downloader.download_one(item['id'])
    manifest['state'] = 'verified'
    downloader.write_json(originals.ROOT / (item['id'] + '.json'), manifest)
    monkeypatch.setattr(downloader.shutil, 'disk_usage', lambda _: SimpleNamespace(free=1))
    monkeypatch.setattr(downloader.argparse.ArgumentParser, 'parse_args', lambda _: SimpleNamespace(only=[item['id']], workers=1))
    downloader.main()
    assert originals.local_original(item['id'])[0] == originals.ROOT / item['filename']
    assert [request.method for request in calls] == ['HEAD', 'GET', 'HEAD']


def test_partial_status_is_honest_and_download_routes_never_start_a_transfer(source, monkeypatch):
    item, content = source
    app = FastAPI()
    app.include_router(originals.router)
    client = TestClient(app, follow_redirects=False)
    partial = originals.ROOT / (item['filename'] + '.part')
    with partial.open('wb') as output:
        output.write(content[:32])
        output.flush()
        row = client.get('/api/rubin-originals/status').json()['originals'][0]
        assert row['downloaded_bytes'] == 32 and row['state'] == 'partial'
        assert row['complete'] is False and row['sha256'] is None
    response = client.get(row['download_url'])
    assert response.status_code == 307 and response.headers['location'] == item['publisher_url']
    assert client.get('/api/rubin-originals/unknown/download').status_code == 404
    assert client.get('/api/rubin-originals/..%2Fnoirlab2618a/download').status_code == 404


def test_local_download_supports_ranges_and_invalidates_changed_files(source, monkeypatch):
    item, content = source
    mock_publisher(monkeypatch, item, content)
    downloader.download_one(item['id'])
    app = FastAPI()
    app.include_router(originals.router)
    client = TestClient(app, follow_redirects=False)
    row = client.get('/api/rubin-originals/status').json()['originals'][0]
    assert row['complete'] is True and row['downloaded_bytes'] == len(content)
    response = client.get(row['download_url'], headers={'Range': 'bytes=0-31'})
    assert response.status_code == 206 and response.content == content[:32]
    assert 'attachment;' in response.headers['content-disposition']
    final = originals.ROOT / item['filename']
    stat = final.stat()
    os.utime(final, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    assert client.get('/api/rubin-originals/status').json()['originals'][0]['complete'] is False
    assert client.get(row['download_url']).status_code == 307


@pytest.mark.parametrize('order', ['<', '>'])
def test_bigtiff_native_dimensions_without_pixel_decoding(tmp_path, order):
    path = tmp_path / 'big.tif'
    header = (b'II' if order == '<' else b'MM') + struct.pack(order + 'HHHQ', 43, 8, 0, 16)
    directory = struct.pack(order + 'Q', 2)
    for tag, value in [(256, 97943), (257, 51536)]:
        directory += struct.pack(order + 'HHQQ', tag, 16, 1, value)
    path.write_bytes(header + directory + struct.pack(order + 'Q', 0))
    assert originals.tiff_dimensions(path) == (97943, 51536)


def test_if_range_uses_last_modified_when_etag_is_weak():
    result = downloader.validator({'etag': 'W/"weak"', 'last-modified': 'Wed, 02 Dec 2026 12:00:00 GMT'})
    assert result['if_range'] == result['last_modified']
