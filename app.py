"""Universe Explorer: a loopback-only Windows astronomy workbench."""
import asyncio
import io
import json
import re
import sqlite3
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import quote, urlparse

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, SecretStr
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

import integrations as remote
import science
import object_map
import cloud_ai
import topaz_ai
import recent_archive
import webb_gallery
import photometry
import aladin_desktop
import expeditions
import atlas
import research
import sdss
import narration
import image_3d
import live_enhancement
import gpu_enhancement
import discovery_notebook
import local_narration
import elevenlabs_narration
import tour_stories
import object_research
import workspace
import processing_inputs
import jobs
import tour_packages
import vr
import release_images
import rubin_originals

ROOT=Path(__file__).parent
DATA=ROOT/'data'
DATA.mkdir(exist_ok=True)
@asynccontextmanager
async def lifespan(application):
    yield
    await tour_packages.shutdown()
    await jobs.shutdown()
    image_3d.cancel_active_jobs()
    gpu_enhancement.shutdown()

app=FastAPI(title='Universe Explorer',version='0.1.0',lifespan=lifespan)
app.include_router(expeditions.router)
app.include_router(atlas.router)
app.include_router(research.router)
app.include_router(sdss.router)
app.include_router(narration.router)
app.include_router(image_3d.router)
app.include_router(live_enhancement.router)
app.include_router(gpu_enhancement.router)
app.include_router(discovery_notebook.router)
app.include_router(local_narration.router)
app.include_router(elevenlabs_narration.router)
app.include_router(tour_stories.router)
app.include_router(object_research.router)
app.include_router(workspace.router)
app.include_router(processing_inputs.router)
app.include_router(jobs.router)
app.include_router(tour_packages.router)
app.include_router(vr.router)
app.include_router(release_images.router)
app.include_router(rubin_originals.router)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost','testserver'])
HEAVY=asyncio.Semaphore(1)
CLOUD_BUSY=asyncio.Lock()

