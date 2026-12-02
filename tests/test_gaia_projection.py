"""Guard the published Gaia projection against mirrored or shifted sky maps."""
import numpy as np
import pytest
from astropy.wcs import WCS

from prepare_gaia_dr4 import HEIGHT, WIDTH, PIXEL_DEGREES, projection_header, source_pixel


def test_galactic_centre_is_between_four_central_pixels():
    assert source_pixel(0, 0) == (7999.5, 3999.5)
    assert PIXEL_DEGREES * 3600 == 81
    assert projection_header()["CTYPE1"] == "GLON-CAR"


def test_longitude_wrap_and_north_up_match_esa_avm():
    assert source_pixel(90, 0)[0] == pytest.approx(3999.5)
    assert source_pixel(270, 0)[0] == pytest.approx(11999.5)
    assert source_pixel(0, 45)[1] == pytest.approx(1999.5)
    assert source_pixel(0, -45)[1] == pytest.approx(5999.5)


@pytest.mark.parametrize("longitude,latitude", [(280.465, -32.888), (302.8, -44.3)])
def test_magellanic_clouds_are_lower_right(longitude, latitude):
    x, y = source_pixel(longitude, latitude)
    assert WIDTH / 2 < x < WIDTH
    assert HEIGHT / 2 < y < HEIGHT


def test_roundtrip_at_seam_poles_and_offcentre_fields():
    wcs = WCS(projection_header())
    for lon, lat in [(179.99, 0), (180.01, 0), (0, 89.99), (0, -89.99), (80, 12), (287, -1)]:
        x, y = source_pixel(lon, lat)
        actual_lon, actual_lat = wcs.all_pix2world(x, HEIGHT - 1 - y, 0)
        assert ((actual_lon - lon + 180) % 360) - 180 == pytest.approx(0, abs=1e-9)
        assert actual_lat == pytest.approx(lat, abs=1e-9)
        assert np.isfinite([x, y]).all()
