"""Read-only saved content for the localhost WebXR companion.

This module never imports app, hydrates an archive through a write-capable
connection, repairs a cache, or starts a research/narration/model job.
"""
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Query

import atlas
import destination_catalog
import discovery_notebook
import expeditions
import image_3d
import object_research
import science
import tour_packages
import tour_stories
import elevenlabs_narration as voice


router = APIRouter(prefix='/api/vr', tags=['Read-only VR companion'])
HEX_ID = r'^[a-f0-9]{32}$'


@contextmanager
def readonly_database(path):
    """Read existing SQLite data without running schema creation or migrations."""
    path = Path(path)
    if not path.is_file():
        yield None
        return
    connection = sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute('PRAGMA query_only=ON')
        yield connection
    finally:
        connection.close()


def public_url(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = urlparse(value)
        if parsed.scheme in ('https', 'http') and parsed.hostname and not parsed.username and not parsed.password:
            return value
    except ValueError:
        pass
    return None


def sources_for(story):
    return [{'title': str(s.get('title') or 'Source')[:300], 'url': s['url']}
            for s in story.get('sources', [])[:25] if isinstance(s, dict) and public_url(s.get('url'))]


def destination_summary(destination):
    keys = ('id', 'name', 'ra', 'dec', 'fov', 'survey', 'type', 'category', 'description', 'research_name', 'object_id')
    return {**{key: destination[key] for key in keys if key in destination}, 'title': destination['name']}


@router.get('/config')
def config():
    surveys = []
    # app populates this registry after importing its routers. Do not import app
    # here: doing so would instantiate another application under some launchers.
    for survey in atlas.SURVEYS.values():
        keys = ('id', 'name', 'tag', 'group', 'description', 'credit', 'source_url', 'rendered_views', 'explore_fields')
        item = {key: survey[key] for key in keys if key in survey}
        item.update(url='/api/atlas/surveys/' + survey['id'], base_url='/api/atlas/surveys/' + survey['id'])
        surveys.append(item)
    return {
        'version': 1, 'read_only': True, 'surveys': surveys,
        'destinations': [destination_summary(d) for d in destination_catalog.DESTINATIONS],
        'sdss_destinations': [destination_summary(d) for d in destination_catalog.SDSS_DESTINATIONS],
        'setup': {
            'entry_url': '/vr', 'pc_localhost': True, 'requires_secure_context': True,
            'immersive_mode': 'immersive-vr', 'generation_enabled': False,
            'connection': 'Open this companion on the same PC at localhost with a compatible headset runtime and browser. LAN headset access is not configured.',
            'narration': 'Only existing saved stories and recordings are available. Prepare new content in the desktop app.',
            'sky_geometry': 'Sky imagery is placed at its angular coordinates; it does not represent measured three-dimensional depth.',
        },
    }


def route_documents(ident=None, limit=100):
    if ident is not None and not re.fullmatch(HEX_ID, ident):
        raise HTTPException(404, 'Saved tour not found.')
    try:
        with readonly_database(expeditions.PATH) as connection:
            if connection is None:
                return []
            rows = (connection.execute('SELECT * FROM routes WHERE id=?', (ident,)).fetchall() if ident else
                    connection.execute('SELECT * FROM routes ORDER BY updated_at DESC LIMIT ?', (limit,)).fetchall())
        result = []
        for row in rows:
            try:
                payload = expeditions.Route.model_validate(json.loads(row['payload'])).model_dump()
                if payload['kind'] == 'waypoints':
                    result.append({**payload, **{key: row[key] for key in ('id', 'revision', 'created_at', 'updated_at')}})
            except (ValueError, TypeError, KeyError):
                if ident:
                    raise HTTPException(409, 'This saved tour needs review in the desktop app.') from None
        return result
    except sqlite3.DatabaseError:
        raise HTTPException(409, 'The saved tour library is not available for reading.') from None


@router.get('/routes')
def routes(limit: int = Query(100, ge=1, le=500)):
    return {'rows': [{**{key: r[key] for key in ('id', 'title', 'description', 'revision', 'created_at', 'updated_at')},
                      'kind': 'waypoints', 'stop_count': len(r['stops']),
                      'duration': sum(s['travel'] + s['hold'] for s in r['stops'])}
                     for r in route_documents(limit=limit)]}


def cached_audio(text, voice_id):
    """Validate an existing MP3 without cached_clip's repair/delete side effects."""
    spec = voice.identity(voice.ClipRequest(text=text), voice_id)
    key = voice.cache_key(spec)
    audio, metadata, attempt = voice.paths(key)
    if not audio.is_file():
        return None
    try:
        if not 0 < audio.stat().st_size <= voice.MAX_AUDIO_BYTES:
            raise ValueError()
        data = audio.read_bytes()
        source = metadata if metadata.is_file() else attempt
        if source.stat().st_size > 128 * 1024:
            raise ValueError()
        saved = json.loads(source.read_text(encoding='utf-8'))
        if saved.get('identity') != spec or not voice.mp3_signature(data):
            raise ValueError()
        if metadata.is_file() and (saved.get('sha256') != hashlib.sha256(data).hexdigest() or saved.get('bytes') != len(data)):
            raise ValueError()
        return voice.result(spec, key, True)['url']
    except (ValueError, TypeError, OSError, AttributeError):
        raise HTTPException(409, 'This saved recording needs review in the desktop app; VR will not repair or regenerate it.') from None


def notebook_biography(guide):
    """Reuse a named object's saved biography without opening a migrating DB."""
    with readonly_database(discovery_notebook.PATH) as connection:
        if connection is None:
            return None
        row = connection.execute('SELECT research FROM notes WHERE id=?', (guide['note_id'],)).fetchone()
    if not row:
        return None
    research = json.loads(row['research'])
    obj = discovery_notebook.selected_object(research, research.get('selected_id'))
    return object_research.find_saved(discovery_notebook.target_for(obj)) if obj else None


def source_media(source):
    """Resolve indexed metadata using only read-only connections."""
    if not source:
        return {}
    kind, ident = source['kind'], source['id']
    if kind in ('featured', 'cefca'):
        return expeditions.resolve_source(source) or {}
    if kind == 'mast':
        with readonly_database(expeditions.archive.PATH) as connection:
            if connection is None:
                return {}
            generation = expeditions.archive.active(connection)
            row = connection.execute('SELECT payload FROM observations WHERE generation=? AND obsid=?', (generation, ident)).fetchone()
        return expeditions.coverage.observation_media(json.loads(row['payload'])) if row else {}
    if kind == 'gallery':
        with readonly_database(expeditions.gallery.PATH) as connection:
            if connection is None:
                return {}
            row = connection.execute('SELECT payload FROM photos WHERE id=?', (ident,)).fetchone()
        return expeditions.coverage.gallery_media(json.loads(row['payload'])) if row else {}
    return {}


def field_story(stop):
    """Match the normal field-story cache identity without source hydration writes."""
    guide = stop.get('guide')
    if guide:
        media = {**guide, 'title': stop['title'], 'ra': stop['ra'], 'dec': stop['dec'],
                 'source_url': next((s['url'] for s in guide.get('sources', [])), None)}
    else:
        media = source_media(stop.get('source'))
    moved = (isinstance(media.get('ra'), (int, float)) and isinstance(media.get('dec'), (int, float)) and
             expeditions.object_map.separation(stop['ra'], stop['dec'], media['ra'], media['dec']) > max(.01, stop['fov'] / 2))
    context = {'version': tour_stories.VERSION, 'ra': round(stop['ra'], 5), 'dec': round(stop['dec'], 5),
               'fov': round(stop['fov'], 4), 'survey': stop['survey'],
               'target_hint': tour_stories.normalize_name(media.get('title') or stop['title']) if not moved else '',
               'source_moved': bool(moved), 'caption': str(media.get('description') or '')[:4000] if not moved else '',
               'publisher_url': media.get('source_url') if not moved else None}
    return tour_stories.read_cache(tour_stories.cache_key(context), context)


def resolved_story(stop):
    guide = stop.get('guide') or {}
    frozen = tour_packages.guide_ready(guide) and (not guide.get('story_survey') or guide['story_survey'] == stop['survey'])
    if frozen:
        # The early frozen-guide branch is pure and preserves the exact script.
        return tour_packages.cached_story(stop), guide.get('voice_id') or voice.settings()['voice_id']
    if guide.get('note_id'):
        saved = notebook_biography(guide)
        if saved and saved.get('research'):
            return saved['research'], saved['voice_id']
    source = stop.get('source') or {}
    source_moved = False
    if not guide and source.get('kind') == 'featured':
        media = source_media(source)
        source_moved = (isinstance(media.get('ra'), (int, float)) and isinstance(media.get('dec'), (int, float)) and
                        expeditions.object_map.separation(stop['ra'], stop['dec'], media['ra'], media['dec']) > max(.01, stop['fov'] / 2))
    if not guide and source.get('kind') in (None, 'featured') and not source_moved:
        # These source kinds do not open a database or retrieve archive content.
        story = tour_packages.cached_story(stop)
    else:
        story = field_story(stop)
    if not story:
        return None, None
    frozen_guide = tour_packages.freeze_story(stop, story, persist=False)
    return story, frozen_guide['voice_id']


def standard_stop(stop, ident, kind='route-stop', research=None, voice_id=None):
    result = {key: stop[key] for key in ('title', 'ra', 'dec', 'fov', 'survey')}
    result.update({key: stop[key] for key in ('travel', 'hold') if key in stop})
    result.update(id=ident, kind=kind, story=None, story_survey=None, sources=[], audio_url=None, voice_id=None,
                  story_status='needs-review' if stop.get('guide') else 'missing', audio_status='missing', preview_url=None, error=None)
    try:
        story, selected_voice = (research, voice_id) if research else resolved_story(stop)
        if story:
            context = story.get('context') or {}
            story_survey = None if context.get('scope') == 'object' else context.get('survey') or (stop.get('guide') or {}).get('story_survey')
            result.update(story=story['narration'], story_survey=story_survey, sources=sources_for(story), voice_id=selected_voice, story_status='saved')
            try:
                result['audio_url'] = cached_audio(story['narration'], selected_voice)
                result['audio_status'] = 'saved' if result['audio_url'] else 'missing'
            except HTTPException as error:
                result.update(audio_status='unavailable', error=error.detail)
    except (HTTPException, ValueError, KeyError, TypeError, OSError, sqlite3.DatabaseError):
        result.update(story_status='unavailable', error='Saved research is unavailable for this stop. Review it in the desktop app; VR makes no new requests.')
    guide = stop.get('guide') or {}
    if guide.get('image_id') and re.fullmatch(HEX_ID, guide['image_id']):
        try:
            image = science.metadata(guide['image_id'])
            if image.get('sha256') == guide.get('image_sha256') and (science.IMAGES / (guide['image_id'] + '.png')).is_file():
                result['preview_url'] = '/api/images/' + guide['image_id'] + '/preview'
        except (OSError, ValueError, KeyError):
            pass
    return result


@router.get('/routes/{ident}')
def route(ident: str):
    rows = route_documents(ident)
    if not rows:
        raise HTTPException(404, 'Saved waypoint tour not found.')
    saved = rows[0]
    return {**{key: saved[key] for key in ('id', 'title', 'description', 'revision', 'kind')},
            'stops': [standard_stop(stop, saved['id'] + ':' + str(i)) for i, stop in enumerate(saved['stops'])]}


@router.get('/object')
def destination_object(destination: str = Query(..., min_length=1, max_length=100)):
    item = next((d for d in destination_catalog.DESTINATIONS if d['id'] == destination), None)
    if not item:
        raise HTTPException(404, 'Destination not found.')
    stop = expeditions.Stop(title=item['name'], ra=item['ra'], dec=item['dec'], fov=item['fov'], survey=item['survey']).model_dump()
    target = object_research.Target(id=item['object_id'], name=item['research_name'], catalog=item['catalog'],
                                    ra=item['ra'], dec=item['dec'], type=item.get('type', ''), source_url=item.get('source_url', ''))
    try:
        saved = object_research.find_saved(target)
        if saved and saved.get('research'):
            return standard_stop(stop, destination, 'destination', saved['research'], saved['voice_id'])
        return standard_stop(stop, destination, 'destination')
    except HTTPException:
        return {**{key: stop[key] for key in ('title', 'ra', 'dec', 'fov', 'survey')}, 'id': destination, 'kind': 'destination',
                'story': None, 'story_survey': None, 'sources': [], 'audio_url': None, 'voice_id': None, 'preview_url': None,
                'story_status': 'unavailable', 'audio_status': 'missing', 'error': 'Saved research needs review in the desktop app.'}


@router.get('/stops')
def stops(route_id: str | None = Query(None, alias='route', pattern=HEX_ID),
          destination: str | None = Query(None, min_length=1, max_length=100)):
    if bool(route_id) == bool(destination):
        raise HTTPException(422, 'Choose either one saved route or one destination.')
    if route_id:
        saved = route(route_id)
        return {'route_id': route_id, 'title': saved['title'], 'rows': saved['stops']}
    return {'rows': [destination_object(destination)]}


@router.get('/models')
def models(limit: int = Query(100, ge=1, le=200)):
    root = (image_3d.STORE / 'assets').resolve()
    rows = []
    for manifest in root.glob('*/manifest.json'):
        try:
            directory = manifest.parent
            if not re.fullmatch(HEX_ID, directory.name) or directory.resolve().parent != root:
                continue
            model = directory / 'model.glb'
            if manifest.resolve().parent != directory.resolve() or model.resolve().parent != directory.resolve():
                continue
            if not model.is_file() or manifest.stat().st_size > 1024 * 1024:
                continue
            item = json.loads(manifest.read_text(encoding='utf-8'))
            if item.get('id') != directory.name or not re.fullmatch(HEX_ID, item.get('image_id', '')):
                continue
            image_3d.validate_glb(model)
            rows.append({'id': directory.name, 'image_id': item['image_id'], 'title': str(item.get('title') or 'Saved 3D interpretation')[:200],
                         'mode': 'trellis' if item.get('mode') == 'trellis' else 'astronomy', 'created_at': str(item.get('created_at') or '')[:80],
                         'model_url': '/api/image-3d/assets/' + directory.name + '/model.glb', 'scientific_evidence': False,
                         'interpretation': 'Inferred geometry for visual exploration, not measured astronomical depth.'})
        except (ValueError, OSError, TypeError, KeyError):
            continue
    return {'rows': sorted(rows, key=lambda r: r['created_at'], reverse=True)[:limit]}