SURVEYS=[
 {'id':'2mass','name':'2MASS · near-infrared survey','tag':'NEAR-INFRARED','url':'https://alasky.cds.unistra.fr/2MASS/Color','group':'Telescope views','description':'2MASS J/H/K near-infrared color survey from ground-based telescopes. Space Telescope Live uses this survey behind Webb pointings. Continuous sky context; these pixels are not JWST exposures.'},
 {'id':'webb-color','name':'Webb · released color','tag':'COMPOSITE','url':'https://alasky.cds.unistra.fr/JWST-outreach/CDS_P_JWST_EPO','group':'Telescope views','description':'Selected released JWST outreach composites. Assigned colors combine infrared filters. Coverage is limited to published fields; blank areas are unobserved in this layer.'},
 {'id':'hubble-color','name':'Hubble · released color','tag':'COMPOSITE','url':'https://alasky.cds.unistra.fr/HST-outreach/CDS_P_HST_EPO','group':'Telescope views','description':'Selected Hubble outreach composites, projected onto the sky by CDS. Sparse coverage of released images; not a complete or uniformly processed survey.'},
 {'id':'optical','name':'Visible sky · DSS2','tag':'OPTICAL','url':'https://alasky.cds.unistra.fr/DSS/DSSColor','group':'Telescope views','description':'Digitized Sky Survey from ground-based telescopes, color combined by CDS. Wide sky context; not a Hubble or Webb exposure.'},
 {'id':'desi-dr11','name':'DESI Legacy Surveys · DR11 color','tag':'DR11 · OPTICAL','url':'https://alasky.cds.unistra.fr/DESI-legacy-surveys/DR11/CDS_P_DESI-Legacy-Surveys_DR11_color','group':'Telescope views','description':'Deep optical galaxy imagery from the DESI Legacy Imaging Surveys, projected by CDS. Combines DR11 southern imaging (g/r/i/z) with DR9 northern imaging (g/r/z). Covers about 76% of the sky; gaps have no survey imagery. Observation dates vary by field; this is a published mosaic, not a live camera.','source_url':'https://www.legacysurvey.org/dr11/description/','credit':'DESI Legacy Imaging Surveys / CDS','auto_science':False},
 {'id':'rubin-2026','name':'Rubin Observatory · COSMOS & Ocean of Stars','tag':'2026 · OPTICAL','url':'https://images.rubinobservatory.org/hips/oceancosmosm18/color_gri','group':'Telescope views','description':'Rubin’s 2026 color imagery from the same official tile service used by Rubin Skyviewer. Explore the COSMOS galaxy field and the Ocean of Stars in Lupus with the buttons below. Zooming loads the available full-detail tiles. Coverage is limited to published fields; this is not a live camera or the restricted DP2 release.','source_url':'https://rubinobservatory.org/gallery/image-releases','credit':'NSF–DOE Vera C. Rubin Observatory / NOIRLab / SLAC / AURA','auto_science':False,'rendered_views':False,
  'explore_fields':[
   {'name':'COSMOS · distant galaxies','ra':150.11736,'dec':3.1991,'fov':2.8,'type':'RUBIN · 2026 RELEASE','description':'Explore Rubin’s COSMOS field in Sextans, a deep view of galaxies beyond the foreground stars of the Milky Way. Imagery is the official Rubin gri color mosaic.'},
   {'name':'Ocean of Stars · Lupus','ra':224.76873,'dec':-39.61698,'fov':3.6,'type':'RUBIN · 2026 RELEASE','description':'Explore Rubin’s Ocean of Stars, a rich Milky Way star field in Lupus. This official color mosaic combines observations through the g, r and i filters.'},
  ],'explore_links':[
   {'name':'Seagull Nebula · October release ↗','url':'https://rubinobservatory.org/gallery/collections/news-images/noirlab2625a','description':'Open the official October 22, 2026 release, including its full-size image downloads. This image is separate from the COSMOS and Ocean of Stars sky map.'},
   {'name':'COSMOS · original TIFF · 10.09 GB ↗','url':'/api/rubin-originals/noirlab2618a/download','description':'Publisher original: 55,536 × 30,291 pixels. Uses the verified original saved on this PC when available. Library → Downloads shows its location and status.'},
   {'name':'Ocean of Stars · original TIFF · 10.14 GB ↗','url':'/api/rubin-originals/noirlab2616a/download','description':'Publisher original: 56,428 × 29,949 pixels. Uses the verified original saved on this PC when available. Library → Downloads shows its location and status.'},
   {'name':'Seagull · original TIFF · 1.44 GB ↗','url':'/api/rubin-originals/noirlab2625a/download','description':'Publisher original: 16,185 × 14,875 pixels. Rubin ComCam commissioning image. Library → Downloads shows its location and status.'},
  ]},
 {'id':'rubin-first-look','name':'Rubin Observatory · First Look','tag':'2025 · OPTICAL','url':'https://alasky.cds.unistra.fr/Rubin/CDS_P_Rubin_FirstLook','group':'Telescope views','description':'Rubin First Look color images released June 23, 2025, projected by CDS. Coverage is limited to the Lagoon / Trifid nebulae and a southern Virgo Cluster field. Choose a field below, then zoom and explore. This public mosaic is separate from DP2 and the live alert stream.','source_url':'https://rubinobservatory.org/for-scientists/data-products/recent-data-releases','credit':'Rubin Observatory / NOIRLab / SLAC / NSF / DOE / AURA; HiPS by CDS','auto_science':False,'rendered_views':False,
  'explore_fields':[
   {'name':'Lagoon & Trifid nebulae','ra':271.602278,'dec':-23.8782252,'fov':6.0,'type':'RUBIN FIRST LOOK','description':'Explore the Lagoon and Trifid nebulae in Rubin Observatory’s published First Look mosaic. Zoom into the image to see its finer detail.'},
   {'name':'Virgo · Cosmic Treasure Chest','ra':186.3,'dec':6.9,'fov':3.4,'type':'RUBIN FIRST LOOK','description':'Explore Rubin Observatory’s Cosmic Treasure Chest image in the southern Virgo Cluster. This field includes Messier 49 and many more distant galaxies.'},
  ],'explore_links':[
   {'name':'Virgo · original TIFF · 15.14 GB ↗','url':'/api/rubin-originals/noirlab2521a/download','description':'Publisher original: 97,943 × 51,536 pixels. Full-resolution Cosmic Treasure Chest image. Library → Downloads shows its saved location and status.'},
   {'name':'Lagoon & Trifid · original TIFF · 25.96 GB ↗','url':'/api/rubin-originals/noirlab2521b/download','description':'Publisher original: 84,000 × 51,500 pixels. Full-resolution Lagoon and Trifid image. Library → Downloads shows its saved location and status.'},
  ]},
 {'id':'webb-200','name':'Webb · F200W','tag':'2.0 μm','url':'https://alasky.cds.unistra.fr/JWST/CDS_P_JWST_F200W','group':'Telescope views','description':'JWST F200W near-infrared images (CDS beta mosaic). Broad band includes starlight and other emission; it does not isolate a gas.'},
 {'id':'webb-444','name':'Webb · F444W','tag':'4.4 μm','url':'https://alasky.cds.unistra.fr/JWST/CDS_P_JWST_F444W','group':'Telescope views','description':'JWST F444W infrared images (CDS beta mosaic). Mixed continuum and emission features; not an isolated chemical map.'},
 {'id':'hydrogen','name':'Ionized hydrogen · Hα','tag':'656.3 nm','url':'https://alasky.cds.unistra.fr/FinkbeinerHalpha','group':'Gas & wavelength lenses','description':'Finkbeiner H-alpha composite survey: a real map tracing ionized hydrogen emission. Lower resolution than Hubble/Webb; no depth or abundance measurement is implied.'},
 {'id':'hst-ha','name':'Hubble · Hα filters','tag':'F656N / F657N','url':'https://alasky.cds.unistra.fr/HST-hips/filter_Halpha_hips','group':'Gas & wavelength lenses','description':'Hubble exposures through F656N / F657N narrowband filters. Sparse coverage. These bands include continuum and may include nearby lines; continuum subtraction is needed for quantitative gas measurements.'},
 {'id':'oxygen','name':'Hubble · oxygen [O III] band','tag':'F502N','url':'https://alasky.cds.unistra.fr/HST-hips/filter_OIII_hips','group':'Gas & wavelength lenses','description':'Hubble F502N exposures include the [O III] 500.7 nm line plus continuum. Sparse coverage; a filter view, not a calibrated abundance map.'},
 {'id':'sulfur','name':'Hubble · sulfur [S II] band','tag':'F673N family','url':'https://alasky.cds.unistra.fr/HST-hips/filter_SIII_hips','group':'Gas & wavelength lenses','description':'Hubble F673N, FQ672N and FQ674N exposures include the [S II] lines plus continuum. The CDS registry names this layer SIII; the constituent filters target the [S II] band. Sparse coverage; continuum subtraction is not applied here.'},
 {'id':'nitrogen','name':'Hubble · nitrogen [N II] band','tag':'F658N','url':'https://alasky.cds.unistra.fr/HST-hips/filter_NII_hips','group':'Gas & wavelength lenses','description':'Hubble F658N filter exposures around the [N II] / H-alpha region. Line blending and continuum depend on instrument and source redshift; this view alone does not isolate gas abundance.'},
 {'id':'h2','name':'Webb · molecular H₂ band','tag':'F212N','url':'https://alasky.cds.unistra.fr/JWST/CDS_P_JWST_F212N','group':'Gas & wavelength lenses','description':'JWST F212N includes the 2.12 μm molecular-hydrogen line plus continuum. CDS beta mosaic; sparse coverage. A continuum-subtracted line map is required to isolate H₂ emission.'},
 {'id':'dust','name':'Dust emission · 12 μm','tag':'WISE','url':'https://alasky.cds.unistra.fr/WSSA','group':'Gas & wavelength lenses','description':'WISE WSSA 12 μm diffuse dust map (Meisner & Finkbeiner). Traces dust-related infrared emission, not a single gas species.'},
]
def spitzer_glimpse360_fields():
    """Publisher navigation positions are Galactic; the app stores ICRS degrees.

    Source: https://www.spitzer.caltech.edu/zoomable/glimpse-aladin (19 onClick
    gotoPosition/setZoom entries, in its explicitly Galactic coordinate frame).
    Reuse checked DSS2 object identities without confusing broad camera framing
    with the catalog position used by the object card and saved research.
    """
    from astropy.coordinates import SkyCoord
    import astropy.units as units
    from destination_catalog import DESTINATIONS
    shared={d['id']:d for d in DESTINATIONS}
    rows=[
        ('galactic-center','Galactic Center',0.0,0.0,18.0,None),
        ('trifid','Trifid Nebula',7.0,-0.3,4.5,'trifid'),
        ('omega','Omega Nebula',15.0,-0.7,2.5,'omega'),
        ('eagle','Eagle Nebula',17.0,0.81,2.0,'pillars'),
        ('w44','W44',34.5,-0.4,2.4,None),
        ('w51','W51',49.2,-0.3,2.4,None),
        ('cygnus-x','Cygnus X',79.06,0.79,12.0,None),
        ('heart-soul','Heart & Soul Nebula',135.9,0.85,5.0,None),
        ('gum-22-25','GUM 22 & 25',268.5,-1.3,2.8,None),
        ('carina','Carina Nebula',287.6,-0.63,2.8,'carina-nebula'),
        ('cats-paw',"Cat's Paw Nebula",351.4,0.7,2.1,'cats-paw'),
        ('galactic-snake','Galactic Snake',11.13,-0.11,1.5,None),
        ('rcw79','RCW79',308.7,0.629,1.5,None),
        ('canis-major','Canis Major',223.7,-1.75,2.0,None),
        ('nebula','Nebula',345.0,1.7,2.12,None),
        ('maffei-2','Maffei 2',136.49796,-0.3246,0.8816666666666666,None),
        ('hizss46','HIZSS46',259.44577,0.12545,0.4131666666666666,None),
        ('eso-560-4','ESO 560-4',237.84,-0.06646,0.4131666666666666,None),
        ('young-stellar-cluster','Young Stellar Cluster',224.37911,-0.73523,0.9556666666666668,None),
    ]
    source='https://www.spitzer.caltech.edu/zoomable/glimpse-aladin#aladin'
    result=[]
    for slug,name,longitude,latitude,fov,shared_id in rows:
        known=shared.get(shared_id,{})
        position=SkyCoord(l=longitude*units.deg,b=latitude*units.deg,frame='galactic').icrs
        researchable=slug not in {'canis-major','nebula','young-stellar-cluster'}
        field={**known,'id':'spitzer-glimpse360-'+slug,'name':name,
               'ra':float(position.ra.deg),'dec':float(position.dec.deg),'fov':fov,
               'galactic_l':longitude,'galactic_b':latitude,'coordinate_source_url':source,
               'survey':'spitzer-glimpse360','type':known.get('type','Spitzer infrared field'),
               'category':known.get('category','Spitzer landmarks'),'researchable':researchable,
               'object_id':known.get('object_id','spitzer-glimpse360:'+slug),
               'research_name':known.get('research_name',name),'catalog':known.get('catalog','Spitzer GLIMPSE360'),
               'source_url':known.get('source_url',source),
               'description':f"Explore {name} with the framing published by Spitzer's GLIMPSE360 viewer. Colors represent infrared observations of this field."}
        if known:
            field.update(object_ra=known['ra'],object_dec=known['dec'])
        if not researchable:
            field['description']+=' The publisher provides this broad field label without a specific catalog identity; explore its labeled objects to research one.'
        result.append(field)
    return result


