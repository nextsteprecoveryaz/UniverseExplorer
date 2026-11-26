'use strict';
const TOUR_SKY_IDS=['optical','2mass','hydrogen','dust'];
let tourSkyChoice='saved';
try{const saved=localStorage.getItem('universe-tour-sky');if(saved==='saved'||TOUR_SKY_IDS.includes(saved))tourSkyChoice=saved;}catch{}
function tourSkySurveys(){return TOUR_SKY_IDS.map(id=>state.config?.surveys?.find(s=>s.id===id)).filter(Boolean);}
function tourSkyMode(){return tourSkyChoice;}
function tourSavedSurvey(id){return state.config?.surveys?.some(s=>s.id===id)&&!['webb-color','hubble-color','oxygen','sulfur'].includes(id)?id:'optical';}
function tourSkySurvey(view){
  if(tourSkyChoice!=='saved')return tourSkySurveys().some(s=>s.id===tourSkyChoice)?tourSkyChoice:'optical';
  if(!view&&typeof routePlayer!=='undefined'&&routePlayer.route&&state.page==='explore'&&!$('#route-player').hidden)view=routePlayer.route.kind==='recording'?routePlayer.lastView:routePlayer.route.stops?.[routePlayer.index];
  return tourSavedSurvey(view?.survey||state.survey||'optical');
}
function tourSurveyView(view){return {...view,survey:tourSkySurvey(view)};}
function tourSurveyRoute(route){
  const copy=structuredClone(route);
  copy.stops=(copy.stops||[]).map(tourSurveyView);copy.track=(copy.track||[]).map(tourSurveyView);
  if(copy.progress?.origin)copy.progress.origin=tourSurveyView(copy.progress.origin);
  return copy;
}
function tourSurveyActive(){return typeof routePlayer!=='undefined'&&Boolean(routePlayer.route)&&state.page==='explore'&&!$('#route-player').hidden;}
function syncTourSkyControls(){
  const current=tourSkyMode();
  for(const select of document.querySelectorAll('[data-tour-sky]')){
    select.innerHTML='<option value="saved">Use each stop’s saved survey</option>'+tourSkySurveys().map(s=>`<option value="${esc(s.id)}">${esc(s.name)} · entire tour</option>`).join('');select.value=current;
  }
}
function setTourSkySurvey(id){
  if(id!=='saved'&&!tourSkySurveys().some(s=>s.id===id))return false;
  const changed=tourSkyChoice!==id;tourSkyChoice=id;
  try{localStorage.setItem('universe-tour-sky',id);}catch{}
  syncTourSkyControls();
  if(changed&&tourSurveyActive())applyRouteSkySurvey();
  return true;
}
function clearTourImageOverlays(){
  for(const id of ['selected-science-image','research-mosaic','sdss-manga'])state.sky?.removeImageLayer(id);
  if(typeof cancelTourImageOverlays==='function')cancelTourImageOverlays();
}
function installTourLayerGuard(sky){
  // Native image decoding can finish after a tour starts and after a removal call.
  // This public event fires when the decoded layer is actually added to the sky.
  sky.addListener('AL:Layer.added',event=>{
    const layer=event.detail?.layer,key=layer?.layer;
    if(key&&(String(key).startsWith('science-trail-')||key==='science-overlay')){sky.removeImageLayer(key);return;}
    if(!tourSurveyActive())return;
    if(!key||layer===sky.getBaseImageLayer())return;
    if(key==='downloaded-tour-view'&&atlasUI.packLayer===layer)return;
    sky.removeImageLayer(key);
  });
}
function initTourSkyControls(){
  syncTourSkyControls();
  for(const select of document.querySelectorAll('[data-tour-sky]'))select.onchange=()=>setTourSkySurvey(select.value);
}
