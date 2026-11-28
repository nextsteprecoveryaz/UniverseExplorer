"""VR reads reuse saved content without network, generation, repair, or migrations."""
from copy import deepcopy
import hashlib
import json
import sqlite3
import struct

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

import vr
from test_elevenlabs_narration import MP3
from test_tour_stories import STORY, TEXTS, URL


@pytest.fixture
def environment(tmp_path, monkeypatch):
    monkeypatch.setattr(vr.expeditions, 'PATH', tmp_path / 'routes.sqlite3')
    monkeypatch.setattr(vr.discovery_notebook, 'PATH', tmp_path / 'notes.sqlite3')
    monkeypatch.setattr(vr.expeditions.archive, 'PATH', tmp_path / 'archive.sqlite3')
    monkeypatch.setattr(vr.expeditions.gallery, 'PATH', tmp_path / 'gallery.sqlite3')
    monkeypatch.setattr(vr.object_research, 'ROOT', tmp_path / 'objects')
    monkeypatch.setattr(vr.tour_stories, 'ROOT', tmp_path / 'stories')
    monkeypatch.setattr(vr.voice, 'ROOT', tmp_path / 'audio')
    monkeypatch.setattr(vr.voice, 'settings', lambda: {'voice_id': vr.voice.DEFAULT_VOICE, 'api_key': 'never-return-this'})
    monkeypatch.setattr(vr.image_3d, 'STORE', tmp_path / 'models')
    monkeypatch.setattr(vr.science, 'IMAGES', tmp_path / 'images')
    monkeypatch.setattr(vr.atlas, 'SURVEYS', {'optical': {'id': 'optical', 'name': 'DSS2', 'url': 'https://example.org/hips', 'description': 'Visible survey'}})
    app = FastAPI()
    app.include_router(vr.router)
    return TestClient(app), tmp_path, monkeypatch


def forbid_writes_and_paid_calls(monkeypatch):
    def forbidden(*args, **kwargs):
        pytest.fail('A VR read attempted a migration, write, credential read, or generation')
    for module, names in [
        (vr.voice, ('atomic_json', 'get_key', 'make_client', 'cached_clip', 'clip_for_voice')),
        (vr.object_research, ('write', 'research', 'recover_saved')),
        (vr.tour_stories, ('make_client', 'research_context', 'generate')),
        (vr.expeditions, ('connect',)), (vr.discovery_notebook, ('connect',)),
        (vr.expeditions.archive, ('connect',)), (vr.expeditions.gallery, ('connect',)),
        (vr.image_3d, ('create_job',)),
    ]:
        for name in names:
            monkeypatch.setattr(module, name, forbidden)


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding='utf-8')


def saved_audio(text, voice_id=None, incomplete_metadata=False):
    spec = vr.voice.identity(vr.voice.ClipRequest(text=text), voice_id or vr.voice.DEFAULT_VOICE)
    key = vr.voice.cache_key(spec)
    audio, metadata, attempt = vr.voice.paths(key)
    audio.parent.mkdir(parents=True, exist_ok=True)
    audio.write_bytes(MP3)
    write_json(attempt if incomplete_metadata else metadata,
               {'identity': spec, 'sha256': hashlib.sha256(MP3).hexdigest(), 'bytes': len(MP3)})
    return key


def saved_biography():
    destination = next(d for d in vr.destination_catalog.DESTINATIONS if d['id'] == 'andromeda')
    target = vr.object_research.Target(id='andromeda', catalog='Featured guide', name='Andromeda Galaxy', ra=destination['ra'], dec=destination['dec'])
    research = {'story': deepcopy(STORY), 'narration': '\n\n'.join(TEXTS), 'sources': [{'title': 'NASA', 'url': URL}],
                'created_at': '2026-11-28', 'context': {'scope': 'object'}}
    record = {'id': vr.object_research.object_id(target), 'target': target.model_dump(), 'revision': 1, 'research': research,
              'voice_id': 'SavedVoice012345', 'context': research['context'], 'created_at': '2026-11-28'}
    write_json(vr.object_research.path_for(record['id']), record)
    return record


def make_route(guide=None, source=None, title='Saved field'):
    return vr.expeditions.create(vr.expeditions.Route(title='A saved tour', stops=[
        vr.expeditions.Stop(title=title, ra=10, dec=20, fov=1.2, survey='optical', guide=guide, source=source)]))


def test_config_and_empty_reads_do_not_create_data_or_expose_credentials(environment):
    client, root, monkeypatch = environment
    forbid_writes_and_paid_calls(monkeypatch)
    config = client.get('/api/vr/config').json()
    assert config['read_only'] and config['setup']['entry_url'] == '/vr'
    assert config['surveys'][0]['url'] == '/api/atlas/surveys/optical'
    assert len(config['destinations']) >= 100 and config['sdss_destinations']
    assert client.get('/api/vr/routes').json() == {'rows': []}
    assert client.get('/api/vr/models').json() == {'rows': []}
    missing = client.get('/api/vr/object?destination=andromeda')
    assert missing.status_code == 200 and missing.json()['story_status'] == 'missing'
    assert 'never-return-this' not in json.dumps(config) + missing.text
    assert list(root.iterdir()) == []