SURVEYS.extend([
 {'id':'spitzer-glimpse360','name':'Spitzer · GLIMPSE360 infrared panorama','tag':'SPITZER · INFRARED','url':'https://irsa.ipac.caltech.edu/data/hips/Spitzer/GLIMPSE360','group':'Telescope views','description':'The GLIMPSE360 infrared Milky Way panorama featured by Spitzer, streamed from the official Caltech/IPAC HiPS service. Explore its 19 original navigation destinations. Native-detail JPEG tiles load as you zoom; coverage follows a narrow Galactic-plane band, about 3% of the sky. The published composite includes WISE 12-micron data where Spitzer 8-micron coverage was unavailable in outer-Galaxy fields. This archival mosaic is not a live exposure.','source_url':'https://www.spitzer.caltech.edu/zoomable/glimpse-aladin#aladin','credit':'NASA / JPL-Caltech / GLIMPSE Team; HiPS: Caltech/IPAC; includes WISE data','auto_science':False,'rendered_views':False,
  'explore_fields':spitzer_glimpse360_fields(),
  'explore_links':[{'name':'Original Spitzer panorama ↗','url':'https://www.spitzer.caltech.edu/zoomable/glimpse-aladin#aladin','description':'The publisher’s interactive panorama, navigation and image explanation.'},{'name':'GLIMPSE360 source & downloads ↗','url':'https://www.spitzer.caltech.edu/explore/glimpse360','description':'Publisher information and optional original TIFF downloads. Map browsing streams separate cached sky tiles.'}]},
 {'id':'gaia-dr4','name':'Gaia · DR4 full-colour sky (2026)','tag':'DR4 · 2 DEC 2026','url':'http://127.0.0.1:8765/api/releases/gaia-dr4/hips','local_release':'gaia-dr4','group':'Telescope views','description':'Gaia DR4’s full-colour all-sky image, released 2 December 2026. Local lossless PNG sky tiles are projected from ESA’s largest 16,000 × 8,000 original using its Galactic coordinate metadata. The source image samples 81 arcseconds per pixel at the equator; extra zoom does not add detail. This locally derived display is not an official ESA HiPS or a live camera.','source_url':release_images.GAIA['source_url'],'credit':'ESA/Gaia/DPAC; local HiPS projection by Universe Explorer using CDS Aladin','auto_science':False,'rendered_views':False,
  'explore_fields':[{'name':'Galactic centre · Gaia DR4','ra':266.4051,'dec':-28.936175,'fov':100,'type':'GAIA DR4 · FULL-COLOUR SKY','description':'Explore the Milky Way in ESA’s released Gaia DR4 sky visualisation.'}],
  'explore_links':[{'name':'View original · 128 megapixels ↗','url':'/release-image.html?id=gaia-dr4','description':'Pan and zoom the unchanged 16,000 × 8,000 publisher PNG, including a 1:1 pixel view.'},{'name':'Download original PNG · 193 MB','url':'/api/releases/gaia-dr4/original?download=true','description':'The original 202,718,634-byte ESA PNG, preserved without rescaling.'}]},
 {'id':'cefca-virgo','name':'CEFCA · Virgo Cluster','tag':'JAST80 · T80Cam','url':'https://www.cefca.es/img/aladin/VirgoCluster','group':'CEFCA tours','description':'Virgo Cluster color mosaic observed with JAST80 / T80Cam at the Javalambre Observatory. Coverage is limited to this field. Imagery: CEFCA Foundation. The original CEFCA tour is in Spanish.','source_url':'https://www.cefca.es/divulgacion/tour_cumulo_virgo','credit':'CEFCA Foundation','rendered_views':False,'auto_science':False},
 {'id':'sdss-color','name':'SDSS · galaxy color','tag':'DR9 · OPTICAL','url':'https://alasky.cds.unistra.fr/SDSS/DR9/color','group':'SDSS optical lenses','description':'SDSS DR9 optical imaging, combined from g/r/i bands and projected by CDS. Covers part of the sky. For SkyServer DR20 color cutouts and MaNGA DR17 gas maps, open SDSS galaxies.'},
 *[{'id':'sdss-'+band,'name':'SDSS · '+band+' band','tag':'DR9 · '+band,'url':'https://alasky.cds.unistra.fr/SDSS/DR9/band-'+band,'group':'SDSS optical lenses','description':'SDSS DR9 '+band+' broadband optical imaging through CDS HiPS. Includes continuum and spectral features; this is not an isolated gas-emission map.'} for band in ('g','r','i')],
])
atlas.SURVEYS={s['id']:s for s in SURVEYS}
expeditions.SURVEYS.update(atlas.SURVEYS)
from destination_catalog import DESTINATIONS,SDSS_DESTINATIONS

