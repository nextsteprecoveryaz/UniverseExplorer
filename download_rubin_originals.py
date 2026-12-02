"""Download pinned full-size Rubin TIFFs, unchanged, with durable safe resume.

Run .venv/Scripts/python.exe download_rubin_originals.py. At most two originals
download concurrently. Interrupted .part files resume only against the same
publisher validator. Completed files get native dimensions and SHA-256 records.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import time

import httpx
import rubin_originals as originals

CHUNK = 4 * 1024 * 1024
RESERVE = 2 * 1024 ** 3


def now():
    return datetime.now(timezone.utc).isoformat()


def write_json(path, value):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(value, indent=2), encoding='utf-8')
    temporary.replace(path)


@contextmanager
def download_lock(ident):
    path = originals.ROOT / (ident + '.lock')
    with path.open('a+b') as lock:
        lock.seek(0)
        if os.name == 'nt':
            import msvcrt
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as exc:
                raise RuntimeError('Another downloader is already working on ' + ident) from exc
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            lock.seek(0)
            if os.name == 'nt':
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock, fcntl.LOCK_UN)


def validator(headers):
    etag = headers.get('etag', '')
    modified = headers.get('last-modified', '')
    strong = etag if etag and not etag.startswith('W/') else ''
    return {'etag': etag, 'last_modified': modified, 'if_range': strong or modified}


def remote_metadata(client, item):
    response = client.head(item['publisher_url'], headers={'Accept-Encoding': 'identity'})
    response.raise_for_status()
    if int(response.headers.get('content-length', '-1')) != item['bytes']:
        raise ValueError('Publisher byte length changed; original was not overwritten.')
    remote = {'publisher_url': item['publisher_url'], 'bytes': item['bytes'], **validator(response.headers)}
    if not remote['if_range']:
        raise ValueError('Publisher provides no safe resume validator.')
    return remote


def transient(error):
    return not isinstance(error, httpx.HTTPStatusError) or error.response.status_code >= 500 or error.response.status_code == 429


def metadata_with_retry(client, item, attempts):
    for attempt in range(attempts):
        try:
            return remote_metadata(client, item)
        except (httpx.TransportError, httpx.HTTPStatusError) as error:
            if not transient(error) or attempt + 1 == attempts:
                raise
            progress(item['id'], 'checking_source', error=type(error).__name__)
            time.sleep(min(30, 2 ** min(attempt + 1, 5)))
    raise RuntimeError('Publisher metadata could not be checked.')


def require_same_source(previous, current):
    for key in ('publisher_url', 'bytes', 'etag', 'last_modified', 'if_range'):
        if previous.get(key) != current.get(key):
            raise ValueError('Publisher source changed; existing partial file retained for review.')


def validate_response(response, item, offset, remote):
    response.raise_for_status()
    if response.headers.get('content-encoding', 'identity') != 'identity':
        raise ValueError('Publisher returned an encoded transfer instead of original bytes.')
    response_validator = validator(response.headers)
    for key in ('etag', 'last_modified'):
        if remote[key] and response_validator[key] != remote[key]:
            raise ValueError('Publisher validator changed during transfer.')
    if offset:
        expected = f'bytes {offset}-{item["bytes"]-1}/{item["bytes"]}'
        if response.status_code != 206 or response.headers.get('content-range') != expected:
            raise ValueError('Publisher did not honor safe byte-range resume; partial file retained.')
    elif response.status_code != 200:
        raise ValueError('Unexpected publisher response for a complete original.')
    if int(response.headers.get('content-length', '-1')) != item['bytes'] - offset:
        raise ValueError('Publisher transfer has an unexpected byte length.')


def progress(ident, state, saved=0, **extra):
    write_json(originals.ROOT / (ident + '.progress.json'),
               {'id': ident, 'state': state, 'downloaded_bytes': saved, 'updated_at': now(), **extra})


def verify_and_publish(item, partial, remote, digest=None):
    if partial.stat().st_size != item['bytes']:
        raise ValueError('Downloaded original has the wrong byte length.')
    if originals.tiff_dimensions(partial) != (item['width'], item['height']):
        raise ValueError('Downloaded original has the wrong TIFF dimensions.')
    if digest is None:
        with partial.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    final = originals.ROOT / item['filename']
    manifest = {**item, **remote, 'state': 'verified', 'sha256': digest,
                'modified_ns': partial.stat().st_mtime_ns, 'verified_at': now()}
    if partial != final:
        if final.exists():
            raise FileExistsError('Existing original was preserved: ' + str(final))
        # A crash after rename must retain proof that this file passed checks.
        write_json(originals.ROOT / (item['id'] + '.json'), manifest)
        partial.rename(final)
    manifest.update(state='complete', modified_ns=final.stat().st_mtime_ns)
    write_json(originals.ROOT / (item['id'] + '.json'), manifest)
    progress(item['id'], 'complete', item['bytes'])
    print(f'{item["id"]}: COMPLETE {item["bytes"]:,} bytes, {item["width"]} x {item["height"]}, SHA-256 {digest}', flush=True)
    return manifest


def download_one(ident, attempts=12):
    item = originals.release(ident)
    originals.ROOT.mkdir(parents=True, exist_ok=True)
    with download_lock(ident):
        valid, manifest = originals.local_original(ident)
        if valid:
            progress(ident, 'complete', item['bytes'])
            print(ident + ': already verified, preserving original', flush=True)
            return manifest
        final = originals.ROOT / item['filename']
        partial = originals.ROOT / (item['filename'] + '.part')
        metadata = originals.ROOT / (item['filename'] + '.part.json')
        with httpx.Client(timeout=httpx.Timeout(90, connect=30), follow_redirects=True,
                          limits=httpx.Limits(max_connections=1, max_keepalive_connections=1)) as client:
            remote = metadata_with_retry(client, item, attempts)
            if final.exists():
                if (manifest.get('state') not in ('verified', 'complete') or
                        manifest.get('publisher_url') != item['publisher_url'] or
                        manifest.get('bytes') != item['bytes'] or
                        not re.fullmatch(r'[a-f0-9]{64}', str(manifest.get('sha256', '')))):
                    raise ValueError('An existing TIFF has no matching verified download record; it was preserved without adoption.')
                require_same_source(manifest, remote)
                with final.open('rb') as stream:
                    if hashlib.file_digest(stream, 'sha256').hexdigest() != manifest['sha256']:
                        raise ValueError('Existing original failed its saved checksum; it was preserved.')
                return verify_and_publish(item, final, remote)
            if partial.exists() and partial.stat().st_size:
                require_same_source(originals.read_json(metadata), remote)
            write_json(metadata, remote)
            for attempt in range(attempts):
                offset = partial.stat().st_size if partial.exists() else 0
                if offset > item['bytes']:
                    raise ValueError('Existing partial file is larger than the publisher original.')
                if offset == item['bytes']:
                    progress(ident, 'verifying', offset)
                    return verify_and_publish(item, partial, remote)
                if shutil.disk_usage(originals.ROOT).free < item['bytes'] - offset + RESERVE:
                    raise OSError('Not enough free disk space to finish this original safely.')
                digest = hashlib.sha256()
                if offset:
                    progress(ident, 'checking_partial', offset)
                    with partial.open('rb') as stream:
                        while chunk := stream.read(CHUNK):
                            digest.update(chunk)
                headers = {'Accept-Encoding': 'identity'}
                if offset:
                    headers.update({'Range': f'bytes={offset}-', 'If-Range': remote['if_range']})
                print(f'{ident}: downloading from {offset:,} / {item["bytes"]:,} bytes', flush=True)
                progress(ident, 'downloading', offset, attempt=attempt + 1)
                try:
                    with client.stream('GET', item['publisher_url'], headers=headers) as response:
                        validate_response(response, item, offset, remote)
                        with partial.open('ab' if offset else 'wb') as output:
                            saved, last_report, started = offset, time.monotonic(), time.monotonic()
                            for chunk in response.iter_raw(CHUNK):
                                if saved + len(chunk) > item['bytes']:
                                    raise ValueError('Publisher exceeded expected original size.')
                                output.write(chunk)
                                digest.update(chunk)
                                saved += len(chunk)
                                if time.monotonic() - last_report >= 10:
                                    output.flush()
                                    rate = (saved-offset) / max(.001, time.monotonic()-started)
                                    progress(ident, 'downloading', saved, bytes_per_second=round(rate), attempt=attempt + 1)
                                    print(f'{ident}: {saved/item["bytes"]:.1%} ({saved:,} bytes), {rate/1e6:.1f} MB/s', flush=True)
                                    last_report = time.monotonic()
                            output.flush()
                            os.fsync(output.fileno())
                    if saved != item['bytes']:
                        raise httpx.ReadError('Publisher transfer ended before the original was complete.')
                    progress(ident, 'verifying', saved)
                    return verify_and_publish(item, partial, remote, digest.hexdigest())
                except (httpx.TransportError, httpx.HTTPStatusError) as error:
                    if not transient(error):
                        raise
                    progress(ident, 'retrying', partial.stat().st_size if partial.exists() else 0, error=type(error).__name__)
                    if attempt + 1 == attempts:
                        raise
                    time.sleep(min(30, 2 ** min(attempt + 1, 5)))
                    require_same_source(remote, metadata_with_retry(client, item, attempts-attempt-1))
    raise RuntimeError('Original did not finish.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only', nargs='+', choices=list(originals.RELEASES))
    parser.add_argument('--workers', type=int, choices=(1, 2), default=2)
    args = parser.parse_args()
    identifiers = args.only or list(originals.RELEASES)
    originals.ROOT.mkdir(parents=True, exist_ok=True)
    remaining = 0
    for ident in identifiers:
        item = originals.release(ident)
        valid, _ = originals.local_original(ident)
        partial = originals.ROOT / (item['filename'] + '.part')
        # Existing final files are verified/recovered or rejected, never copied
        # over. Recovery needs no second original's worth of free disk space.
        if not valid and not (originals.ROOT / item['filename']).exists():
            remaining += max(0, item['bytes'] - (partial.stat().st_size if partial.exists() else 0))
    if shutil.disk_usage(originals.ROOT).free < remaining + RESERVE:
        parser.error('Insufficient disk space for all selected originals and a 2 GiB reserve.')
    write_json(originals.ROOT / 'downloader.json', {'pid': os.getpid(), 'started_at': now(), 'ids': identifiers, 'workers': args.workers})
    failed = []
    with ThreadPoolExecutor(max_workers=args.workers, thread_name_prefix='rubin-original') as pool:
        futures = {pool.submit(download_one, ident): ident for ident in identifiers}
        for future in as_completed(futures):
            ident = futures[future]
            try:
                future.result()
            except Exception as exc:
                failed.append(ident)
                progress(ident, 'failed', error=str(exc))
                print(f'{ident}: FAILED {type(exc).__name__}: {exc}', flush=True)
    if failed:
        raise SystemExit('Incomplete originals (safe partial files retained): ' + ', '.join(failed))


if __name__ == '__main__':
    main()