def test_destination_reuses_canonical_biography_and_original_voice(environment):
    client, root, monkeypatch = environment
    saved = saved_biography()
    key = saved_audio(saved['research']['narration'], saved['voice_id'])
    before = {p: p.read_bytes() for p in root.rglob('*') if p.is_file()}
    forbid_writes_and_paid_calls(monkeypatch)
    response = client.get('/api/vr/object?destination=andromeda')
    assert response.status_code == 200, response.text
    row = response.json()
    assert row['story'] == saved['research']['narration'] and row['voice_id'] == saved['voice_id']
    assert row['story_survey'] is None
    assert row['audio_url'].endswith(key + '.mp3') and row['sources'] == saved['research']['sources']
    assert client.get('/api/vr/stops?destination=andromeda').json()['rows'] == [row]
    assert {p: p.read_bytes() for p in root.rglob('*') if p.is_file()} == before


def test_frozen_route_preserves_script_voice_and_pending_audio_metadata(environment):
    client, root, monkeypatch = environment
    text = 'This exact saved story belongs to this tour.'
    selected_voice = 'FrozenVoice012345'
    guide = vr.expeditions.ObjectGuide(research_id='a' * 64, narration=text, description=text,
                                      sources=[{'title': 'NASA', 'url': URL}], identity_label='Test field', researched_at='2026-11-28', voice_id=selected_voice,
                                      story_survey='optical')
    route = make_route(guide)
    key = saved_audio(text, selected_voice, incomplete_metadata=True)
    _, metadata, attempt = vr.voice.paths(key)
    attempt_before = attempt.read_bytes()
    forbid_writes_and_paid_calls(monkeypatch)
    result = client.get('/api/vr/routes/' + route['id']).json()
    stop = result['stops'][0]
    assert stop['story'] == text and stop['voice_id'] == selected_voice
    assert stop['story_survey'] == 'optical'
    assert stop['audio_url'].endswith(key + '.mp3') and stop['story_status'] == stop['audio_status'] == 'saved'
    assert client.get('/api/vr/stops?route=' + route['id']).json()['rows'] == result['stops']
    assert client.get('/api/vr/routes').json()['rows'][0]['stop_count'] == 1
    assert not metadata.exists() and attempt.read_bytes() == attempt_before


def test_guideless_route_reads_cached_field_without_creating_object_record(environment):
    client, root, monkeypatch = environment
    route = make_route()
    context = vr.tour_stories.context_for(vr.expeditions.Stop.model_validate(route['stops'][0]))
    write_json(vr.tour_stories.ROOT / (vr.tour_stories.cache_key(context) + '.json'),
               {'story': deepcopy(STORY), 'context': context, 'sources': [{'title': 'NASA', 'url': URL}], 'created_at': '2026-11-28'})
    key = saved_audio('\n\n'.join(TEXTS))
    forbid_writes_and_paid_calls(monkeypatch)
    result = client.get('/api/vr/routes/' + route['id'])
    assert result.status_code == 200, result.text
    assert result.json()['stops'][0]['audio_url'].endswith(key + '.mp3')
    assert result.json()['stops'][0]['story_survey'] == 'optical'
    assert not vr.object_research.ROOT.exists()


def test_indexed_archive_route_matches_cache_without_schema_or_source_writes(environment):
    client, _, monkeypatch = environment
    observation = {'obsid': '123', 'obs_id': 'JW12345', 'target_name': 'Test nebula', 'obs_title': 'Archive program title',
                   's_ra': 10, 's_dec': 20, 'obs_collection': 'JWST'}
    with vr.expeditions.archive.connect() as connection:
        vr.expeditions.archive.put(connection, 'complete', {'generation': 'existing'})
        connection.execute('INSERT INTO observations(generation,obsid,payload) VALUES(?,?,?)',
                           ('existing', '123', json.dumps(observation)))
    route = make_route(source=vr.expeditions.Reference(kind='mast', id='123'))
    context = vr.tour_stories.context_for(vr.expeditions.Stop.model_validate(route['stops'][0]))
    write_json(vr.tour_stories.ROOT / (vr.tour_stories.cache_key(context) + '.json'),
               {'story': deepcopy(STORY), 'context': context, 'sources': [{'title': 'NASA', 'url': URL}], 'created_at': '2026-11-28'})
    key = saved_audio('\n\n'.join(TEXTS))
    forbid_writes_and_paid_calls(monkeypatch)
    stop = client.get('/api/vr/routes/' + route['id']).json()['stops'][0]
    assert stop['story_status'] == 'saved' and stop['audio_url'].endswith(key + '.mp3')
    assert not vr.object_research.ROOT.exists()


def test_moved_featured_waypoint_does_not_inherit_original_objects_biography(environment):
    client, _, monkeypatch = environment
    saved_biography()
    # This field is far from Andromeda, even though its source reference remains.
    route = make_route(source=vr.expeditions.Reference(kind='featured', id='andromeda'))
    forbid_writes_and_paid_calls(monkeypatch)
    stop = client.get('/api/vr/routes/' + route['id']).json()['stops'][0]
    assert stop['story_status'] == 'missing' and stop['story'] is None


