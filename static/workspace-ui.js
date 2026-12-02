'use strict';
globalThis.WorkspaceUI={
  groups:[],sourceSerial:0,
  init(){
    const nav=document.querySelector('nav[aria-label="Workspace"]');
    const definitions=[['explore','◎','Explore',['telescope-live','compare']],['routes','⌁','Tours',[]],['library','▤','Library',['notebook','journeys','archive','downloads']],['lab','◈','Image lab',['sdss','jobs']],['research','✦','Research',['photometry','transits']]];
    for(const [id,icon,title,children] of definitions){
      const group=document.createElement('div');group.className='workspace-group';
      const primary=nav.querySelector(`[data-page="${id}"]`)||document.createElement('button');
      const badges=[...primary.querySelectorAll('[id]')];
      primary.className='nav-item workspace-primary';primary.dataset.page=id;primary.innerHTML=`<span>${icon}</span>${title}`;
      primary.append(...badges);
      const tools=document.createElement('div');tools.className='workspace-tools';tools.id='workspace-tools-'+id;
      for(const child of children){const button=nav.querySelector(`[data-page="${child}"]`);if(button)tools.append(button);}
      if(tools.children.length){primary.setAttribute('aria-controls',tools.id);primary.setAttribute('aria-expanded','false');}
      primary.onclick=()=>showPage(id);group.append(primary,tools);nav.append(group);this.groups.push({id,children,primary,tools});
    }
    this.installVRDesktopGuide();
    this.installGaiaReleaseLink();
    const lens=document.createElement('section');lens.id='workspace-lenses';lens.setAttribute('aria-label','Current sky survey');
    const sidebar=document.querySelector('.sidebar'),start=sidebar.querySelector('.sidebar-divider'),end=sidebar.querySelector('.sidebar-footer');
    if(start){let node=start;while(node&&node!==end){const next=node.nextSibling;lens.append(node);node=next;}sidebar.insertBefore(lens,end);}
    const stretch=document.querySelector('#sky-stretch');if(stretch){stretch.hidden=true;document.querySelector('label[for="sky-stretch"]')?.setAttribute('hidden','');}
    const adjust=document.createElement('button');adjust.className='button';adjust.textContent='Display adjustments';adjust.onclick=()=>{showPage('explore');explorePixelMapping.controller?.setOpen(true);};
    document.querySelector('#capture-button').before(adjust);
    const source=document.createElement('details');source.id='survey-source-info';source.innerHTML='<summary>Source & freshness</summary><div id="survey-source-summary" class="small muted">Choose a survey to see its source.</div><button class="text-button" id="survey-source-check">Check map source</button>';
    document.querySelector('#survey-description').after(source);
    source.addEventListener('toggle',()=>{if(source.open)this.surveyChanged();});
    document.querySelector('#survey-source-check').onclick=()=>this.checkSource();
    const duplicate=document.querySelector('#open-routes');if(duplicate)duplicate.hidden=true;
    document.querySelector('#update-images').onclick=()=>this.updateMenu();
    this.installLayouts();this.pageChanged(state.page);this.surveyChanged();
  },
  installGaiaReleaseLink(){
    const host=document.querySelector('#workspace-tools-explore');if(!host)return;
    const link=document.querySelector('#open-gaia-release')||document.createElement('a');
    link.id='open-gaia-release';link.className='nav-item';link.href='/release-image.html?id=gaia-dr4';
    link.target='_blank';link.rel='noopener noreferrer';link.textContent='Gaia DR4 · full image ↗';
    host.append(link);
  },
  installVRDesktopGuide(){
    const host=document.querySelector('#workspace-tools-explore');if(!host)return;
    const button=document.querySelector('#open-vr')||document.createElement('button');
    button.id='open-vr';button.type='button';button.className='nav-item';button.textContent='◉ VR big screen';
    button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','vr-desktop-guide');
    button.onclick=()=>this.openVRDesktopGuide();host.append(button);
    const url=new URL(location.href);
    if(url.searchParams.get('vr')==='desktop'){
      url.searchParams.delete('vr');
      history.replaceState(history.state,'',url.pathname+url.search+url.hash);
      this.openVRDesktopGuide();
    }
  },
  openVRDesktopGuide(){
    let guide=document.querySelector('#vr-desktop-guide');
    if(!guide){
      guide=document.createElement('dialog');guide.id='vr-desktop-guide';
      guide.setAttribute('aria-labelledby','vr-desktop-title');
      guide.innerHTML=`<div class="modal-header"><h2 id="vr-desktop-title">Your whole app on a VR big screen</h2><button type="button" class="icon-button" data-vr-desktop="close" aria-label="Close VR setup">×</button></div>
        <p class="vr-desktop-intro">Use this same browser window in your headset, with its sidebar, map, object cards, videos, and tours.</p>
        <ol class="vr-desktop-steps">
          <li><strong>Connect Quest Link.</strong> Connect the headset to this PC through Link or Air Link, then start SteamVR.</li>
          <li><strong>Open Desktop in the SteamVR dashboard.</strong> Press the left controller’s Menu button, then select the desktop or browser window showing Universe Explorer.</li>
          <li><strong>Choose Theater Screen.</strong> Use the control below the desktop view to put it on a large virtual screen.</li>
          <li><strong>Point and click the screen.</strong> This activates the laser mouse and the screen controls. Resize and reposition it (look under Additional Options if needed), then use the app normally.</li>
        </ol>
        <p class="small muted">Trigger: click, or hold and drag the sky. Thumbstick: scroll over the map to zoom, or over a card to scroll it. Click the thumbstick to right-click. Your mouse and keyboard also work. Fullscreen below fills the browser with the entire app; SteamVR controls the virtual screen’s size.</p>
        <div class="vr-desktop-actions"><button type="button" class="button primary" data-vr-desktop="fullscreen">Fullscreen whole app</button><button type="button" class="button" data-vr-desktop="done">Back to my app</button></div>
        <p class="small muted vr-desktop-status" data-vr-desktop="status" role="status"></p>
        <a class="small" href="https://steamcommunity.com/games/250820/announcements/detail/3814047346171316603" target="_blank" rel="noopener noreferrer">Valve’s Theater Screen instructions ↗</a>`;
      document.body.append(guide);
      const close=()=>guide.close();
      guide.querySelector('[data-vr-desktop="close"]').onclick=close;
      guide.querySelector('[data-vr-desktop="done"]').onclick=close;
      // This guide is separate from #modal, whose normal workflow pauses tours.
      guide.addEventListener('keydown',event=>event.stopPropagation());
      guide.addEventListener('close',()=>document.querySelector('#open-vr')?.focus({preventScroll:true}));
      guide.querySelector('[data-vr-desktop="fullscreen"]').onclick=async()=>{
        const button=guide.querySelector('[data-vr-desktop="fullscreen"]'),status=guide.querySelector('[data-vr-desktop="status"]');
        if(button.disabled)return;button.disabled=true;status.textContent='';
        try{
          if(!document.documentElement.requestFullscreen)throw Error('Fullscreen is unavailable');
          if(document.fullscreenElement!==document.documentElement)await document.documentElement.requestFullscreen();
          guide.close();
        }catch{status.textContent='Use your browser’s fullscreen command (F11), then select this window in SteamVR. Your app is ready to use as it is.';}
        finally{button.disabled=false;}
      };
    }
    if(!guide.open)guide.showModal();
    return guide;
  },
  pageChanged(page){
    if(page==='explore')this.surveyChanged();
    for(const group of this.groups){const active=group.id===page||group.children.includes(page);group.tools.hidden=!active;group.primary.classList.toggle('active',active);if(group.primary.hasAttribute('aria-expanded'))group.primary.setAttribute('aria-expanded',String(active));}
    const lenses=document.querySelector('#workspace-lenses');if(lenses)lenses.hidden=page!=='explore';
    const nearby=document.querySelector('.navigation-launcher');if(nearby)nearby.hidden=page!=='explore';
  },
  installLayouts(){
    const menu=document.querySelector('#map-panel-menu');
    const presets=document.createElement('div');presets.className='layout-presets';presets.innerHTML='<span class="small muted">Layouts</span><button data-layout="explore">Explore</button><button data-layout="listen">Listen</button><button data-layout="research">Research</button>';
    menu.querySelector('#map-panel-options').before(presets);
    presets.querySelectorAll('button').forEach(button=>button.onclick=()=>this.setLayout(button.dataset.layout));
    const restore=document.createElement('button');restore.id='destinations-restore';restore.className='button';restore.textContent='↑ Destinations';restore.setAttribute('aria-label','Restore destination shortcuts');
    restore.onclick=()=>{setMapPanel('destinations',false);document.querySelector('#destination-search')?.focus();};
    document.querySelector('#explore-page').append(restore);
    const sync=()=>{restore.hidden=!mapPanelHidden('destinations')||typeof flight!=='undefined'&&flight.active||tourSurveyActive();};
    new MutationObserver(sync).observe(document.querySelector('.destination-dock'),{attributes:true,attributeFilter:['class','hidden']});
    new MutationObserver(sync).observe(document.querySelector('#explore-page'),{attributes:true,attributeFilter:['class']});sync();
  },
  setLayout(name){
    const layouts={explore:['intro','image-index','live','nearby','flight'],listen:['sidebar','mapping','image-controls','image-index','live','nearby','flight','intro','destinations'],research:['intro','image-index','live','nearby']};
    mapPanelUI.layout={minimized:layouts[name]||[],beforeClear:null};saveMapLayout();applyMapLayout();closeMapPanelMenu();
    document.querySelector('#map-panels-toggle')?.focus({preventScroll:true});
    toast(name==='listen'?'Listen layout · stories and playback stay active.':'Layout applied. Use Panels to customize it.');
  },
  async surveyChanged(){
    const host=document.querySelector('#survey-source-summary');if(!host||!state.survey)return;
    const serial=++this.sourceSerial,id=state.survey;
    try{const info=await api('/api/workspace/surveys/'+encodeURIComponent(id));if(serial!==this.sourceSerial)return;this.renderSource(info,host);}
    catch(error){if(serial===this.sourceSerial)host.textContent='Source details unavailable. '+error.message;}
  },
  renderSource(info,host){
    const mjd=value=>value!==null&&value!==''&&Number.isFinite(Number(value))?new Date((Number(value)-40587)*86400000).toISOString().slice(0,10):null;
    const start=mjd(info.observation_start),end=mjd(info.observation_end);
    const numeric=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))?Number(value):null;
    const scale=numeric(info.pixel_scale_degrees),order=numeric(info.max_order),width=numeric(info.hips_tile_width);
    const hasScale=scale!==null&&scale>0&&scale<=180;
    const formatSampling=value=>{const arcseconds=value*3600;return(arcseconds<.001?arcseconds.toExponential(2):arcseconds.toLocaleString(undefined,{maximumSignificantDigits:4}))+' arcsec/pixel';};
    const sampling=hasScale?formatSampling(scale):null;
    const approximate=info.pixel_scale_source==='healpix';
    const reported=numeric(info.hips_pixel_scale);
    const differs=hasScale&&approximate&&reported!==null&&reported>0&&reported<=180&&Math.abs(reported/scale-1)>.01;
    const rows=[];
    if(hasScale)rows.push(`<dt>${approximate?'Approximate finest tile sampling':'Pixel sampling reported by source'}</dt><dd>${esc(sampling)}${approximate?' · estimated from HiPS order and tile width':' · tile geometry unavailable'}</dd>`);
    if(differs)rows.push(`<dt>Pixel sampling reported by source</dt><dd>${esc(formatSampling(reported))} · published pixel scale does not match the declared tile layout.</dd>`);
    if(Number.isInteger(order)&&order>=0&&order<=29)rows.push(`<dt>Maximum HiPS order</dt><dd>${order}</dd>`);
    if(Number.isInteger(width)&&width>0&&width<=65536&&(width&(width-1))===0)rows.push(`<dt>Native tile size</dt><dd>${width} × ${width} pixels</dd>`);
    if(typeof info.hips_tile_format==='string'&&/^(?:jpeg|png|fits|tsv|webp)(?: (?:jpeg|png|fits|tsv|webp))*$/.test(info.hips_tile_format)&&info.hips_tile_format.length<=128)rows.push(`<dt>Available tile formats</dt><dd>${esc(info.hips_tile_format.toUpperCase())}</dd>`);
    host.innerHTML=`<p><strong>${esc(info.name)}</strong></p><dl><dt>Observation dates</dt><dd>${start?esc(start+(end?' to '+end:'')):'Vary by field; dates are not supplied here.'}</dd><dt>Published map release</dt><dd>${esc(info.tile_release||'Not supplied by this map source')}</dd><dt>Metadata last retrieved</dt><dd>${esc(info.last_checked?date(info.last_checked):'Not checked on this PC')}</dd><dt>Access</dt><dd>${info.local?'Local sky map':info.online?'Online, with local tile cache':'Cached images only'}${info.cached?' · source details saved':''}</dd>${rows.join('')}</dl>${hasScale?'':'<p>Native pixel sampling is not available in the cached source metadata.</p>'}<p>Native HiPS tiles are served without app downsampling; zoom selects the tile level. Pixel sampling is not telescope resolving power.</p><a href="${esc(info.source_url)}" target="_blank" rel="noopener noreferrer">Source & credits ↗</a><p>${esc(info.note)}</p>`;
  },
  async checkSource(){
    const button=document.querySelector('#survey-source-check');await busy(button,'Checking…',async()=>{await jsonPost('/api/workspace/surveys/'+encodeURIComponent(state.survey)+'/check',{});await this.surveyChanged();toast('Current map source checked. Observation dates are unchanged.');});
  },
  updateMenu(){
    modal('Updates & image sources','<p>Choose which collection to check. A newly published map is separate from a telescope observation record.</p><div class="update-options"><button class="button primary" id="update-catalogs">Update Hubble/Webb catalogs</button><p class="small muted">Refresh public MAST records since 2022 and the NASA Webb gallery.</p><button class="button" id="update-current-map">Check current map source</button><p class="small muted">Refresh the selected survey’s published metadata. Downloaded tiles refresh as you revisit them online.</p><a class="button" href="https://rubinobservatory.org/gallery/image-releases" target="_blank" rel="noopener noreferrer">Rubin image releases ↗</a><button class="button" id="update-downloads">Manage downloads & cache</button></div>');
    document.querySelector('#update-catalogs').onclick=()=>{closeModal();updateImageCollections().catch(failure);};
    document.querySelector('#update-current-map').onclick=()=>{closeModal();showPage('explore');document.querySelector('#survey-source-info').open=true;this.checkSource();};
    document.querySelector('#update-downloads').onclick=()=>{closeModal();showPage('downloads');};
  }
};
