"""Build a local, coordinate-aligned Gaia DR4 HiPS from ESA's original PNG.

Run with the app's Python: ``python prepare_gaia_dr4.py``. Downloads the original
only when missing, verifies its SHA-256, and uses the installed CDS Aladin HiPS
generator. No source pixels or embedded metadata are modified.

ESA's AVM metadata supplies GAL/CAR, reference coordinates/pixel and longitude
handedness. Its documented 360 x 180 degree extent supplies the missing scale.
This is a locally reprojected release visualization, not an official ESA HiPS
or a new telescope exposure. Native source sampling is 81 arcseconds per pixel.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET

from astropy.io import fits
from astropy.wcs import WCS
from PIL import Image

ROOT = Path(__file__).resolve().parent
SOURCE_URL = "https://media.esa.int/global/public/common/image/2026/11/gaia-dr4-rgb-cartesian-16000x8000.png?dl"
SOURCE_PAGE = "https://www.esa.int/media/about-us/directorates/science/gaia/the-milky-way-in-full-colour-from-gaia-s-data-release-4"
METHOD_PAGE = "https://www.cosmos.esa.int/web/gaia/dr4-milky-way"
SOURCE_SHA256 = "4fda12e280f5a547aeaef352da0512539ee6c32cf89e1b687effb18077d85a4c"
SOURCE_BYTES = 202718634
SOURCE = ROOT / "data/release-originals/gaia-dr4-rgb-cartesian-16000x8000.png"
DESTINATION = ROOT / "data/release-hips/gaia-dr4"
WIDTH, HEIGHT, TILE_WIDTH, MAX_ORDER = 16000, 8000, 512, 3
PIXEL_DEGREES = 360.0 / WIDTH
AVM = "http://www.communicatingastronomy.org/avm/1.0/"


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def source_metadata(path: Path) -> dict:
    # The expected, checksum-verified source exceeds Pillow's generic size limit.
    previous_limit = Image.MAX_IMAGE_PIXELS
    try:
        Image.MAX_IMAGE_PIXELS = None
        with Image.open(path) as image:
            if image.size != (WIDTH, HEIGHT) or image.mode != "RGB":
                raise ValueError("Unexpected Gaia original dimensions or color mode")
            metadata = dict(image.info)
    finally:
        Image.MAX_IMAGE_PIXELS = previous_limit
    xmp = metadata.get("XML:com.adobe.xmp")
    if not xmp:
        raise ValueError("The Gaia original must retain its publisher AVM metadata")
    parsed = ET.fromstring(xmp)
    fields = {}
    for element in parsed.iter():
        if element.tag.startswith("{" + AVM + "}"):
            key = element.tag.split("}", 1)[1]
            fields[key] = [child.text for child in element.iter() if child.tag.endswith("}li")] or element.text
    expected = {
        "Spatial.CoordinateFrame": "GAL",
        "Spatial.CoordsystemProjection": "CAR",
        "Spatial.ReferenceValue": ["0.0", "0.0"],
        "Spatial.ReferenceDimension": ["16000", "8000"],
        "Spatial.ReferencePixel": ["8000.5", "4000.5"],
    }
    for key, value in expected.items():
        if fields.get(key) != value:
            raise ValueError(f"Unexpected publisher projection metadata: {key}")
    if "l increasing to the left" not in fields.get("Spatial.Notes", ""):
        raise ValueError("Publisher metadata does not confirm longitude orientation")
    return {"avm": fields, "copyright": metadata.get("Copyright", ""), "xmp": xmp}


def ensure_source(path: Path, download: bool = True) -> dict:
    if not path.exists():
        if not download:
            raise FileNotFoundError(f"Missing ESA original: {path}")
        import httpx
        path.parent.mkdir(parents=True, exist_ok=True)
        handle, temporary = tempfile.mkstemp(prefix="gaia-dr4-", suffix=".download", dir=path.parent)
        try:
            with os.fdopen(handle, "wb") as stream, httpx.Client(timeout=180, follow_redirects=True) as client:
                with client.stream("GET", SOURCE_URL) as response:
                    response.raise_for_status()
                    for chunk in response.iter_bytes(1024 * 1024):
                        stream.write(chunk)
            temporary_path = Path(temporary)
            if temporary_path.stat().st_size != SOURCE_BYTES or sha256(temporary_path) != SOURCE_SHA256:
                raise ValueError("Downloaded ESA source did not match its pinned size and SHA-256")
            temporary_path.replace(path)
        finally:
            Path(temporary).unlink(missing_ok=True)
    if path.stat().st_size != SOURCE_BYTES or sha256(path) != SOURCE_SHA256:
        raise ValueError("Existing ESA original failed verification; it was not changed")
    return source_metadata(path)


def projection_header() -> fits.Header:
    """Explicit FITS/HHH WCS; image rows run downward, FITS Y runs upward."""
    header = fits.Header()
    for key, value in {
        "NAXIS": 2, "NAXIS1": WIDTH, "NAXIS2": HEIGHT,
        "CTYPE1": "GLON-CAR", "CTYPE2": "GLAT-CAR",
        "CRVAL1": 0.0, "CRVAL2": 0.0,
        "CRPIX1": 8000.5, "CRPIX2": 4000.5,
        "CUNIT1": "deg", "CUNIT2": "deg",
        "CD1_1": -PIXEL_DEGREES, "CD1_2": 0.0,
        "CD2_1": 0.0, "CD2_2": PIXEL_DEGREES,
    }.items():
        header[key] = value
    return header


def source_pixel(longitude: float, latitude: float) -> tuple[float, float]:
    """Galactic position -> zero-based, top-left-origin source PNG position."""
    x, fits_y = WCS(projection_header()).all_world2pix(longitude, latitude, 0)
    return float(x), HEIGHT - 1 - float(fits_y)


def coordinate_checks() -> dict:
    # Approximate landmark centers are validation positions, not object measurements.
    result = {name: source_pixel(lon, lat) for name, lon, lat in [
        ("Galactic centre", 0, 0), ("Large Magellanic Cloud", 280.465, -32.888),
        ("Small Magellanic Cloud", 302.8, -44.3), ("north", 0, 89),
        ("left longitude", 90, 0), ("right longitude", 270, 0),
    ]}
    assert result["Galactic centre"] == (7999.5, 3999.5)
    assert result["north"][1] < HEIGHT / 2
    assert result["left longitude"][0] < WIDTH / 2 < result["right longitude"][0]
    for name in ("Large Magellanic Cloud", "Small Magellanic Cloud"):
        assert result[name][0] > WIDTH / 2 and result[name][1] > HEIGHT / 2
    return result


def read_properties(directory: Path) -> dict:
    return dict(line.split("=", 1) for line in (directory / "properties").read_text(encoding="utf-8").splitlines()
                if "=" in line and not line.lstrip().startswith("#"))


def validate_tiles(directory: Path) -> dict:
    props = {key.strip(): value.strip() for key, value in read_properties(directory).items()}
    for key, expected in {"hips_order": "3", "hips_tile_width": "512", "hips_frame": "galactic"}.items():
        if props.get(key) != expected:
            raise ValueError(f"Generated HiPS {key} is {props.get(key)!r}, expected {expected!r}")
    if "png" not in props.get("hips_tile_format", ""):
        raise ValueError("Generated HiPS must retain lossless PNG tiles")
    counts = {}
    for order in range(MAX_ORDER + 1):
        tiles = sorted((directory / f"Norder{order}").glob("Dir*/Npix*.png"))
        expected = 12 * 4 ** order
        if len(tiles) != expected:
            raise ValueError(f"Order {order} has {len(tiles)} tiles; full sky requires {expected}")
        indices = {int(path.stem[4:]) for path in tiles}
        if indices != set(range(expected)):
            raise ValueError(f"Order {order} has missing or duplicate tile numbers")
        for path in tiles:
            with Image.open(path) as image:
                if image.size != (TILE_WIDTH, TILE_WIDTH):
                    raise ValueError(f"Unexpected tile size: {path}")
                image.verify()
        counts[str(order)] = len(tiles)
    with Image.open(directory / "Norder3/Allsky.png") as image:
        image.verify()
    with fits.open(directory / "Moc.fits") as hdus:
        if len(hdus) < 2 or len(hdus[1].data) == 0:
            raise ValueError("Generated coverage MOC is empty")
    return {"tile_counts": counts, "coordinates": coordinate_checks()}


def validate_alignment(directory: Path, source: Path, java: Path, jar: Path) -> list[dict]:
    """Independently compare tiles with Astropy WCS + CDS HEALPix pixel centres.

    The PNG raster uses the odd Morton bits for X and even bits for Y. Aladin's
    internal FITS rows are vertically reversed when it writes the PNG. Matching
    bilinear colors at widely separated, asymmetric landmarks catches mirrored,
    swapped-frame and half-pixel-offset projections as well as wrong tile axes.
    """
    def healpix(action: str, *arguments) -> str:
        process = subprocess.run([str(java), "-Djava.awt.headless=true", "-cp", str(jar),
                                  "cds.healpix.HealpixCLI", action, *map(str, arguments)],
                                 capture_output=True, text=True, check=True, timeout=30,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return process.stdout.strip().splitlines()[-1]

    def axis(value: int, bit: int) -> int:
        return sum(((value >> (2 * index + bit)) & 1) << index for index in range(9))

    samples = []
    previous_limit = Image.MAX_IMAGE_PIXELS
    try:
        Image.MAX_IMAGE_PIXELS = None
        with Image.open(source) as original:
            for name, longitude, latitude in [
                ("Galactic centre", 0, 0), ("Large Magellanic Cloud", 280.465, -32.888),
                ("Small Magellanic Cloud", 302.8, -44.3), ("Cygnus field", 80, 0),
                ("Carina field", 287, -1), ("Orion field", 209, -19),
                ("Northern plane", 125, 5), ("Southern plane", 330, 3),
            ]:
                pixel = int(healpix("hash", MAX_ORDER + 9, longitude, latitude))
                tile, offset = pixel >> 18, pixel & ((1 << 18) - 1)
                png_xy = (axis(offset, 1), axis(offset, 0))
                center = tuple(map(float, healpix("center", MAX_ORDER + 9, pixel).split()))
                sx, sy = source_pixel(*center)
                ix, iy = math.floor(sx), math.floor(sy)
                dx, dy = sx - ix, sy - iy
                expected = tuple(int(sum(original.getpixel((ix + ox, iy + oy))[channel] * wx * wy
                    for ox, wx in [(0, 1 - dx), (1, dx)] for oy, wy in [(0, 1 - dy), (1, dy)]) + .5)
                    for channel in range(3))
                path = directory / f"Norder3/Dir{tile // 10000 * 10000}/Npix{tile}.png"
                with Image.open(path) as image:
                    actual = image.convert("RGB").getpixel(png_xy)
                error = max(abs(a - b) for a, b in zip(actual, expected))
                if error > 1:  # Permit only integer-rounding differences, not positional drift.
                    raise ValueError(f"Gaia tile alignment failed at {name}: RGB error {error}")
                samples.append({"name": name, "galactic": [longitude, latitude], "tile": tile,
                                "tile_pixel": png_xy, "source_pixel": [sx, sy],
                                "source_rgb": expected, "tile_rgb": actual, "maximum_channel_error": error})
    finally:
        Image.MAX_IMAGE_PIXELS = previous_limit
    return samples


def java_runtime() -> Path:
    candidates = sorted((ROOT / "vendor/aladin/runtime").glob("*/bin/java.exe"))
    if not candidates:
        raise FileNotFoundError("Install the bundled Aladin package with setup_aladin.py first")
    return candidates[-1]


def build(source: Path = SOURCE, destination: Path = DESTINATION, download: bool = True) -> Path:
    source, destination = source.resolve(), destination.resolve()
    if not destination.is_relative_to((ROOT / "data/release-hips").resolve()):
        raise ValueError("Output must remain inside this app's data/release-hips directory")
    metadata = ensure_source(source, download)
    java, jar = java_runtime(), ROOT / "vendor/aladin/Aladin.jar"
    if not jar.is_file():
        raise FileNotFoundError("Missing bundled Aladin.jar; run setup_aladin.py")
    if destination.exists():
        marker = destination / "ready.json"
        if marker.exists() and json.loads(marker.read_text()).get("source_sha256") == SOURCE_SHA256:
            checks = validate_tiles(destination)
            checks["alignment_samples"] = validate_alignment(destination, source, java, jar)
            # Upgrade early locally generated readiness records after full validation.
            current = json.loads(marker.read_text())
            current.update(checks)
            current["validation_version"] = 1
            temporary_marker = marker.with_suffix(".json.tmp")
            temporary_marker.write_text(json.dumps(current, indent=2), encoding="utf-8")
            temporary_marker.replace(marker)
            provenance_path = destination / "provenance.json"
            if provenance_path.exists():
                provenance = json.loads(provenance_path.read_text(encoding="utf-8"))
                provenance["validation"] = checks
                provenance_path.write_text(json.dumps(provenance, indent=2), encoding="utf-8")
            print(f"Verified existing Gaia DR4 map: {destination}", flush=True)
            return destination
        raise FileExistsError("Output already exists without a matching ready marker; it was not changed")
    destination.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".gaia-dr4-build-", dir=destination.parent))
    input_directory = staging / "input"
    input_directory.mkdir()
    local_source = input_directory / "gaia.png"
    try:
        os.link(source, local_source)
    except OSError:
        shutil.copy2(source, local_source)
    header = input_directory / "gaia.hhh"
    header.write_text(projection_header().tostring(sep="\n", endcard=True, padding=False), encoding="ascii")
    output = staging / "hips"
    command = [str(java), "-Djava.awt.headless=true", "-Xmx8g", "-jar", str(jar), "-hipsgen",
               f"in={header}", f"out={output}", "frame=galactic", "color=png", "order=3", "tileWidth=512",
               "maxThread=4", "partitioning=false", "id=local/P/Gaia/DR4-RGB",
               "title=Gaia DR4 full-colour sky - local projection of ESA release",
               "creator=Universe Explorer using CDS Aladin Hipsgen", "status=private",
               "INDEX", "TILES", "ALLSKY", "MOC"]
    log_path = staging / "hipsgen.log"
    print(f"Generating lossless order-3 Gaia map; log: {log_path}", flush=True)
    with log_path.open("wb") as log:
        subprocess.run(command, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT,
                       check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    checks = validate_tiles(output)
    checks["alignment_samples"] = validate_alignment(output, source, java, jar)
    if sha256(source) != SOURCE_SHA256:
        raise ValueError("Original source checksum changed during generation")
    # Preserve generator records and source calibration alongside served tiles.
    shutil.copy2(log_path, output / "hipsgen.log")
    shutil.copy2(header, output / "source-projection.hhh")
    provenance = {
        "source_url": SOURCE_URL, "source_page": SOURCE_PAGE, "method_page": METHOD_PAGE,
        "source_sha256": SOURCE_SHA256, "source_bytes": SOURCE_BYTES,
        "dimensions": [WIDTH, HEIGHT], "source_arcsec_per_pixel": PIXEL_DEGREES * 3600,
        "source_metadata": metadata, "generator": "CDS Aladin Hipsgen", "generator_jar_sha256": sha256(jar),
        "max_order": MAX_ORDER, "tile_width": TILE_WIDTH, "frame": "galactic",
        "projection_method": "Publisher AVM GAL/CAR and reference pixel; missing scale derived from documented 360 x 180 degree full-sky extent. North up, Galactic longitude increasing left.",
        "notice": "Locally derived HiPS of the ESA release visualization. Reprojection adds no astronomical resolution. Source PNG retained unchanged.",
        "publication_license": "ESA release page: CC BY-SA 3.0 IGO or ESA Standard Licence; embedded PNG copyright retained separately.",
        "validation": checks,
    }
    (output / "provenance.json").write_text(json.dumps(provenance, indent=2), encoding="utf-8")
    with (output / "properties").open("a", encoding="utf-8") as properties:
        properties.write("\nobs_copyright = ESA/Gaia/DPAC; Sandro Moreira; Andre Moitinho; GAVS\n")
        properties.write(f"obs_copyright_url = {SOURCE_PAGE}\n")
        properties.write(f"obs_progenitor_url = {SOURCE_URL}\n")
        properties.write("obs_description = Locally reprojected Gaia DR4 full-colour release visualization; native sampling 81 arcsec/pixel. Not an official ESA HiPS or an individual exposure.\n")
    (output / "ready.json").write_text(json.dumps({"source_sha256": SOURCE_SHA256, "max_order": MAX_ORDER,
        "tile_width": TILE_WIDTH, "frame": "galactic", "validation_version": 1, **checks}, indent=2), encoding="utf-8")
    output.rename(destination)  # Publish only the fully validated map; never replace another directory.
    # Remove only these exact generated staging files; leave failed builds intact.
    local_source.unlink()
    header.unlink()
    input_directory.rmdir()
    log_path.unlink()
    staging.rmdir()
    print(f"Ready: {destination}", flush=True)
    return destination


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--output", type=Path, default=DESTINATION)
    parser.add_argument("--no-download", action="store_true")
    args = parser.parse_args()
    build(args.source, args.output, download=not args.no_download)


if __name__ == "__main__":
    main()