def db():
    return discovery_notebook.connect()

with db() as c: c.commit()

@app.middleware('http')
async def local_boundary(request:Request, call_next):
    if request.method not in ('GET','HEAD','OPTIONS'):
        origin=request.headers.get('origin')
        if origin and origin not in ('http://127.0.0.1:8765','http://localhost:8765'):
            return JSONResponse({'detail':'Cross-origin writes are not allowed.'},status_code=403)
        if request.headers.get('sec-fetch-site')=='cross-site':
            return JSONResponse({'detail':'Cross-site writes are not allowed.'},status_code=403)
        if int(request.headers.get('content-length') or 0)>102*1024*1024:
            return JSONResponse({'detail':'Upload limit is 100 MB.'},status_code=413)
    response=await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['Referrer-Policy']='strict-origin-when-cross-origin'
    if request.url.path in ('/', '/index.html'):
        response.headers['Cache-Control']='no-cache'
    return response

@app.exception_handler(ValueError)
async def value_error(request,exc):
    return JSONResponse({'detail':str(exc)},status_code=400)

@app.exception_handler(httpx.HTTPError)
async def network_error(request,exc):
    return JSONResponse({'detail':'The archive could not return this resource. It may be unavailable or access restricted. Retry or open its source page.'},status_code=502)

