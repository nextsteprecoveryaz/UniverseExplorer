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
    const vr=document.createElement('button');vr.id='open-vr';vr.className='nav-item';vr.textContent='◉ VR observatory ↗';
    vr.onclick=()=>{const view=currentField();if(typeof pauseTourNarration==='function')pauseTourNarration();document.querySelector('#object-research-audio')?.pause();stopObjectVideo();globalThis.LibraryUI?.pauseAudio();window.open('/vr?'+new URLSearchParams({survey:view.survey,ra:view.ra,dec:view.dec,fov:view.fov}),'universe-vr');};
    document.querySelector('#workspace-tools-explore').append(vr);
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
    host.innerHTML=`<p><strong>${esc(info.name)}</strong></p><dl><dt>Observation dates</dt><dd>${start?esc(start+(end?' to '+end:'')):'Vary by field; dates are not supplied here.'}</dd><dt>Published map release</dt><dd>${esc(info.tile_release||'Not supplied by this map source')}</dd><dt>Metadata last retrieved</dt><dd>${esc(info.last_checked?date(info.last_checked):'Not checked on this PC')}</dd><dt>Access</dt><dd>${info.online?'Online, with local tile cache':'Cached images only'}${info.cached?' · source details saved':''}</dd></dl><a href="${esc(info.source_url)}" target="_blank" rel="noopener noreferrer">Source & credits ↗</a><p>${esc(info.note)}</p>`;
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
