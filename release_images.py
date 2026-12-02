"""Publisher originals, separate from the size-limited Image Lab importer."""
from pathlib import Path
import json
import re
import struct
import hashlib
from functools import lru_cache

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, RedirectResponse

ROOT = Path(__file__).parent / 'data' / 'release-originals'
HIPS_ROOT = Path(__file__).parent / 'data' / 'release-hips'
router = APIRouter(prefix='/api/releases', tags=['Released images'])
GAIA = {
    'id': 'gaia-dr4', 'title': 'Gaia DR4 · the Milky Way in full colour',
    'release_date': '2026-12-02', 'width': 16000, 'height': 8000,
    'bytes': 202718634, 'filename': 'gaia-dr4-rgb-cartesian-16000x8000.png',
    'sha256': '4fda12e280f5a547aeaef352da0512539ee6c32cf89e1b687effb18077d85a4c',
    'credit': 'ESA/Gaia/DPAC; acknowledgements: Sandro Moreira, André Moitinho and GAVS, University of Lisbon',
    'description': 'ESA’s highest-resolution Cartesian full-colour sky image from Gaia Data Release 4. The Galactic centre is in the middle, with Galactic longitude increasing to the left. Original image sampling is 81 arcseconds per pixel at the equator; this is a sky visualisation, not the resolving power of Gaia’s measurements.',
    'source_url': 'https://www.esa.int/media/about-us/directorates/science/gaia/the-milky-way-in-full-colour-from-gaia-s-data-release-4',
    'method_url': 'https://www.cosmos.esa.int/web/gaia/dr4-milky-way',
    'publisher_url': 'https://media.esa.int/global/public/common/image/2026/11/gaia-dr4-rgb-cartesian-16000x8000.png?dl',
}
RELEASES = {GAIA['id']: GAIA}


@lru_cache(maxsize=8)
def verified_original(path, modified_ns, size, expected_hash):
    # Recheck if the file changes; repeated pan/zoom/download requests do not
    # repeatedly read a 193 MiB original merely to validate its identity.
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest() == expected_hash


def release(ident):
    if ident not in RELEASES:
        raise HTTPException(404, 'Unknown released image.')
    return RELEASES[ident]


def original_path(ident):
    item = release(ident)
    path = ROOT / item['filename']
    try:
        stat = path.stat()
        if stat.st_size != item['bytes']:
            return None
        with path.open('rb') as handle:
            header = handle.read(24)
        if header[:8] != b'\x89PNG\r\n\x1a\n' or struct.unpack('>II', header[16:24]) != (item['width'], item['height']):
            return None
        if not verified_original(path, stat.st_mtime_ns, stat.st_size, item['sha256']):
            return None
        return path
    except (OSError, struct.error):
        return None


def map_ready(ident='gaia-dr4'):
    item = release(ident)
    root = HIPS_ROOT / ident
    try:
        ready = json.loads((root / 'ready.json').read_text(encoding='utf-8'))
        return ready.get('source_sha256') == item['sha256'] and ready.get('max_order') == 3 and (root / 'properties').is_file() and (root / 'Norder3' / 'Allsky.png').is_file()
    except (OSError, ValueError, AttributeError):
        return False


def map_file(ident, part):
    release(ident)
    if part not in ('properties', 'Moc.fits') and not re.fullmatch(r'Norder[0-3]/(?:Allsky\.png|Dir\d{1,8}/Npix\d{1,8}\.png)', part):
        raise HTTPException(404, 'Unknown released-image tile.')
    if not map_ready(ident):
        raise HTTPException(404, 'This local sky map has not been prepared. The full-resolution original is available from Explore → Gaia DR4 full image.')
    root = (HIPS_ROOT / ident).resolve()
    path = (root / part).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise HTTPException(404, 'This released-image tile is unavailable.')
    return path


@router.get('/{ident}')
def manifest(ident: str):
    item = release(ident)
    return {k: v for k, v in item.items() if k != 'filename'} | {
        'local': original_path(ident) is not None,
        'original_url': f'/api/releases/{ident}/original',
        'download_url': f'/api/releases/{ident}/original?download=true',
        'viewer_url': f'/release-image.html?id={ident}',
        'map_available': map_ready(ident),
    }


@router.get('/{ident}/original')
def original(ident: str, download: bool = False):
    item = release(ident)
    path = original_path(ident)
    if path is None:
        # Other installations can view the actual original without copying a
        # 193 MiB public image into Git or routing it through Image Lab limits.
        return RedirectResponse(item['publisher_url'], status_code=307)
    return FileResponse(path, media_type='image/png',
                        filename=item['filename'] if download else None,
                        headers={'Cache-Control': 'private, max-age=86400'})


@router.get('/{ident}/hips/{part:path}')
def hips(ident: str, part: str):
    path = map_file(ident, part)
    mime = 'text/plain' if part == 'properties' else 'application/fits' if part.endswith('.fits') else 'image/png'
    return FileResponse(path, media_type=mime, headers={'Cache-Control': 'private, max-age=86400'})