@app.exception_handler(cloud_ai.CloudError)
async def cloud_error(request,exc):
    return JSONResponse({'detail':str(exc)},status_code=exc.status)

@app.get('/api/objects/featured')
def featured_objects():
    return {'rows':object_map.FEATURED}

@app.get('/api/objects')
async def mapped_objects(ra:float=Query(ge=0,lt=360),dec:float=Query(ge=-90,le=90),radius:float=Query(default=.1,ge=.005,le=1)):
    return await object_map.objects(ra,dec,radius)

@app.get('/api/cloud/status')
def cloud_status():
    return cloud_ai.status()

class CloudConnection(BaseModel):
    api_key:SecretStr
    remember:bool=False
    service:Literal['image','speech','stories']='image'

@app.post('/api/cloud/connect')
async def connect_cloud(body:CloudConnection):
    return await cloud_ai.connect(body.api_key.get_secret_value(),body.remember,body.service)

@app.post('/api/cloud/disconnect')
def disconnect_cloud():
    return cloud_ai.disconnect()

@app.get('/api/topaz/status')
def topaz_status():
    return topaz_ai.status()

@app.get('/api/topaz/models')
def topaz_models():
    return topaz_ai.model_catalog()

class TopazConnection(BaseModel):
    api_key:SecretStr
    remember:bool=False

@app.post('/api/topaz/connect')
async def connect_topaz(body:TopazConnection):
    return await topaz_ai.connect(body.api_key.get_secret_value(),body.remember)

@app.post('/api/topaz/disconnect')
def disconnect_topaz():
    return topaz_ai.disconnect()

class TopazEdit(BaseModel):
    scale:Literal[2,4]=2
    stretch:Literal['asinh','linear','log']='asinh'
    model:str=Field(default=topaz_ai.MODEL,max_length=80)
    parameters:dict[str,object]=Field(default_factory=dict,max_length=20)

@app.post('/api/images/{image_id}/enhance-topaz')
async def enhance_topaz(image_id:str,body:TopazEdit):
    if CLOUD_BUSY.locked():raise HTTPException(409,'A cloud enhancement is already running. Wait for it to finish before starting another.')
    async with CLOUD_BUSY:
        return await topaz_ai.enhance(image_id,body.scale,body.stretch,body.model,body.parameters)

class CloudEdit(BaseModel):
    quality:Literal['low','medium','high']='medium'
    instructions:str=Field(default='',max_length=2000)
    stretch:Literal['asinh','linear','log']='asinh'

@app.post('/api/images/{image_id}/enhance-cloud')
async def enhance_cloud(image_id:str,body:CloudEdit):
    if CLOUD_BUSY.locked():raise HTTPException(409,'A cloud edit is already running. Wait for it to finish before starting another.')
    async with CLOUD_BUSY:
        return await cloud_ai.enhance(image_id,body.quality,body.instructions,body.stretch)

@app.get('/api/images/{image_id}/cloud-ai/{variant}')
def cloud_image(image_id:str,variant:str,download:bool=False):
    m=science.metadata(image_id)
    if not re.fullmatch('[0-9a-f]{32}',variant) or not any(v['variant']==variant for v in m.get('cloud_history',[])):
        raise HTTPException(404,'Enhanced image not found.')
    return FileResponse(science.IMAGES/(image_id+'-cloud-'+variant+'.png'),media_type='image/png',filename=(m['name']+'-CLOUD-AI-VISUALIZATION.png') if download else None)

@app.get('/api/images/{image_id}/handoff')
def chatgpt_handoff(image_id:str,stretch:Literal['asinh','linear','log']='asinh'):
    import zipfile
    m,content,size=cloud_ai.prepare(image_id,stretch)
    manifest={'image_id':image_id,'name':m['name'],'input_size':size,'original_sha256':m['sha256'],'scientific_evidence':False,'instructions':cloud_ai.BASE_PROMPT}
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('astronomy-preview.png',content)
        z.writestr('prompt.txt',cloud_ai.BASE_PROMPT)
        z.writestr('provenance.json',json.dumps(manifest,indent=2))
    return Response(out.getvalue(),media_type='application/zip',headers={'Content-Disposition':f'attachment; filename="chatgpt-enhancement-{image_id[:8]}.zip"'})

