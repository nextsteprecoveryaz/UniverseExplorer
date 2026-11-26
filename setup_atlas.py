"""Vendor the official Aladin Lite distribution for local/offline atlas startup."""
import hashlib
import io
import json
import zipfile
from pathlib import Path
import httpx
root=Path(__file__).parent/'static'/'vendor';root.mkdir(exist_ok=True)
VERSION='3.9.3'
url=f'https://github.com/cds-astro/aladin-lite/releases/download/v{VERSION}/aladin-{VERSION}.zip'
# Published by the official GitHub release asset API for v3.9.3.
ARCHIVE_SHA256='634bb4b17e06bee31df9f73491a01f9ea17133828df08dacb712644fc172522f'
MEMBER='dist/aladin.umd.cjs'
LICENSES=[
    ('COPYING','ALADIN-LICENSE.txt','8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903'),
    ('LICENSE','ALADIN-LGPL.txt','a5681bf9b05db14d86776930017c647ad9e6e56ff6bbcfdf21e5848288dfaf1b'),
]
with httpx.Client(timeout=120,follow_redirects=True) as c:
    r=c.get(url);r.raise_for_status()
    if hashlib.sha256(r.content).hexdigest()!=ARCHIVE_SHA256:raise RuntimeError('Aladin release archive checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(r.content)) as archive:
        # The ES-module aladin.js in this release cannot provide window.A to
        # our classic script tag. The official UMD build embeds its WASM too.
        content=archive.read(MEMBER)
    files={'aladin.js':content}
    for remote,local,expected in LICENSES:
        license_url=f'https://raw.githubusercontent.com/cds-astro/aladin-lite/v{VERSION}/{remote}'
        response=c.get(license_url);response.raise_for_status()
        if hashlib.sha256(response.content).hexdigest()!=expected:raise RuntimeError(f'Aladin {remote} checksum mismatch')
        files[local]=response.content
manifest={'version':VERSION,'source':url,'archive_sha256':ARCHIVE_SHA256,'archive_member':MEMBER,
          'verified_against':f'https://api.github.com/repos/cds-astro/aladin-lite/releases/tags/v{VERSION}',
          'bytes':len(content),'sha256':hashlib.sha256(content).hexdigest(),'license':'LGPL-3.0','project':'https://github.com/cds-astro/aladin-lite'}
files['aladin-manifest.json']=(json.dumps(manifest,indent=2)+'\n').encode('utf-8')
# Fetch and verify everything before replacing the currently working bundle.
for name,data in files.items():
    target=root/name;temporary=target.with_suffix(target.suffix+'.download')
    temporary.write_bytes(data);temporary.replace(target)
print(json.dumps(manifest))
