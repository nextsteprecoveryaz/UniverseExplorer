"""Install a pinned, checksum-verified Three.js viewer for local/offline previews."""
import hashlib
import json
from pathlib import Path

import httpx

VERSION = '0.180.0'
DESTINATION = Path(__file__).parent / 'static' / 'vendor' / 'three'
THREE_MODULE_UPSTREAM_SHA256 = 'c8211c69345d2e9949dc7a8ac969380497aa0600a5a8ac6a459c8cd02dd9cb8a'
THREE_MODULE_INSTALLED_SHA256 = 'ac313656e652edf5068116132adf051b8409d6167772f435036e04fe256a052b'
XR_COMPATIBILITY_PATCH = 'universe-explorer-prefer-webgl-layer-v1'
XR_OPTION_ANCHOR = b'\t\tthis.cameraAutoUpdate = true;'
XR_OPTION_REPLACEMENT = XR_OPTION_ANCHOR + b'''\n
\t\t/**
\t\t * Prefer the standard XRWebGLLayer for desktop OpenXR compatibility.
\t\t * Universe Explorer opt-in; configure before starting an XR session.
\t\t * @type {boolean}
\t\t * @default false
\t\t */
\t\tthis.preferWebGLLayer = false;'''
XR_BRANCH_ANCHOR = b"const supportsLayers = supportsGlBinding && 'createProjectionLayer' in XRWebGLBinding.prototype;"
XR_BRANCH_REPLACEMENT = b"const supportsLayers = scope.preferWebGLLayer !== true && supportsGlBinding && 'createProjectionLayer' in XRWebGLBinding.prototype;"
# GLTFLoader's checksum is after flattening its one relative addon import.
FILES = [
    ('three.module.js', 'build/three.module.js', THREE_MODULE_INSTALLED_SHA256),
    ('three.core.js', 'build/three.core.js', 'eb077d2417f61d3e6d9264c317cabc4ea35769ed6b0ab533067292a550784c20'),
    ('OrbitControls.js', 'examples/jsm/controls/OrbitControls.js', 'b97879c748170baadeb3fb84cea1ffdf4674e283dc06042f34e2acb95a76042c'),
    ('GLTFLoader.js', 'examples/jsm/loaders/GLTFLoader.js', 'adbbafe8ce40416525b6be0ee5cac0d3782482bcf0122c8ca8ec1ffa77d3440b'),
    ('BufferGeometryUtils.js', 'examples/jsm/utils/BufferGeometryUtils.js', 'fda7e946b8e0b5ab39b779206589e7a1079a22eb24efb89d7223e03fdfb1f751'),
    ('LICENSE', 'LICENSE', 'bfe119ea4fd413f5f7ca3fcd63adb0c4a073ed39daa2fe7d3e6b769e21272601'),
]


def patch_three_module(data: bytes) -> bytes:
    """Apply one scoped XR option to the exact pinned upstream; retain its license."""
    digest = hashlib.sha256(data).hexdigest()
    if digest == THREE_MODULE_INSTALLED_SHA256:
        return data
    if digest != THREE_MODULE_UPSTREAM_SHA256:
        raise RuntimeError('Three.js upstream checksum mismatch: three.module.js')
    if data.count(XR_OPTION_ANCHOR) != 1 or data.count(XR_BRANCH_ANCHOR) != 1:
        raise RuntimeError('Three.js XR compatibility patch does not match the pinned source')
    patched = data.replace(XR_OPTION_ANCHOR, XR_OPTION_REPLACEMENT).replace(XR_BRANCH_ANCHOR, XR_BRANCH_REPLACEMENT)
    if hashlib.sha256(patched).hexdigest() != THREE_MODULE_INSTALLED_SHA256:
        raise RuntimeError('Three.js XR compatibility patch checksum mismatch')
    return patched


def install():
    DESTINATION.mkdir(parents=True, exist_ok=True)
    manifest = {'package': 'three', 'version': VERSION, 'files': []}
    with httpx.Client(timeout=120, follow_redirects=True) as client:
        for name, upstream, expected in FILES:
            path = DESTINATION / name
            source = f'https://unpkg.com/three@{VERSION}/{upstream}'
            data = path.read_bytes() if path.is_file() else b''
            if hashlib.sha256(data).hexdigest() != expected:
                # Upgrade a verified previous installation without a network request.
                if name != 'three.module.js' or hashlib.sha256(data).hexdigest() != THREE_MODULE_UPSTREAM_SHA256:
                    response = client.get(source)
                    response.raise_for_status()
                    data = response.content
                if name == 'three.module.js':
                    data = patch_three_module(data)
                elif name == 'GLTFLoader.js':
                    data = data.replace(b'../utils/BufferGeometryUtils.js', b'./BufferGeometryUtils.js')
                if hashlib.sha256(data).hexdigest() != expected:
                    raise RuntimeError('Three.js checksum mismatch: ' + name)
                temporary = path.with_suffix(path.suffix + '.download')
                temporary.write_bytes(data)
                temporary.replace(path)
            metadata = {'file': name, 'source': source, 'sha256': expected,
                        'patched_relative_import': name == 'GLTFLoader.js'}
            if name == 'three.module.js':
                metadata.update(upstream_sha256=THREE_MODULE_UPSTREAM_SHA256,
                                patches=[XR_COMPATIBILITY_PATCH])
            manifest['files'].append(metadata)
            print('Verified Three.js ' + name)
    (DESTINATION / 'provenance.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')


if __name__ == '__main__':
    install()