@app.post('/api/images/{image_id}/import-enhancement')
async def import_enhancement(image_id:str,file:UploadFile=File(...)):
    content=await upload_bytes(file)
    m=science.metadata(image_id)
    async with HEAVY:
        return await run_in_threadpool(cloud_ai.save_result,image_id,content,provider='Imported AI result',model='User supplied; not verified',prompt='Externally enhanced image imported by user; exact external prompt and input are not verified.',input_size=[m['preview_width'],m['preview_height']],input_sha256=None)

@app.get('/api/health')
def health():
    return {'status':'ok','app':'Universe Explorer','version':'0.1.0','local_ai':(ROOT/'models'/'FSRCNN_x2.pb').exists()}

@app.get('/api/config')
def config():
    return {'surveys':[s for s in SURVEYS if not s.get('local_release') or release_images.map_ready(s['local_release'])],'destinations':DESTINATIONS,'sdss_destinations':SDSS_DESTINATIONS,'requested_observation':remote.REQUESTED_OBS,'sources':[
      {'name':'NASA Space Telescope Live','url':'https://spacetelescopelive.org'},
      {'name':'MAST public archive','url':'https://mast.stsci.edu/portal/Mashup/Clients/Mast/Portal.html'},
      {'name':'CDS Aladin / HiPS','url':'https://aladin.cds.unistra.fr/AladinLite/'},
      {'name':'SDSS SkyServer DR20','url':'https://skyserver.sdss.org/dr20/VisualTools/navi'},
      {'name':'SDSS-IV MaNGA DR17','url':'https://www.sdss4.org/surveys/manga/'},
      {'name':'NASA Exoplanet Archive','url':'https://exoplanetarchive.ipac.caltech.edu'},
    ]}

@app.get('/api/live')
async def live():
    async def one(telescope):
        try: return await remote.live_observation(telescope)
        except ValueError as e: return {'telescope':telescope,'error':str(e),'source_url':remote.LIVE+'/'+telescope}
    rows=await asyncio.gather(one('webb'),one('hubble'))
    return {'rows':rows,'checked_at':remote.now(),'refresh_seconds':60}

@app.get('/api/live-at/{telescope}')
async def observation_at(telescope:Literal['webb','hubble'],at:str=Query(min_length=10,max_length=50)):
    return await remote.live_at_time(telescope,at)

@app.get('/api/live/{telescope}/{obs_id}')
async def observation(telescope:Literal['webb','hubble'],obs_id:str):
    if not re.fullmatch(r'[A-Z0-9]{26}',obs_id): raise ValueError('Invalid observation identifier.')
    return await remote.live_observation(telescope,obs_id)

@app.get('/api/resolve')
async def resolve(name:str=Query(min_length=1,max_length=150)):
    return await remote.resolve(name)

@app.get('/api/archive')
async def archive(ra:float=Query(ge=0,lt=360),dec:float=Query(ge=-90,le=90),radius:float=Query(default=0.1,ge=0.001,le=1),telescope:Literal['both','webb','hubble']='both',page:int=Query(default=1,ge=1,le=10000),band:Literal['all','ha','oiii','sii','h2','nir','mir']='all'):
    return await remote.archive_search(ra,dec,radius,telescope,page,band)

@app.get('/api/products/{obsid}')
async def products(obsid:str):
    if not obsid.isdigit() or len(obsid)>20: raise ValueError('Invalid MAST product group.')
    return await remote.products(obsid)

@app.get('/api/exoplanets')
async def exoplanets(ra:float=Query(ge=0,lt=360),dec:float=Query(ge=-90,le=90),radius:float=Query(default=5,ge=0.01,le=20)):
    return await remote.exoplanets(ra,dec,radius)

@app.get('/api/catalog-match')
async def catalog_match(ra:float=Query(ge=0,lt=360),dec:float=Query(ge=-90,le=90)):
    return await remote.catalog_match(ra,dec)

