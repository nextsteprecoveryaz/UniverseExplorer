const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../static/workspace-ui.js'), 'utf8');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
const context = vm.createContext({esc, date: value => value});
vm.runInContext(source, context);
function render(info = {}) {
  const host = {innerHTML: ''};
  context.WorkspaceUI.renderSource({name: 'Survey', source_url: 'https://example.invalid/source', online: true,
    observation_start: null, observation_end: null, note: 'Source metadata note.', ...info}, host);
  return host.innerHTML;
}

test('derived sampling, maximum order, tile dimensions and formats are displayed with units', () => {
  const html = render({pixel_scale_degrees: .20129803194242613 / 3600, pixel_scale_source: 'healpix', max_order: 11,
    hips_tile_width: 512, hips_tile_format: 'jpeg png fits'});
  assert.match(html, /Approximate finest tile sampling<\/dt><dd>0\.2013 arcsec\/pixel/);
  assert.match(html, /Maximum HiPS order<\/dt><dd>11/);
  assert.match(html, /Native tile size<\/dt><dd>512 × 512 pixels/);
  assert.match(html, /Available tile formats<\/dt><dd>JPEG PNG FITS/);
  assert.match(html, /estimated from HiPS order and tile width/);
  assert.match(html, /Native HiPS tiles are served without app downsampling/);
  assert.match(html, /Pixel sampling is not telescope resolving power/);
});

test('derived sampling is explicitly approximate and order zero remains visible', () => {
  const html = render({pixel_scale_degrees: .20129803194242613 / 3600, pixel_scale_source: 'healpix', max_order: 0, hips_tile_width: 1024});
  assert.match(html, /Approximate finest tile sampling<\/dt><dd>0\.2013 arcsec\/pixel/);
  assert.match(html, /estimated from HiPS order and tile width/);
  assert.match(html, /Maximum HiPS order<\/dt><dd>0/);
  assert.match(html, /1024 × 1024 pixels/);
});

test('missing and malformed metadata stay unknown instead of displaying zero or assumed dimensions', () => {
  for (const info of [{}, {pixel_scale_degrees: null, max_order: null, hips_tile_width: null},
    {pixel_scale_degrees: '', max_order: '', hips_tile_width: ''},
    {pixel_scale_degrees: 'NaN', max_order: -1, hips_tile_width: 513},
    {pixel_scale_degrees: Infinity, max_order: 4.5, hips_tile_width: 0},
    {pixel_scale_degrees: -1, max_order: true, hips_tile_width: []}]) {
    const html = render(info);
    assert.match(html, /Native pixel sampling is not available in the cached source metadata/);
    assert.doesNotMatch(html, /arcsec\/pixel|Maximum HiPS order|Native tile size/);
  }
});

test('very fine valid sampling never rounds to a misleading zero', () => {
  const html = render({pixel_scale_degrees: 1e-9, pixel_scale_source: 'hips_pixel_scale'});
  assert.match(html, /3\.60e-6 arcsec\/pixel/); assert.doesNotMatch(html, /<dd>0 arcsec/);
  assert.match(html, /Pixel sampling reported by source/);
  assert.match(html, /tile geometry unavailable/);
  assert.doesNotMatch(html, /Approximate finest tile sampling|does not match/);
});

test('stale DSS2, Webb and H-alpha publisher scales are separate from finest tile sampling', () => {
  for (const [order, width, reported, arcseconds, display, publishedDisplay] of [
    [9, 512, .229, .8051921277697045, '0.8052', '824.4'],
    [14, 512, .229, .025162253992803266, '0.02516', '824.4'],
    [3, 128, .01431, 206.12918470904435, '206.1', '51.52'],
  ]) {
    const html = render({pixel_scale_degrees: arcseconds / 3600, pixel_scale_source: 'healpix',
      max_order: order, hips_tile_width: width, hips_pixel_scale: reported});
    assert.ok(html.includes(`Approximate finest tile sampling</dt><dd>${display} arcsec/pixel`));
    assert.ok(html.includes(`Pixel sampling reported by source</dt><dd>${publishedDisplay} arcsec/pixel`));
    assert.match(html, /published pixel scale does not match the declared tile layout/);
  }
});

test('publisher differences within one percent do not create misleading mismatch notices', () => {
  for (const reported of [null, NaN, Infinity, -1, 0, .18 / 3600, .181 / 3600]) {
    const html = render({pixel_scale_degrees: .18 / 3600, pixel_scale_source: 'healpix', hips_pixel_scale: reported});
    assert.doesNotMatch(html, /Pixel sampling reported by source|does not match/);
  }
});

test('new metadata rows do not remove freshness information or inject source strings', () => {
  const html = render({name: '<script>bad</script>', tile_release: '2026-12-01', last_checked: '2026-12-02T12:00:00Z',
    observation_start: 55000, observation_end: 55001, hips_tile_format: '<img src=x onerror=bad>', online: false, cached: true});
  assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/); assert.doesNotMatch(html, /<script>|<img/);
  assert.match(html, /Published map release<\/dt><dd>2026-12-01/);
  assert.match(html, /Metadata last retrieved<\/dt><dd>2026-12-02T12:00:00Z/);
  assert.match(html, /Cached images only · source details saved/);
  assert.match(html, /Observation dates<\/dt><dd>2009-06-18 to 2009-06-19/);
});

test('Rubin WebP-only and mixed WebP tile formats remain visible', () => {
  for (const formats of ['webp', 'png webp']) {
    const html = render({name: 'Rubin 2026', pixel_scale_degrees: 5.5916119984e-05,
      pixel_scale_source: 'healpix', hips_pixel_scale: 5.5916119984e-05,
      max_order: 11, hips_tile_width: 512, hips_tile_format: formats});
    assert.ok(html.includes('Available tile formats</dt><dd>' + formats.toUpperCase()));
    assert.match(html, /Approximate finest tile sampling<\/dt><dd>0\.2013 arcsec\/pixel/);
    assert.doesNotMatch(html, /Pixel sampling reported by source|does not match/);
  }
});
