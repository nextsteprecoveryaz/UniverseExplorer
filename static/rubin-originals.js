'use strict';
// Publisher originals live outside the evictable map cache. This panel only
// reads status; the large files are never fetched just by opening Downloads.
globalThis.RubinOriginalsUI = (() => {
  const id = 'rubin-originals-downloads';
  let pending = null;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const integer = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const count = value => value.toLocaleString('en-US');
  function size(value) {
    const n = integer(value);
    if (n === null) return 'Size unavailable';
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)} kB`;
    return `${n} bytes`;
  }
  function sourceURL(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  function copyURL(value) {
    return typeof value === 'string' && /^\/api\/rubin-originals\/[a-z0-9_-]+\/download$/.test(value) ? value : null;
  }
  function install(page = document.querySelector('#downloads-page')) {
    let host = document.getElementById(id);
    if (host || !page) return host;
    host = document.createElement('section');
    host.id = id;
    host.setAttribute('aria-labelledby', 'rubin-originals-heading');
    host.innerHTML = '<h2 id="rubin-originals-heading">Full-size Rubin originals</h2><p class="small muted" role="status">Open Downloads or use Refresh to check files saved on this PC.</p>';
    const packs = page.querySelector('#atlas-downloads');
    if (packs) packs.before(host); else page.append(host);
    return host;
  }
  function render(data, host) {
    const rows = Array.isArray(data?.originals) ? data.originals : Array.isArray(data?.releases) ? data.releases : [];
    const directory = data?.directory || data?.storage_path;
    host.innerHTML = '<h2 id="rubin-originals-heading">Full-size Rubin originals</h2>' +
      '<p class="muted">Original publisher TIFFs at their native dimensions. Saved files stay on this PC separately from the map cache and are not removed by cache eviction. “Save a copy” downloads an additional copy of a file already stored here.</p>' +
      (directory ? `<p class="small atlas-facts">Storage folder: <code>${escape(directory)}</code></p>` : '<p class="small muted">Storage folder unavailable.</p>') +
      '<p class="small muted">Use Refresh above to update progress. Opening this section does not download images.</p>' +
      (rows.map(item => {
        const total = integer(item.bytes), downloaded = integer(item.downloaded_bytes) ?? 0;
        // Completion comes from backend verification, never from byte counts.
        const complete = item.complete === true || (item.complete === undefined && item.local === true && item.state === 'complete');
        const width = integer(item.width), height = integer(item.height);
        const dimensions = width > 0 && height > 0 ? `${count(width)} × ${count(height)} pixels` : 'Dimensions unavailable';
        const fullSize = total === null ? size(total) : `${size(total)} (${count(total)} bytes)`;
        const failed = Boolean(item.error) || ['error','failed'].includes(item.download_state);
        const label = complete ? 'Saved on this PC' : failed ? 'Download needs attention' : downloaded > 0 ? 'Incomplete download' : 'Not downloaded';
        const ratio = total > 0 ? Math.max(0, Math.min(1, downloaded / total)) : null;
        const progress = complete ? '<p>Verified original · ready to save a copy.</p>' :
          downloaded > 0 ? `<p>${size(downloaded)} of ${size(total)} saved${ratio === null ? '' : ` · ${(ratio * 100).toFixed(1)}%`}${ratio === 1 ? ' · awaiting verification' : ''}.</p>${ratio === null ? '' : `<progress max="1" value="${ratio}" aria-label="Downloaded portion of ${escape(item.title)}"></progress>`}` :
          `<p>${['queued','running','downloading'].includes(item.download_state) ? 'Download is queued or starting.' : 'No verified original is saved on this PC yet.'}</p>`;
        const copy = complete && copyURL(item.download_url), source = sourceURL(item.source_url);
        return `<article class="atlas-pack"><div><span class="eyebrow">${label}</span><h3>${escape(item.title || item.id || 'Rubin original')}</h3><p>${dimensions} · ${fullSize}</p>${progress}${!complete && item.error ? `<p class="small">${escape(item.error)}</p>` : ''}</div><div class="flex">${copy ? `<a class="button primary" href="${escape(copy)}" download>Save a copy</a>` : ''}${source ? `<a class="button" href="${escape(source)}" target="_blank" rel="noopener noreferrer">Publisher source ↗</a>` : ''}</div></article>`;
      }).join('') || '<p class="muted">No Rubin originals are listed yet.</p>');
  }
  function load() {
    const host = install();
    if (!host) return Promise.resolve();
    if (pending) return pending;
    pending = Promise.resolve().then(() => api('/api/rubin-originals/status')).then(data => render(data, host)).catch(() => {
      host.innerHTML = '<h2 id="rubin-originals-heading">Full-size Rubin originals</h2><p class="muted" role="status">Could not check saved Rubin originals. Use Refresh to try again. Existing downloads and cached maps remain available.</p>';
    }).finally(() => { pending = null; });
    return pending;
  }
  return {install, load, render};
})();