@app.get('/api/archive-preview')
async def archive_preview(uri:str=Query(max_length=1500)):
    if uri.startswith('mast:'):
        data=await remote.download_mast(uri,max_bytes=15*1024*1024)
    else:
        u=urlparse(uri)
        if u.scheme!='https' or u.hostname not in ['mast.stsci.edu','archive.stsci.edu','hla.stsci.edu']:
            raise ValueError('Preview must come from the MAST archive.')
        async with httpx.AsyncClient(timeout=40,follow_redirects=True) as c:
            async with c.stream('GET',uri) as r:
                r.raise_for_status(); buf=bytearray()
                async for chunk in r.aiter_bytes():
                    buf.extend(chunk)
                    if len(buf)>15*1024*1024: raise ValueError('Preview exceeds 15 MB.')
                data=bytes(buf)
    from PIL import Image, JpegImagePlugin, UnidentifiedImageError
    try:
        # Apply explicit limits to JPEG headers before using decoder reduction.
        # Other formats retain Pillow's normal decompression safeguards.
        jpeg=data.startswith(b'\xff\xd8\xff')
        with (JpegImagePlugin.JpegImageFile(io.BytesIO(data)) if jpeg else Image.open(io.BytesIO(data))) as im:
            # JPEG decoder reduction handles large MAST mosaics without first
            # allocating the complete pixel array. Original products are untouched.
            if jpeg:
                if im.width*im.height>160_000_000:raise HTTPException(413,'This archive preview is too large. Open its science products instead.')
                im.draft('RGB',(1200,1200))
            if im.width*im.height>25_000_000:
                raise HTTPException(413,'This archive preview is too large. Open its science products instead.')
            im.thumbnail((1200,1200)); out=io.BytesIO(); im.convert('RGB').save(out,format='JPEG')
    except Image.DecompressionBombError:
        raise HTTPException(413,'This archive preview is too large. Open its science products instead.')
    except (UnidentifiedImageError,OSError):
        raise HTTPException(422,'This archive preview could not be decoded. Open its science products instead.')
    return Response(out.getvalue(),media_type='image/jpeg',headers={'Cache-Control':'private, max-age=3600'})

async def upload_bytes(file):
    data=await file.read(100*1024*1024+1)
    if len(data)>100*1024*1024: raise ValueError('Upload limit is 100 MB.')
    return data

@app.post('/api/images/upload')
async def upload(file:UploadFile=File(...),context:str=Form(default='')):
    content=await upload_bytes(file)
    info={}
    if context:
        info=json.loads(context)
        if not isinstance(info,dict): raise ValueError('Invalid image context.')
    source='Sky view capture' if info else 'Local upload'
    if info.get('kind')=='telescope-live-capture':source='Telescope Live capture'
    if info.get('kind')=='explore-sky-capture':source='Explore sky capture'
    if info.get('kind')=='image-lab-color-adjustment' or info.get('schema')=='universe-explorer-image-lab-colors-v1':source='Image Lab color adjustment'
    async with HEAVY:
        return await run_in_threadpool(science.import_image,content,file.filename or 'image',source,info)

class ImportProduct(BaseModel):
    uri:str=Field(max_length=1000)
    filename:str=Field(max_length=250)
    observation:dict=Field(default_factory=dict)

@app.post('/api/images/import')
async def import_product(body:ImportProduct):
    async with HEAVY:
        content=await remote.download_mast(body.uri)
        return await run_in_threadpool(science.import_image,content,body.filename,body.uri,body.observation)

@app.get('/api/images/{image_id}')
def image_meta(image_id:str): return science.metadata(image_id)

@app.get('/api/images')
def image_library(page:int=Query(default=1,ge=1),page_size:int=Query(default=24,ge=1,le=100),q:str=Query(default='',max_length=200),favorite:bool=False,tag:str=Query(default='',max_length=60),sort:Literal['newest','name']='newest'):
    import processing_inputs
    return processing_inputs.library(page,page_size,q,favorite,tag,sort)

@app.get('/api/images/{image_id}/preview')
def preview(image_id:str,stretch:Literal['asinh','linear','log']='asinh'):
    return FileResponse(science.render(image_id,stretch),media_type='image/png')

@app.get('/api/images/{image_id}/original')
def original(image_id:str):
    m=science.metadata(image_id)
    return FileResponse(science.IMAGES/m.get('original_file',image_id+m['extension']),filename=m['name'])

@app.get('/api/images/{image_id}/ai')
def ai_image(image_id:str,download:bool=False):
    m=science.metadata(image_id)
    if not m.get('ai'): raise HTTPException(404,'No enhanced image exists yet.')
    return FileResponse(science.IMAGES/(image_id+'-ai.png'),media_type='image/png',filename=(m['name']+'-AI-VISUALIZATION.png') if download else None)

@app.post('/api/images/{image_id}/enhance')
async def enhance(image_id:str):
    async with HEAVY: return await run_in_threadpool(science.enhance,image_id)

@app.post('/api/images/{image_id}/detect')
async def detect(image_id:str,sigma:float=Query(default=6,ge=3,le=20)):
    async with HEAVY: return await run_in_threadpool(science.detect_sources,image_id,sigma)

@app.post('/api/transits')
async def transits(file:UploadFile=File(...),min_period:float=Form(default=0.5,ge=0.1,le=100),max_period:float=Form(default=15,ge=0.2,le=365)):
    if max_period<=min_period: raise ValueError('Maximum period must exceed minimum period.')
    content=await upload_bytes(file)
    async with HEAVY:
        return await run_in_threadpool(science.transit_search,content,file.filename or 'lightcurve.csv',min_period,max_period)

class Note(BaseModel):
    title:str=Field(min_length=1,max_length=200)
    body:str=Field(default='',max_length=20000)
    ra:float|None=Field(default=None,ge=0,lt=360)
    dec:float|None=Field(default=None,ge=-90,le=90)
    survey:str=Field(default='',max_length=150)
    kind:Literal['field','source candidate','transit candidate']='field'
    provenance:dict=Field(default_factory=dict)
    research_on_save:bool=True

