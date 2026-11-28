import hashlib
import json
from pathlib import Path

import pytest

import setup_three


@pytest.fixture
def upstream_module():
    path = Path(__file__).parents[1] / 'static' / 'vendor' / 'three' / 'three.module.js'
    if not path.is_file():
        pytest.skip('Run setup_three.py to install the pinned Three.js assets')
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() == setup_three.THREE_MODULE_INSTALLED_SHA256:
        data = data.replace(setup_three.XR_OPTION_REPLACEMENT, setup_three.XR_OPTION_ANCHOR)
        data = data.replace(setup_three.XR_BRANCH_REPLACEMENT, setup_three.XR_BRANCH_ANCHOR)
    assert hashlib.sha256(data).hexdigest() == setup_three.THREE_MODULE_UPSTREAM_SHA256
    return data


def offline_client(monkeypatch, responses=None):
    requests = []

    class Client:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def get(self, url):
            requests.append(url)
            assert responses is not None, 'Verified installed assets must not require a download'

            class Response:
                content = responses[url]

                def raise_for_status(self):
                    pass

            return Response()

    monkeypatch.setattr(setup_three.httpx, 'Client', Client)
    return requests


def module_install(monkeypatch, tmp_path):
    monkeypatch.setattr(setup_three, 'DESTINATION', tmp_path)
    monkeypatch.setattr(setup_three, 'FILES', [setup_three.FILES[0]])
    return tmp_path / 'three.module.js'


def test_pinned_patch_is_repeatable_and_preserves_upstream_license(upstream_module):
    patched = setup_three.patch_three_module(upstream_module)
    assert hashlib.sha256(patched).hexdigest() == setup_three.THREE_MODULE_INSTALLED_SHA256
    assert setup_three.patch_three_module(patched) == patched
    assert patched.split(b'*/', 1)[0] == upstream_module.split(b'*/', 1)[0]
    assert patched.count(b'this.preferWebGLLayer = false;') == 1
    assert patched.count(setup_three.XR_BRANCH_REPLACEMENT) == 1


def test_patch_rejects_changed_upstream_before_installing(upstream_module):
    with pytest.raises(RuntimeError, match='upstream checksum mismatch'):
        setup_three.patch_three_module(upstream_module + b'\n// altered\n')


def test_existing_verified_module_upgrades_offline_and_records_both_hashes(monkeypatch, tmp_path, upstream_module):
    path = module_install(monkeypatch, tmp_path)
    path.write_bytes(upstream_module)
    requests = offline_client(monkeypatch)
    setup_three.install()
    expected = setup_three.patch_three_module(upstream_module)
    assert path.read_bytes() == expected
    metadata = json.loads((tmp_path / 'provenance.json').read_text())['files'][0]
    assert metadata['sha256'] == hashlib.sha256(expected).hexdigest()
    assert metadata['upstream_sha256'] == setup_three.THREE_MODULE_UPSTREAM_SHA256
    assert metadata['patches'] == [setup_three.XR_COMPATIBILITY_PATCH]
    setup_three.install()
    assert path.read_bytes() == expected
    assert requests == []


def test_fresh_download_is_pinned_before_compatibility_patch(monkeypatch, tmp_path, upstream_module):
    path = module_install(monkeypatch, tmp_path)
    url = f'https://unpkg.com/three@{setup_three.VERSION}/build/three.module.js'
    requests = offline_client(monkeypatch, {url: upstream_module})
    setup_three.install()
    assert requests == [url]
    assert path.read_bytes() == setup_three.patch_three_module(upstream_module)


def test_invalid_download_does_not_replace_existing_module(monkeypatch, tmp_path):
    path = module_install(monkeypatch, tmp_path)
    original = b'existing local module'
    path.write_bytes(original)
    url = f'https://unpkg.com/three@{setup_three.VERSION}/build/three.module.js'
    offline_client(monkeypatch, {url: b'unexpected upstream response'})
    with pytest.raises(RuntimeError, match='upstream checksum mismatch'):
        setup_three.install()
    assert path.read_bytes() == original
    assert not (tmp_path / 'provenance.json').exists()
