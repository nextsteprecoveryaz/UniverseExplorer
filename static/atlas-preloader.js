'use strict';
(function () {
  function create({A, origin, parent}) {
    let sky = null, survey = null, serial = 0;
    async function receive(event) {
      const p = event.data;
      if (event.source !== parent || event.origin !== origin || p?.type !== 'universe-atlas-warm' ||
          typeof p.survey !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,100}$/.test(p.survey) ||
          ![p.ra, p.dec, p.fov, p.roll].every(Number.isFinite) || Math.abs(p.dec) > 90 || p.fov <= 0 || p.fov > 360) return false;
      const request = ++serial;
      await A.init;
      if (request !== serial) return false;
      const url = origin + '/api/atlas/surveys/' + p.survey;
      if (!sky) {
        // Publisher metadata decides tile size and maximum order, just as in
        // Explore. A child browsing context makes the renderer disposable.
        sky = A.aladin('#atlas-warm-sky', {survey: url, target: `${p.ra} ${p.dec}`, fov: p.fov,
          projection: 'TAN', showReticle: false, showStatusBar: false, showLayersControl: false,
          showGotoControl: false, showShareControl: false, showContextMenu: false});
        survey = p.survey;
      } else {
        if (survey !== p.survey) { sky.setImageSurvey(url); survey = p.survey; }
        sky.gotoRaDec(p.ra, p.dec); sky.setFoV(p.fov);
      }
      sky.setRotation(p.roll);
      return true;
    }
    return {receive};
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {create};
  else {
    const loader = create({A: globalThis.A, origin: location.origin, parent: window.parent});
    window.addEventListener('message', event => { loader.receive(event).catch(() => {}); });
  }
})();