def test_legacy_catalog_guide_never_becomes_narration_without_researched_story(environment):
    client, root, monkeypatch = environment
    guide = vr.expeditions.NotebookGuide(note_id='c' * 32, note_revision=1, narration='RA 123 DEC 43 JW23456.', description='Old catalog data.')
    route = make_route(guide)
    saved_audio(guide.narration)
    forbid_writes_and_paid_calls(monkeypatch)
    stop = client.get('/api/vr/routes/' + route['id']).json()['stops'][0]
    assert stop['story_status'] == 'needs-review' and stop['story'] is None and stop['audio_url'] is None
    assert not vr.discovery_notebook.PATH.exists()


def test_legacy_notebook_reuses_named_saved_object_without_migrating_old_database(environment):
    client, root, monkeypatch = environment
    record = saved_biography()
    obj = {**record['target'], 'id': 'simbad:M31', 'catalog': 'SIMBAD', 'name': 'M31', 'separation_arcsec': 0}
    with sqlite3.connect(vr.discovery_notebook.PATH) as connection:
        connection.execute('CREATE TABLE notes(id TEXT, research TEXT)')
        connection.execute('INSERT INTO notes VALUES (?,?)', ('b' * 32, json.dumps({'candidates': [obj], 'selected_id': obj['id']})))
    guide = vr.expeditions.NotebookGuide(note_id='b' * 32, note_revision=1, narration='An old catalog description.', description='Old catalog notes.')
    route = make_route(guide)
    saved_audio(record['research']['narration'], record['voice_id'])
    before = vr.discovery_notebook.PATH.read_bytes()
    forbid_writes_and_paid_calls(monkeypatch)
    stop = client.get('/api/vr/routes/' + route['id']).json()['stops'][0]
    assert stop['story'] == record['research']['narration'] and stop['voice_id'] == record['voice_id']
    assert vr.discovery_notebook.PATH.read_bytes() == before


def test_corrupt_audio_reports_unavailable_but_keeps_saved_story(environment):
    client, _, monkeypatch = environment
    record = saved_biography()
    key = saved_audio(record['research']['narration'], record['voice_id'])
    audio, _, _ = vr.voice.paths(key)
    audio.write_bytes(b'broken')
    forbid_writes_and_paid_calls(monkeypatch)
    row = client.get('/api/vr/object?destination=andromeda').json()
    assert row['story_status'] == 'saved' and row['audio_status'] == 'unavailable' and row['audio_url'] is None
    assert audio.read_bytes() == b'broken'


def model_asset(ident='a' * 32, external=False):
    directory = vr.image_3d.STORE / 'assets' / ident
    directory.mkdir(parents=True)
    document = {'asset': {'version': '2.0'}, 'meshes': [{'primitives': []}]}
    if external:
        document['buffers'] = [{'uri': 'https://example.org/private-file'}]
    data = json.dumps(document).encode()
    data += b' ' * (-len(data) % 4)
    (directory / 'model.glb').write_bytes(struct.pack('<4sIIII', b'glTF', 2, 20 + len(data), len(data), 0x4E4F534A) + data)
    write_json(directory / 'manifest.json', {'id': ident, 'image_id': 'b' * 32, 'title': 'Saved nebula', 'mode': 'astronomy',
               'created_at': '2026-11-28', 'model_url': 'https://example.org/credential?key=secret', 'private_key': 'must-not-escape'})
    return directory


def test_models_only_publish_valid_embedded_glb_from_generated_safe_path(environment):
    client, _, monkeypatch = environment
    model_asset()
    model_asset('c' * 32, external=True)
    incomplete = model_asset('d' * 32)
    (incomplete / 'model.glb').write_bytes(b'partial')
    forbid_writes_and_paid_calls(monkeypatch)
    reply = client.get('/api/vr/models')
    rows = reply.json()['rows']
    assert len(rows) == 1 and rows[0]['model_url'] == '/api/image-3d/assets/' + 'a' * 32 + '/model.glb'
    assert rows[0]['scientific_evidence'] is False
    assert 'secret' not in reply.text and 'must-not-escape' not in reply.text


@pytest.mark.parametrize('path', ['/api/vr/object?destination=unknown', '/api/vr/routes/not-an-id', '/api/vr/routes/' + 'a' * 32])
def test_invalid_or_missing_identifiers_do_not_create_files(environment, path):
    client, root, monkeypatch = environment
    forbid_writes_and_paid_calls(monkeypatch)
    assert client.get(path).status_code == 404
    assert list(root.iterdir()) == []


def test_stops_requires_exactly_one_selector_and_has_no_write_methods(environment):
    client, _, monkeypatch = environment
    forbid_writes_and_paid_calls(monkeypatch)
    assert client.get('/api/vr/stops').status_code == 422
    assert client.get('/api/vr/stops?route=' + 'a' * 32 + '&destination=andromeda').status_code == 422
    assert client.post('/api/vr/object?destination=andromeda').status_code == 405