@app.get('/api/notes')
def notes():
    return {'rows':discovery_notebook.all_notes()}

@app.post('/api/notes')
def add_note(note:Note):
    n={**note.model_dump(exclude={'research_on_save'}),'id':uuid.uuid4().hex,'created_at':remote.now()}
    with db() as c:
        c.execute('INSERT INTO notes(id,created_at,title,body,ra,dec,survey,kind,provenance) VALUES (?,?,?,?,?,?,?,?,?)',(n['id'],n['created_at'],n['title'],n['body'],n['ra'],n['dec'],n['survey'],n['kind'],json.dumps(n['provenance'])))
        c.commit()
    if note.research_on_save and n['ra'] is not None and n['dec'] is not None:
        try:return discovery_notebook.start_research(n['id'])
        except HTTPException as error:
            if error.status_code!=429:raise
    return discovery_notebook.read(n['id'])

@app.delete('/api/notes/{note_id}')
def delete_note(note_id:str):
    with db() as c:
        cursor=c.execute('DELETE FROM notes WHERE id=?',(note_id,)); c.commit()
    if not cursor.rowcount: raise HTTPException(404,'Note not found.')
    return {'deleted':True}

@app.get('/api/recent/status')
def recent_status(): return recent_archive.status()

@app.get('/api/photometry')
async def sed_photometry(target:str=Query(...,min_length=1,max_length=200),radius:float=Query(5,ge=.1,le=30),refresh:bool=False):
    return await photometry.query(target,radius,refresh)

@app.get('/api/photometry/files/{key}.vot')
def sed_file(key:str): return FileResponse(photometry.votable(key),media_type='application/x-votable+xml',filename='vizier-photometry.vot')

@app.get('/api/aladin/status')
def desktop_status(): return aladin_desktop.status()

@app.post('/api/aladin/open')
def desktop_open(): return aladin_desktop.launch()

class AladinPoint(BaseModel):
    ra:float=Field(ge=0,lt=360)
    dec:float=Field(ge=-90,le=90)

@app.post('/api/aladin/point')
def desktop_point(point:AladinPoint): return aladin_desktop.point(point.ra,point.dec)

@app.post('/api/aladin/photometry/{key}')
def desktop_photometry(key:str): return aladin_desktop.send_file(photometry.votable(key),'table.load.votable','VizieR photometry')

@app.post('/api/aladin/image/{image_id}')
def desktop_image(image_id:str):
    m=science.metadata(image_id)
    path=science.IMAGES/m.get('original_file',image_id+m['extension'])
    return aladin_desktop.send_file(path,'image.load.fits' if m['scientific'] else 'image','Universe Explorer original: '+m['name'])

@app.get('/api/gallery/status')
def gallery_status(): return webb_gallery.status()

@app.post('/api/gallery/update')
async def gallery_update(): return webb_gallery.start_sync()

@app.get('/api/gallery/photos')
def gallery_list(source:str=Query('all',max_length=30),page:int=Query(1,ge=1),search:str=Query('',max_length=150),mapped:bool=False):
    return webb_gallery.listing(source,page,search,mapped)

@app.get('/api/gallery/map')
def gallery_map(): return webb_gallery.map_points()

@app.get('/api/gallery/photos/{photo_id}')
def gallery_photo(photo_id:str): return webb_gallery.photo(photo_id)

@app.post('/api/gallery/photos/{photo_id}/import')
async def gallery_import(photo_id:str):
    async with HEAVY:
        content,p=await webb_gallery.image_bytes(photo_id)
        return await run_in_threadpool(science.import_image,content,'NASA Webb '+p['id']+'.jpg',p['source_url'],{'title':p['title'],'ra':p['ra'],'dec':p['dec'],'location':p['location'],'image_url':p['image_url'],'license':p['license'],'description':p['description'],'kind':p['kind']})

@app.post('/api/recent/update')
async def recent_update(): return recent_archive.start_sync()

@app.get('/api/recent/map')
def recent_map(ra:float=Query(0,ge=0,lt=360),dec:float=Query(0,ge=-90,le=90),radius:float=Query(180,gt=0,le=180),fov:float=Query(360,gt=0,le=360),mission:Literal['both','webb','hubble']='both'):
    return recent_archive.map_points(ra,dec,radius,fov,mission)

@app.get('/api/recent/observations')
def recent_list(ra:float|None=Query(None,ge=0,lt=360),dec:float|None=Query(None,ge=-90,le=90),radius:float=Query(180,gt=0,le=180),mission:Literal['both','webb','hubble']='both',page:int=Query(1,ge=1),search:str=Query('',max_length=150)):
    return recent_archive.listing(ra,dec,radius,mission,page,search)

@app.get('/api/recent/observations/{obsid}')
def recent_observation(obsid:str): return recent_archive.observation(obsid)

@app.get('/favicon.ico',include_in_schema=False)
def favicon(): return Response(status_code=204)

@app.get('/vr',include_in_schema=False)
def vr_observatory():return RedirectResponse('/?vr=desktop',status_code=307,headers={'Cache-Control':'no-cache'})

app.mount('/',StaticFiles(directory=ROOT/'static',html=True),name='ui')
