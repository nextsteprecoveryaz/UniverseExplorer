"""Verified, unchanged Rubin publisher TIFFs stored outside the image importer."""
from __future__ import annotations

import json
from pathlib import Path
import re
import struct

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, RedirectResponse

ROOT = Path(__file__).resolve().parent / 'data' / 'release-originals' / 'rubin'
BASE_URL = 'https://storage.noirlab.edu/media/archives/images/original/'
CREDIT = 'NSF–DOE Vera C. Rubin Observatory / NOIRLab / SLAC / AURA'
RELEASES = {
    'noirlab2618a': {'title': 'Rubin COSMOS', 'bytes': 10093474380, 'width': 55536, 'height': 30291,
                    'source_url': 'https://rubinobservatory.org/gallery/image-releases/rubins-cosmos'},
    'noirlab2616a': {'title': 'Rubin Ocean of Stars', 'bytes': 10139801260, 'width': 56428, 'height': 29949,
                    'source_url': 'https://rubinobservatory.org/gallery/image-releases/ocean-of-stars'},
    'noirlab2521a': {'title': 'Rubin Cosmic Treasure Chest · Virgo', 'bytes': 15142805372, 'width': 97943, 'height': 51536,
                    'source_url': 'https://rubinobservatory.org/gallery/collections/news-images/noirlab2521a'},
    'noirlab2521b': {'title': 'Rubin Lagoon and Trifid nebulae', 'bytes': 25956028716, 'width': 84000, 'height': 51500,
                    'source_url': 'https://rubinobservatory.org/gallery/collections/news-images/noirlab2521b'},
    'noirlab2625a': {'title': 'Rubin Seagull Nebula · ComCam', 'bytes': 1444549044, 'width': 16185, 'height': 14875,
                    'source_url': 'https://rubinobservatory.org/gallery/collections/news-images/noirlab2625a'},
}
router = APIRouter(prefix='/api/rubin-originals', tags=['Rubin originals'])


def release(ident: str) -> dict:
    if ident not in RELEASES:
        raise HTTPException(404, 'Unknown Rubin original.')
    return {'id': ident, **RELEASES[ident], 'filename': ident + '.tif',
            'publisher_url': BASE_URL + ident + '.tif', 'credit': CREDIT}


def read_json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding='utf-8'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError, UnicodeError):
        return {}


def file_size(path: Path) -> int:
    # Windows directory metadata may retain size zero while another process has
    # the download open. Query the open file, not that directory entry.
    with path.open('rb') as handle:
        handle.seek(0, 2)
        return handle.tell()


def tiff_dimensions(path: Path) -> tuple[int, int]:
    """Read TIFF/BigTIFF IFD dimension tags without decoding billions of pixels."""
    with path.open('rb') as handle:
        header = handle.read(16)
        if len(header) < 8 or header[:2] not in (b'II', b'MM'):
            raise ValueError('The publisher original is not a TIFF.')
        order = '<' if header[:2] == b'II' else '>'
        version = struct.unpack(order + 'H', header[2:4])[0]
        if version == 42:
            offset = struct.unpack(order + 'I', header[4:8])[0]
            count_fmt, entry_size, value_size = 'H', 12, 4
        elif version == 43 and len(header) == 16 and struct.unpack(order + 'HH', header[4:8]) == (8, 0):
            offset = struct.unpack(order + 'Q', header[8:16])[0]
            count_fmt, entry_size, value_size = 'Q', 20, 8
        else:
            raise ValueError('Unsupported TIFF header.')
        if not 8 <= offset <= path.stat().st_size - struct.calcsize(count_fmt):
            raise ValueError('Invalid TIFF directory offset.')
        handle.seek(offset)
        count_data = handle.read(struct.calcsize(count_fmt))
        count = struct.unpack(order + count_fmt, count_data)[0]
        if not 1 <= count <= 4096:
            raise ValueError('Invalid TIFF directory size.')
        dimensions = {}
        for _ in range(count):
            data = handle.read(entry_size)
            if len(data) != entry_size:
                raise ValueError('Incomplete TIFF directory.')
            tag, kind = struct.unpack(order + 'HH', data[:4])
            if tag not in (256, 257):
                continue
            elements = struct.unpack(order + ('I' if version == 42 else 'Q'), data[4:entry_size-value_size])[0]
            fmt = {3: 'H', 4: 'I', 16: 'Q'}.get(kind)
            if elements != 1 or not fmt or struct.calcsize(fmt) > value_size:
                raise ValueError('Invalid TIFF dimension tag.')
            dimensions[tag] = struct.unpack(order + fmt, data[-value_size:][:struct.calcsize(fmt)])[0]
        if not all(dimensions.get(tag, 0) > 0 for tag in (256, 257)):
            raise ValueError('TIFF image dimensions are missing.')
        return dimensions[256], dimensions[257]


def local_original(ident: str) -> tuple[Path | None, dict]:
    item = release(ident)
    path = ROOT / item['filename']
    manifest = read_json(ROOT / (ident + '.json'))
    try:
        stat = path.stat()
        valid = (manifest.get('state') == 'complete' and manifest.get('publisher_url') == item['publisher_url']
                 and manifest.get('bytes') == stat.st_size == item['bytes']
                 and manifest.get('modified_ns') == stat.st_mtime_ns
                 and manifest.get('width') == item['width'] and manifest.get('height') == item['height']
                 and re.fullmatch(r'[a-f0-9]{64}', str(manifest.get('sha256', '')))
                 and tiff_dimensions(path) == (item['width'], item['height']))
        return (path if valid else None), manifest
    except (OSError, ValueError, struct.error):
        return None, manifest


def release_status(ident: str) -> dict:
    item = release(ident)
    path, manifest = local_original(ident)
    partial = ROOT / (item['filename'] + '.part')
    try:
        saved = item['bytes'] if path else min(file_size(partial), item['bytes'])
    except OSError:
        saved = 0
    state = 'complete' if path else 'partial' if saved else 'not_downloaded'
    progress = read_json(ROOT / (ident + '.progress.json'))
    return {**item, 'state': state, 'downloaded_bytes': saved, 'local': path is not None, 'complete': path is not None,
            'storage_path': str(ROOT / item['filename']), 'download_url': f'/api/rubin-originals/{ident}/download',
            'sha256': manifest.get('sha256') if path else None,
            'verified_at': manifest.get('verified_at') if path else None,
            'download_state': progress.get('state'), 'updated_at': progress.get('updated_at'),
            'error': progress.get('error')}


@router.get('/status')
def status():
    rows = [release_status(ident) for ident in RELEASES]
    return {'originals': rows, 'directory': str(ROOT), 'releases': rows, 'storage_path': str(ROOT)}


@router.get('/{ident}/download')
def download(ident: str):
    item = release(ident)
    path, _ = local_original(ident)
    if path is None:
        return RedirectResponse(item['publisher_url'], status_code=307)
    return FileResponse(path, media_type='image/tiff', filename=item['filename'],
                        headers={'Cache-Control': 'private, max-age=86400'})
