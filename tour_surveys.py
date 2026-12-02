"""Survey choices for continuous-sky tour playback and prepared tour packs.

This is a display policy, not a migration of users' saved camera paths. Provider
HiPS properties advertise full-sky coverage for these surveys; masks, native
resolution and individual missing measurements can still limit their pixels.
"""
from copy import deepcopy
from typing import Literal

DEFAULT_SURVEY = 'optical'
ALLOWED_SURVEYS = ('optical', '2mass', 'hydrogen', 'dust')
SAVED_SURVEYS = (*ALLOWED_SURVEYS, 'desi-dr11', 'rubin-2026', 'rubin-first-look', 'gaia-dr4', 'spitzer-glimpse360',
                 'webb-200', 'webb-444', 'hst-ha', 'nitrogen', 'h2', 'cefca-virgo',
                 'sdss-color', 'sdss-g', 'sdss-r', 'sdss-i')
TourSurvey = Literal['saved', 'optical', '2mass', 'hydrogen', 'dust']


def normalize_survey(survey):
    """Choose a safe default for a new waypoint sourced from any local catalog."""
    return survey if survey in SAVED_SURVEYS else DEFAULT_SURVEY


def clone_route(route, survey=DEFAULT_SURVEY):
    """Materialize one tour survey without changing the stored route or metadata."""
    if survey != 'saved' and survey not in ALLOWED_SURVEYS:
        raise ValueError('Choose a continuous-sky tour survey: '+', '.join(ALLOWED_SURVEYS)+'.')
    result = deepcopy(route)
    for field in ('stops', 'track'):
        for view in result.get(field, []):
            view['survey'] = normalize_survey(view.get('survey')) if survey == 'saved' else survey
    progress = result.get('progress')
    if progress and isinstance(progress.get('origin'), dict):
        progress['origin']['survey'] = normalize_survey(progress['origin'].get('survey')) if survey == 'saved' else survey
    return result
