'use strict';
(function(root) {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const positive = value => Number.isFinite(value) && value > 0;
  class ImageViewport {
    constructor(width, height, viewportWidth, viewportHeight) {
      if (![width,height,viewportWidth,viewportHeight].every(positive)) throw Error('Image and viewport dimensions must be positive.');
      Object.assign(this, {width,height,viewportWidth,viewportHeight,scale:1,scrollX:0,scrollY:0,fitLocked:true}); this.fit();
    }
    get fitScale() { return Math.min(1,this.viewportWidth/this.width,this.viewportHeight/this.height); }
    layout() {
      const width=this.width*this.scale,height=this.height*this.scale;
      const stageWidth=Math.max(width,this.viewportWidth),stageHeight=Math.max(height,this.viewportHeight);
      return {width,height,stageWidth,stageHeight,left:(stageWidth-width)/2,top:(stageHeight-height)/2};
    }
    scrollTo(x,y) {
      const box=this.layout();
      this.scrollX=clamp(Number.isFinite(x)?x:0,0,box.stageWidth-this.viewportWidth);
      this.scrollY=clamp(Number.isFinite(y)?y:0,0,box.stageHeight-this.viewportHeight);
    }
    imagePoint(x,y) { const box=this.layout(); return {x:(this.scrollX+x-box.left)/this.scale,y:(this.scrollY+y-box.top)/this.scale}; }
    zoomTo(scale,x=this.viewportWidth/2,y=this.viewportHeight/2) {
      if (!positive(scale)) return;
      const point=this.imagePoint(x,y);this.scale=clamp(scale,this.fitScale,4);this.fitLocked=false;
      const box=this.layout();this.scrollTo(point.x*this.scale+box.left-x,point.y*this.scale+box.top-y);
    }
    zoomBy(factor,x,y) { if (positive(factor)) this.zoomTo(this.scale*factor,x,y); }
    fit() { this.scale=this.fitScale;this.scrollX=this.scrollY=0;this.fitLocked=true; }
    native() { this.zoomTo(1); }
    resize(width,height) {
      if (![width,height].every(positive)) return;
      const point=this.imagePoint(this.viewportWidth/2,this.viewportHeight/2);
      this.viewportWidth=width;this.viewportHeight=height;
      if (this.fitLocked) {this.fit();return;}
      this.scale=clamp(this.scale,this.fitScale,4);const box=this.layout();
      this.scrollTo(point.x*this.scale+box.left-width/2,point.y*this.scale+box.top-height/2);
    }
  }
  // Presentation changes never replace, decode, crop, or request another asset.
  function applyImageView(model,viewport,stage,image) {
    const box=model.layout();
    stage.style.width=box.stageWidth+'px';stage.style.height=box.stageHeight+'px';
    image.style.width=box.width+'px';image.style.height=box.height+'px';image.style.left=box.left+'px';image.style.top=box.top+'px';
    viewport.scrollLeft=model.scrollX;viewport.scrollTop=model.scrollY;
    return box;
  }
  const RELEASE_IDS=new Set(['gaia-dr4']);
  const releaseId = search => {const requested=new URLSearchParams(search).get('id');return RELEASE_IDS.has(requested)?requested:'gaia-dr4';};
  function originalURL(value,id,origin) {
    const url=new URL(value,origin);
    if(url.origin!==origin||url.pathname!=='/api/releases/'+id+'/original'||url.search||url.hash) throw Error('The release did not provide an approved original image.');
    return url.href;
  }
  const exports={ImageViewport,applyImageView,releaseId,originalURL};
  if(typeof module!=='undefined'&&module.exports)module.exports=exports;
  root.ReleaseImageMath=exports;
  if(typeof document==='undefined')return;

  const $=id=>document.getElementById(id),viewport=$('image-viewport'),stage=$('image-stage'),image=$('release-original');
  const id=releaseId(location.search);let model=null,drag=null,generation=0,request=null;
  const controls=['image-fit','image-zoom-out','image-zoom-in','image-native'];
  const number=value=>Number(value).toLocaleString();
  const size=value=>value>=1e9?(value/1e9).toFixed(2)+' GB':value>=1e6?(value/1e6).toFixed(1)+' MB':number(value)+' bytes';
  function render() {
    if(!model)return;applyImageView(model,viewport,stage,image);
    $('image-zoom').textContent=(model.scale*100).toLocaleString(undefined,{maximumFractionDigits:1})+'%';
    $('image-zoom-out').disabled=model.scale<=model.fitScale+1e-10;
    $('image-zoom-in').disabled=model.scale>=4-1e-10;
    $('image-state').textContent=Math.abs(model.scale-1)<1e-10?'1:1 · one original pixel per CSS pixel':model.fitLocked?'Whole original · fit to window':'Original image · display zoom';
  }
  function failure(error,serial) {
    if(serial!==generation||error.name==='AbortError')return;
    model=null;controls.forEach(key=>$(key).disabled=true);stage.hidden=true;
    viewport.setAttribute('aria-busy','false');$('image-loading').hidden=true;$('image-error').hidden=false;
    $('image-error-message').textContent=error.message||'The original image could not load. Check the local app connection, then retry.';
    $('image-state').textContent='Original unavailable · retry when ready';
  }
  function syncScroll() {if(model)model.scrollTo(viewport.scrollLeft,viewport.scrollTop);}
  async function load() {
    const serial=++generation;request?.abort();request=new AbortController();
    model=null;drag=null;viewport.classList.remove('dragging');image.onload=image.onerror=null;image.removeAttribute('src');
    controls.forEach(key=>$(key).disabled=true);stage.hidden=true;viewport.setAttribute('aria-busy','true');
    $('image-loading').hidden=false;$('image-error').hidden=true;$('image-state').textContent='Loading full original…';
    try {
      const response=await fetch('/api/releases/'+id,{signal:request.signal});
      const release=await response.json();
      if(!response.ok)throw Error(typeof release.detail==='string'?release.detail:'The release information is unavailable.');
      if(serial!==generation)return;
      if(release.id!==id||![release.width,release.height].every(value=>Number.isInteger(value)&&value>0))throw Error('The release dimensions could not be verified.');
      const url=originalURL(release.original_url,id,location.origin);
      const title=release.title||'Gaia original sky image';document.title=title+' · Universe Explorer';$('release-title').textContent=title;image.alt=title+' — complete original released image';
      const details=[number(release.width)+' × '+number(release.height)+' pixels'];
      if(positive(release.bytes))details.push(size(release.bytes));
      if(release.release_date)details.push('Released '+String(release.release_date));
      $('release-meta').textContent=details.join(' · ');
      $('release-description').textContent=release.description||'Explore the publisher’s complete released image.';
      $('release-credit').textContent=release.credit?'Image credit: '+release.credit:'';
      const source=$('release-source');source.hidden=true;
      try {const external=new URL(release.source_url||release.publisher_url);if(external.protocol==='https:'){source.href=external.href;source.hidden=false;}} catch {}
      const download=$('image-download');download.href=url+'?download=true';download.textContent='Download original'+(positive(release.bytes)?' · '+size(release.bytes):'')+' ↗';download.hidden=false;
      $('image-loading-detail').textContent='Loading all '+number(release.width)+' × '+number(release.height)+' pixels'+(positive(release.bytes)?' ('+size(release.bytes)+')':'')+'. The first opening can take a while. Zooming reuses this original image.';
      image.onload=()=>{
        if(serial!==generation)return;
        if(image.naturalWidth!==release.width||image.naturalHeight!==release.height){failure(Error('The received image dimensions do not match this release. Retry to load the complete original.'),serial);return;}
        model=new ImageViewport(release.width,release.height,Math.max(1,viewport.clientWidth),Math.max(1,viewport.clientHeight));
        stage.hidden=false;$('image-loading').hidden=true;viewport.setAttribute('aria-busy','false');
        controls.forEach(key=>$(key).disabled=false);render();
      };
      image.onerror=()=>failure(Error('The full original could not finish loading. Keep Universe Explorer running and retry.'),serial);
      image.src=url;
    } catch(error) {failure(error,serial);}
  }
  $('image-fit').onclick=()=>{if(model){model.fit();render();}};
  $('image-native').onclick=()=>{if(model){syncScroll();model.native();render();}};
  $('image-zoom-in').onclick=()=>{if(model){syncScroll();model.zoomBy(1.5);render();}};
  $('image-zoom-out').onclick=()=>{if(model){syncScroll();model.zoomBy(1/1.5);render();}};
  $('image-retry').onclick=load;
  $('image-fullscreen').onclick=async()=>{
    try {if(document.fullscreenElement)await document.exitFullscreen();else await $('release-viewer').requestFullscreen();}
    catch {$('image-state').textContent='Fullscreen is unavailable in this browser.';}
  };
  document.addEventListener('fullscreenchange',()=>{$('image-fullscreen').textContent=document.fullscreenElement?'Exit fullscreen':'Fullscreen';$('image-fullscreen').setAttribute('aria-label',document.fullscreenElement?'Exit fullscreen':'Enter fullscreen');});
  viewport.addEventListener('scroll',syncScroll,{passive:true});
  viewport.addEventListener('wheel',event=>{
    if(!model)return;event.preventDefault();syncScroll();const rect=viewport.getBoundingClientRect();
    const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1);
    model.zoomBy(Math.exp(-clamp(delta,-100,100)*.003),event.clientX-rect.left,event.clientY-rect.top);render();
  },{passive:false});
  viewport.addEventListener('pointerdown',event=>{
    if(!model||event.button!==0)return;event.preventDefault();viewport.focus({preventScroll:true});syncScroll();
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,scrollX:model.scrollX,scrollY:model.scrollY};
    viewport.setPointerCapture(event.pointerId);viewport.classList.add('dragging');
  });
  viewport.addEventListener('pointermove',event=>{
    if(!model||!drag||drag.id!==event.pointerId)return;
    model.scrollTo(drag.scrollX+drag.x-event.clientX,drag.scrollY+drag.y-event.clientY);render();
  });
  const stopDrag=()=>{drag=null;viewport.classList.remove('dragging');};
  viewport.addEventListener('pointerup',stopDrag);viewport.addEventListener('pointercancel',stopDrag);viewport.addEventListener('lostpointercapture',stopDrag);window.addEventListener('blur',stopDrag);
  viewport.addEventListener('keydown',event=>{
    if(!model||document.activeElement!==viewport||event.ctrlKey||event.altKey||event.metaKey)return;
    const actions={'+':()=>model.zoomBy(1.5),'=':()=>model.zoomBy(1.5),'-':()=>model.zoomBy(1/1.5),'0':()=>model.fit(),'1':()=>model.native(),
      ArrowLeft:()=>model.scrollTo(model.scrollX-80,model.scrollY),ArrowRight:()=>model.scrollTo(model.scrollX+80,model.scrollY),ArrowUp:()=>model.scrollTo(model.scrollX,model.scrollY-80),ArrowDown:()=>model.scrollTo(model.scrollX,model.scrollY+80)};
    if(actions[event.key]){event.preventDefault();syncScroll();actions[event.key]();render();}
  });
  new ResizeObserver(()=>{if(model){syncScroll();model.resize(Math.max(1,viewport.clientWidth),Math.max(1,viewport.clientHeight));render();}}).observe(viewport);
  window.addEventListener('pagehide',()=>{generation++;request?.abort();image.onload=image.onerror=null;});
  load();
})(globalThis);
