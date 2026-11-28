import * as THREE from 'three';
import {VRSky} from './vr-sky.js';
import {skyVector,skyCoordinates,starPosition,localMedia,storyPages,clampField,controlAxes,FrameBudget} from './vr-math.js?v=vr-controls-2';
import {XRControllerInput} from './vr-input.js';
import {navigationStep} from './vr-navigation.js';
import {worldPose} from './vr-pose.js';

const $=id=>document.getElementById(id),quality={light:{size:384,scale:.7},balanced:{size:640,scale:1},high:{size:1024,scale:1.25}};
async function get(path){const response=await fetch(path,{signal:AbortSignal.timeout(90000)});if(!response.ok){let d=await response.json().catch(()=>({}));throw Error(d.detail||'The local observatory could not load this item.');}return response.json();}
const status=text=>{$('view-status').textContent=text;};
const error=e=>{if(e.name==='AbortError')return;status(e.message||String(e));console.error(e);};
const app={config:null,stops:[],index:0,stop:null,mode:'sky',survey:null,serial:0,labels:false,window:true,page:0,story:[],session:null,xrFrames:0,disposed:false,transition:false,stars:[],selectedStar:null,autoTimer:null,audioGeneration:0};
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(65,1,.03,500),rig=new THREE.Group();
camera.position.set(0,1.6,0);rig.add(camera);scene.add(rig);
const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setClearColor(0x03080e);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;renderer.xr.enabled=true;
// Use the standard XR framebuffer: projection layers can stall PC headset
// presentation before the first frame on some browser/OpenXR combinations.
renderer.xr.preferWebGLLayer=true;
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));$('vr-canvas').append(renderer.domElement);renderer.domElement.tabIndex=0;renderer.domElement.setAttribute('aria-label','VR observatory preview. Drag to look around.');
let windowTexture=null;
const sky=new VRSky({THREE,host:$('vr-capture-host'),resolution:640,onStatus:message=>{status(message);drawPanel();},onDetail:detail=>{windowTexture?.dispose();windowTexture=detail?.texture.clone()||null;if(windowTexture)windowTexture.needsUpdate=true;imageMaterial.map=windowTexture;imageMaterial.color.set(detail?0xffffff:0x0a1820);imageMaterial.needsUpdate=true;}});
scene.add(sky.group);
const starsGroup=new THREE.Group();starsGroup.visible=false;starsGroup.position.y=1.6;scene.add(starsGroup);
const starCanvas=document.createElement('canvas');starCanvas.width=starCanvas.height=64;const starContext=starCanvas.getContext('2d'),starGlow=starContext.createRadialGradient(32,32,1,32,32,31);starGlow.addColorStop(0,'rgba(255,255,255,1)');starGlow.addColorStop(.22,'rgba(255,255,255,.95)');starGlow.addColorStop(.5,'rgba(255,255,255,.3)');starGlow.addColorStop(1,'rgba(255,255,255,0)');starContext.fillStyle=starGlow;starContext.fillRect(0,0,64,64);const starTexture=new THREE.CanvasTexture(starCanvas);
const markers=new THREE.Group();scene.add(markers);
const ui=new THREE.Group();scene.add(ui);
const panelCanvas=document.createElement('canvas');panelCanvas.width=1024;panelCanvas.height=1220;
const panelContext=panelCanvas.getContext('2d'),panelTexture=new THREE.CanvasTexture(panelCanvas);panelTexture.colorSpace=THREE.SRGBColorSpace;
const panel=new THREE.Mesh(new THREE.PlaneGeometry(1.35,1.608),new THREE.MeshBasicMaterial({map:panelTexture,transparent:true,depthTest:false}));panel.position.set(.79,0,0);panel.renderOrder=20;ui.add(panel);
const imageMaterial=new THREE.MeshBasicMaterial({color:0x0a1820,depthTest:false});
const imageWindow=new THREE.Mesh(new THREE.PlaneGeometry(1.35,1.35),imageMaterial);imageWindow.position.set(-.72,0,0);imageWindow.renderOrder=19;ui.add(imageWindow);
const titleCanvas=document.createElement('canvas');titleCanvas.width=1024;titleCanvas.height=130;
const titleTexture=new THREE.CanvasTexture(titleCanvas);titleTexture.colorSpace=THREE.SRGBColorSpace;
const imageTitle=new THREE.Mesh(new THREE.PlaneGeometry(1.35,.17),new THREE.MeshBasicMaterial({map:titleTexture,transparent:true,depthTest:false}));imageTitle.position.set(-.72,-.77,0);imageTitle.renderOrder=20;ui.add(imageTitle);
const fade=new THREE.Mesh(new THREE.SphereGeometry(.15,16,12),new THREE.MeshBasicMaterial({color:0x000000,side:THREE.BackSide,transparent:true,opacity:0,depthTest:false,depthWrite:false}));fade.renderOrder=9999;scene.add(fade);
const raycaster=new THREE.Raycaster(),buttons=[],budget=new FrameBudget();
const audio=$('vr-audio');let previousFrame=0,turnArmed=true,drag=null,desktopYaw=0,desktopPitch=0,lastNavigationPanel=0,lastControllerStatus='';

function activeCamera(){return renderer.xr.isPresenting?renderer.xr.getCamera():camera;}
function headPose(){rig.updateMatrixWorld(true);return worldPose(camera,renderer.xr);}
function anchorUI(){const {position,quaternion}=headPose();ui.quaternion.copy(quaternion);ui.position.copy(position).add(new THREE.Vector3(0,-.14,-2.8).applyQuaternion(quaternion));}
function syncPose(){rig.updateMatrixWorld(true);if(renderer.xr.isPresenting)renderer.xr.updateCamera(camera);}
function face(ra,dec){const dir=new THREE.Vector3(...skyVector(ra,dec)),current=headPose().direction;const q=new THREE.Quaternion().setFromUnitVectors(current.normalize(),dir);rig.quaternion.premultiply(q);syncPose();anchorUI();}
function resize(){if(renderer.xr.isPresenting)return;const box=$('vr-canvas').getBoundingClientRect();if(box.width<1||box.height<1)return;renderer.setSize(box.width,box.height,false);camera.aspect=box.width/box.height;camera.updateProjectionMatrix();}
new ResizeObserver(resize).observe($('vr-canvas'));

function wrap(ctx,text,x,y,width,lineHeight,maxLines=50){const words=String(text).split(/\s+/);let line='',lines=0;for(const word of words){const next=line?line+' '+word:word;if(ctx.measureText(next).width>width&&line){ctx.fillText(line,x,y);y+=lineHeight;lines++;line=word;if(lines>=maxLines)return y;}else line=next;}if(line)ctx.fillText(line,x,y);return y+lineHeight;}
function drawPanel(){
  const ctx=panelContext;ctx.clearRect(0,0,1024,1220);ctx.fillStyle='rgba(11,27,38,.96)';ctx.fillRect(0,0,1024,1220);
  ctx.fillStyle='#9bdfd1';ctx.font='22px sans-serif';ctx.fillText(app.mode==='stars'?'GAIA · MEASURED STAR POSITIONS':'UNIVERSE EXPLORER · SAVED STORIES',36,48);
  ctx.fillStyle='#e3eff2';ctx.font='bold 39px sans-serif';let y=wrap(ctx,app.stop?.title||'Your VR observatory',36,108,950,45,2);
  ctx.fillStyle='#a9c5d0';ctx.font='27px sans-serif';const pages=app.story.length?app.story:storyPages('Choose a destination on your desktop, or select a marker. Your saved stories and ElevenLabs recordings are reused.');
  wrap(ctx,pages[Math.min(app.page,pages.length-1)],36,y+18,950,38,12);
  ctx.fillStyle='#8cd7c6';ctx.font='22px sans-serif';ctx.fillText(`Story ${app.page+1} / ${pages.length} · ${app.stops.length?'Stop '+(app.index+1)+' / '+app.stops.length:'Free exploration'}`,36,644);
  ctx.fillStyle='#aac1cc';ctx.font='21px sans-serif';wrap(ctx,$('story-status').textContent,36,679,950,28,2);
  buttons.length=0;
  const choices=app.mode==='stars'?[['Load stars','load-stars'],['Approach star','approach-star'],['Sun / home','star-home'],['Story ‹','page-prev'],['Story ›','page-next'],['Sky mode','sky-mode'],['Inspect star','star-info'],['Controls here','anchor'],[app.session?'Exit VR':'Center view','exit']]:[['Previous','previous'],[audio.paused?'Listen':'Pause','audio'],['Next','next'],['Zoom in +','zoom-in'],['Zoom out −','zoom-out'],['Look here','look-here'],['Story ‹','page-prev'],['Story ›','page-next'],[app.labels?'Hide markers':'Show markers','labels'],[app.window?'Hide window':'Show window','window'],['Controls here','anchor'],[app.session?'Exit VR':'Center target','exit']];
  choices.forEach(([label,action],i)=>{const x=28+(i%3)*330,y=756+Math.floor(i/3)*91;ctx.fillStyle='#244653';ctx.fillRect(x,y,308,72);ctx.fillStyle='#e2f2f0';ctx.font='25px sans-serif';ctx.fillText(label,x+15,y+44);buttons.push({x,y,width:308,height:72,action});});
  ctx.fillStyle='#b8d9df';ctx.font='21px sans-serif';ctx.fillText(app.mode==='sky'?'Left stick: steer sky · Right ↑/↓: zoom · Right ←/→: turn':'Left stick: move · Right ↑/↓: rise/lower · Right ←/→: turn',28,1147);ctx.fillText($('controller-status')?.textContent||'Trigger: choose · Grip: bring controls here',28,1185);
  panelTexture.needsUpdate=true;
  const tc=titleCanvas.getContext('2d');tc.clearRect(0,0,1024,130);tc.fillStyle='#10202be8';tc.fillRect(0,0,1024,130);tc.fillStyle='#c7e3e9';tc.font='27px sans-serif';wrap(tc,app.mode==='sky'?`TELESCOPE WINDOW · ${Number($('vr-field').value).toFixed(2)}° field · magnified`:'Gaia DR3 · 1 room meter = 5 parsecs',24,40,975,34,1);tc.font='22px sans-serif';wrap(tc,$('vr-credit').textContent,24,84,975,26,2);titleTexture.needsUpdate=true;
  imageWindow.visible=app.window&&app.mode==='sky'&&Boolean(sky.detailTexture);imageTitle.visible=imageWindow.visible;
}
function pauseAudio(){app.audioGeneration++;clearTimeout(app.autoTimer);audio.pause();}
function stopAudio(){pauseAudio();audio.removeAttribute('src');audio.load();audio.hidden=true;}
function showStory(stop){
  app.stop=stop;app.page=0;app.story=storyPages(stop.story);$('story-title').textContent=stop.title;
  $('story-text').textContent=stop.story||app.story[0];$('story-status').textContent=stop.audio_url?'Saved narration · replay without generation':stop.story_status==='saved'?'Story saved · create narration in the desktop object card':stop.story?'Object information · no saved narration':'No narration is saved for this field.';
  $('story-sources').replaceChildren();for(const source of stop.sources||[]){try{const u=new URL(source.url);if(!['http:','https:'].includes(u.protocol))continue;const a=document.createElement('a');a.href=u.href;a.textContent=source.title||u.hostname;a.target='_blank';a.rel='noopener noreferrer';$('story-sources').append(a);}catch{}}
  const url=localMedia(stop.audio_url,location.href);if(url){audio.src=url;audio.hidden=false;}drawPanel();
}
async function playAudio(){if(!audio.getAttribute('src')){status('No saved recording. Create narration in the desktop object card first.');return;}if(!audio.paused){audio.pause();return;}try{await audio.play();}catch{status('Press the saved audio player or Listen again to allow playback.');}}
audio.addEventListener('play',drawPanel);audio.addEventListener('pause',drawPanel);audio.addEventListener('error',()=>{if(audio.getAttribute('src')){status('The saved recording could not play. The story remains available.');drawPanel();}});
audio.addEventListener('ended',()=>{drawPanel();if($('auto-next').checked&&app.stops.length&&app.index<app.stops.length-1)app.autoTimer=setTimeout(()=>{if($('auto-next').checked&&!document.hidden&&(!app.session||app.session.visibilityState==='visible'))void visitIndex(app.index+1,true).catch(error);},1200);});
function fadeTo(value){app.fadeMotion?.resolve();return new Promise(resolve=>{if(app.disposed){resolve();return;}app.fadeMotion={from:fade.material.opacity,to:value,start:performance.now(),resolve};});}
function advanceFade(){const motion=app.fadeMotion;if(!motion)return;const t=Math.min(1,(performance.now()-motion.start)/180);fade.material.opacity=motion.from+(motion.to-motion.from)*t;if(t===1){app.fadeMotion=null;motion.resolve();}}
function beginNavigation(){app.serial++;clearTimeout(app.zoomTimer);app.pendingField=null;app.fadeMotion?.resolve();app.fadeMotion=null;fade.material.opacity=0;app.transition=false;return app.serial;}
async function moveInStars(move){if(app.mode!=='stars'||app.disposed)return;const serial=beginNavigation();await fadeTo(1);if(serial!==app.serial||app.disposed)return;move();await fadeTo(0);}
async function selectSurvey(id){
  const survey=app.config.surveys.find(s=>s.id===id);if(!survey)throw Error('This survey is not available.');if(app.survey===id)return;
  app.survey=id;$('vr-survey').value=id;refreshDestinations();sky.resolution=quality[$('vr-quality').value].size;
  app.skyCredit=`${survey.name} · ${survey.credit||'CDS / contributing surveys'} · Aladin / HiPS`;$('vr-credit').textContent=app.skyCredit;
  await sky.setSurvey({...survey,url:survey.local_url||'/api/atlas/surveys/'+id});drawPanel();
}
async function visit(stop,autoplay=false){
  const serial=beginNavigation();stopAudio();const audioGeneration=app.audioGeneration;app.mode='sky';app.lastSkyStop=stop;$('vr-mode').value='sky';syncMode();showStory(stop);app.transition=true;await fadeTo(1);if(serial!==app.serial)return;
  try{
    app.fieldTarget={ra:stop.ra,dec:stop.dec};face(stop.ra,stop.dec);$('vr-field').value=clampField(stop.fov);await fadeTo(0);if(serial!==app.serial)return;
    const survey=$('saved-surveys').checked?stop.survey:$('vr-survey').value;
    if(stop.story_survey&&stop.story_survey!==(survey||'optical')){stopAudio();$('story-status').textContent='This saved narration describes another survey. Enable each stop’s saved survey to listen.';drawPanel();}
    await selectSurvey(survey||'optical');if(serial!==app.serial)return;
    const field=await sky.focus(stop.ra,stop.dec,clampField(stop.fov));if(serial!==app.serial)return;
    status(field?.settled&&!field?.missingTiles?'Field ready. Point at the panel to listen or choose the next stop.':'Field displayed with some tiles unavailable. Use Reload imagery to try the source again.');drawPanel();
    const next=app.stops[app.index+1];if(next&&($('saved-surveys').checked?next.survey:app.survey)===app.survey)void sky.prefetch(next.ra,next.dec,clampField(next.fov)).catch(()=>{});
    if(autoplay&&audioGeneration===app.audioGeneration&&!document.hidden&&(!app.session||app.session.visibilityState==='visible')&&audio.getAttribute('src'))await playAudio();
  }catch(e){if(serial===app.serial)error(e);}finally{if(serial===app.serial){app.transition=false;await fadeTo(0);}}
}
async function visitIndex(index,autoplay=false){if(!app.stops.length)return;app.index=Math.max(0,Math.min(app.stops.length-1,index));await visit(app.stops[app.index],autoplay);}
async function visitDestination(id){const serial=beginNavigation();stopAudio();let stop;if(id.startsWith('field:'))stop=destinationRows().find(row=>row.id===id);else stop=await get('/api/vr/object?destination='+encodeURIComponent(id));if(serial!==app.serial||app.disposed||!stop)return;app.stops=[];app.index=0;await visit({...stop,survey:$('vr-survey').value});}
async function inspect(){if(app.mode!=='sky')return;const serial=beginNavigation(),pos=skyCoordinates(headPose().direction.toArray());app.fieldTarget=pos;$('vr-field').value=clampField($('vr-field').value);await sky.focus(pos.ra,pos.dec,Number($('vr-field').value));if(serial===app.serial)drawPanel();}
function fieldTarget(){return app.fieldTarget||sky.detailInfo||skyCoordinates(headPose().direction.toArray());}
function previewZoom(){
  if(!windowTexture||!sky.detailInfo)return;const target=fieldTarget(),info=sky.detailInfo;
  const same=skyVector(target.ra,target.dec).every((v,i)=>Math.abs(v-skyVector(info.ra,info.dec)[i])<1e-7);
  const ratio=same?Math.min(1,Math.tan(Number($('vr-field').value)*Math.PI/360)/Math.tan(info.fov[0]*Math.PI/360)):1;
  windowTexture.repeat.set(ratio,ratio);windowTexture.offset.set((1-ratio)/2,(1-ratio)/2);
}
function queueFieldRefinement(){
  const {ra,dec}=fieldTarget();app.pendingField={ra,dec,fov:clampField($('vr-field').value),serial:app.serial};
  clearTimeout(app.zoomTimer);app.zoomTimer=setTimeout(()=>void refineField(),220);
}
async function refineField(){
  if(app.refiningField||!app.pendingField||app.disposed||app.mode!=='sky')return;
  const target=app.pendingField;app.pendingField=null;if(target.serial!==app.serial)return;
  app.refiningField=true;
  try{await sky.focus(target.ra,target.dec,target.fov);if(target.serial===app.serial){previewZoom();drawPanel();}}
  catch(e){if(target.serial===app.serial)error(e);}
  finally{app.refiningField=false;if(app.pendingField&&!app.disposed)app.zoomTimer=setTimeout(()=>void refineField(),220);}
}
function changeZoom(factor){if(app.mode!=='sky'||app.transition)return;app.fieldTarget={ra:fieldTarget().ra,dec:fieldTarget().dec};$('vr-field').value=clampField(Number($('vr-field').value)*factor);app.window=true;previewZoom();queueFieldRefinement();drawPanel();}
async function reloadSky(){const serial=beginNavigation();app.survey=null;await selectSurvey($('vr-survey').value);if(serial===app.serial&&!app.disposed)await inspect();}
function destinationRows(){const survey=$('vr-survey').value,info=app.config.surveys.find(s=>s.id===survey);if(info?.explore_fields?.length)return info.explore_fields.map((field,i)=>({...field,id:'field:'+survey+':'+i,title:field.name||field.title,survey,story:field.description||info.description,sources:info.source_url?[{title:'Survey source',url:info.source_url}]:[]}));return survey.startsWith('sdss-')?(app.config.sdss_destinations||app.config.destinations):app.config.destinations||[];}
function refreshDestinations(){
  const q=$('vr-search').value.trim().toLowerCase(),rows=destinationRows().filter(d=>[d.name,d.title,d.research_name,d.type].join(' ').toLowerCase().includes(q));
  $('vr-destination').replaceChildren(...rows.map(d=>new Option(d.title||d.name,d.id)));$('visit').disabled=!rows.length;
}
function buildMarkers(){
  for(const obj of [...markers.children]){markers.remove(obj);obj.geometry?.dispose();obj.material?.dispose();}
  for(const d of app.config.destinations||[]){const mesh=new THREE.Mesh(new THREE.SphereGeometry(.25,6,4),new THREE.MeshBasicMaterial({color:0x9bded2,depthTest:false}));mesh.position.set(...skyVector(d.ra,d.dec)).multiplyScalar(98);mesh.userData.destination=d.id;mesh.renderOrder=5;markers.add(mesh);}markers.visible=app.labels&&app.mode==='sky';
}
function syncMode(){sky.group.visible=app.mode==='sky';starsGroup.visible=app.mode==='stars';markers.visible=app.labels&&app.mode==='sky';$('sky-options').hidden=app.mode!=='sky';$('star-options').hidden=app.mode!=='stars';$('vr-credit').textContent=app.mode==='stars'?'Gaia DR3 · ESA / Gaia / DPAC · epoch 2016.0 · enlarged display symbols':app.skyCredit||'CDS Aladin / HiPS';drawPanel();}
async function loadStars(){
  const serial=beginNavigation();status('Retrieving the Gaia neighborhood…');const data=await get('/api/research/stars?radius=25');if(serial!==app.serial||app.mode!=='stars'||app.disposed)return;
  for(const obj of [...starsGroup.children]){starsGroup.remove(obj);obj.geometry?.dispose();obj.material?.dispose();}
  app.stars=data.rows.filter(r=>Array.isArray(r.xyz_pc)&&r.xyz_pc.length===3&&r.xyz_pc.every(Number.isFinite));
  const positions=[],colors=[];for(const row of app.stars){positions.push(...starPosition(row.xyz_pc));const color=new THREE.Color(row.bp_rp==null?0xd3dfe8:row.bp_rp>1.6?0xeeb994:row.bp_rp<.7?0xb0d6fa:0xf1e6d6);colors.push(...color.toArray());}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const points=new THREE.Points(geometry,new THREE.PointsMaterial({size:.055,vertexColors:true,sizeAttenuation:true,map:starTexture,transparent:true,depthWrite:false,alphaTest:.03}));points.userData.stars=true;starsGroup.add(points);
  const sun=new THREE.Mesh(new THREE.SphereGeometry(.065,12,8),new THREE.MeshBasicMaterial({color:0xffd991}));sun.userData.sun=true;starsGroup.add(sun);
  placeHeadAt(starsGroup.position);anchorUI();showStory({title:'Gaia stellar neighborhood',story:`${app.stars.length.toLocaleString()} catalog stars within ${data.radius_pc} parsecs of the Sun. Point and trigger to inspect a star. Positions are inferred from Gaia DR3 parallaxes at epoch 2016.0. Stars are enlarged to make them visible; their displayed sizes do not represent their physical radii.`,sources:[],audio_url:null});
  status(`${app.stars.length.toLocaleString()} measured sources · ${data.stale?'saved fallback':'Gaia DR3'} · no invented star distances`);
}
function selectStar(row){stopAudio();app.selectedStar=row;$('star-approach').disabled=false;showStory({title:'Gaia DR3 '+row.source_id,story:`Estimated distance: ${Number(row.distance_pc).toFixed(3)} parsecs, with statistical uncertainty ${Number(row.distance_error_pc).toFixed(4)} parsecs. Catalog position at epoch 2016.0. The view uses inverse parallax, without stellar motion or systematic-error correction.`,sources:[{title:'Gaia source',url:row.source_url}],audio_url:null});}
function placeHeadAt(position){rig.position.add(position.clone().sub(headPose().position));syncPose();}
function approachStar(){if(!app.selectedStar){status('Point at a star and trigger to select it first.');return;}const p=new THREE.Vector3(...starPosition(app.selectedStar.xyz_pc)).add(starsGroup.position);const dir=headPose().direction;placeHeadAt(p.addScaledVector(dir,-.5));anchorUI();}
function action(name){
  if(name==='previous')void visitIndex(app.index-1).catch(error);if(name==='next')void visitIndex(app.index+1).catch(error);if(name==='audio')void playAudio();
  if(name==='page-prev')app.page=Math.max(0,app.page-1);if(name==='page-next')app.page=Math.max(0,Math.min(app.story.length-1,app.page+1));
  if(name==='labels'){app.labels=!app.labels;markers.visible=app.labels&&app.mode==='sky';$('labels').textContent=app.labels?'Hide markers':'Show markers';}
  if(name==='window')app.window=!app.window;if(name==='anchor')anchorUI();
  if(name==='zoom-in')changeZoom(1/1.5);if(name==='zoom-out')changeZoom(1.5);if(name==='look-here')void inspect().catch(error);
  if(name==='load-stars')$('load-stars').click();if(name==='star-home')$('star-home').click();if(name==='approach-star')$('star-approach').click();if(name==='star-info')status('Point at a star and press the trigger to inspect its catalog distance.');if(name==='sky-mode'){$('vr-mode').value='sky';$('vr-mode').dispatchEvent(new Event('change'));}
  if(name==='exit'){if(app.session)void app.session.end();else if(app.stop&&Number.isFinite(app.stop.ra))face(app.stop.ra,app.stop.dec);}
  drawPanel();
}
function intersect(ray){raycaster.ray.copy(ray);ui.updateMatrixWorld(true);const panelHit=raycaster.intersectObject(panel,false)[0];if(panelHit){const x=panelHit.uv.x*panelCanvas.width,y=(1-panelHit.uv.y)*panelCanvas.height;const b=buttons.find(b=>x>=b.x&&x<=b.x+b.width&&y>=b.y&&y<=b.y+b.height);return b?{action:b.action,distance:panelHit.distance}:null;}
  if(imageWindow.visible&&raycaster.intersectObject(imageWindow,false).length)return null;
  if(markers.visible){const hit=raycaster.intersectObjects(markers.children,false)[0];if(hit)return {destination:hit.object.userData.destination,distance:hit.distance};}
  if(starsGroup.visible){raycaster.params.Points.threshold=.07;const hit=raycaster.intersectObjects(starsGroup.children,false)[0];if(hit?.object.userData.stars)return {star:app.stars[hit.index],distance:hit.distance};}return null;
}
function pick(hit){if(!hit)return;if(hit.action)action(hit.action);if(hit.destination)void visitDestination(hit.destination).catch(error);if(hit.star)selectStar(hit.star);}
const input=new XRControllerInput({THREE,rig,onSelect:({controller})=>pick(intersect(controllerRay(controller))),onSqueeze:anchorUI});
const controls=input.controls;
function controllerRay(controller){const origin=controller.getWorldPosition(new THREE.Vector3()),direction=new THREE.Vector3(0,0,-1).applyQuaternion(controller.getWorldQuaternion(new THREE.Quaternion()));return new THREE.Ray(origin,direction);}
function handleSticks(dt){
  if(app.session?.visibilityState!=='visible'||app.transition)return;
  const left=input.sources.find(s=>s.handedness==='left'&&s.gamepad),right=input.sources.find(s=>s.handedness==='right'&&s.gamepad);
  const step=navigationStep({left:controlAxes(left),right:controlAxes(right),mode:app.mode,dt,field:Number($('vr-field').value),turnArmed});turnArmed=step.turnArmed;if(!step.active)return;
  const panScale=app.mode==='sky'?Math.min(1,step.field/30):1;
  const pose=headPose(),panRotation=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),-step.panX*panScale);
  if(step.panY)panRotation.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0).applyQuaternion(pose.quaternion),-step.panY*panScale));
  const rotation=panRotation.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),step.turn));
  rig.quaternion.premultiply(rotation);syncPose();rig.position.add(pose.position.clone().sub(headPose().position));
  if(app.mode==='stars'){
    const forward=pose.direction.clone();forward.y=0;if(forward.lengthSq()<.0001)forward.set(0,0,-1);forward.normalize();
    const rightward=new THREE.Vector3().crossVectors(forward,new THREE.Vector3(0,1,0));rig.position.addScaledVector(rightward,step.moveX).addScaledVector(forward,-step.moveZ);rig.position.y+=step.moveY;
  }else{
    if(step.panX||step.panY){const target=fieldTarget(),direction=new THREE.Vector3(...skyVector(target.ra,target.dec));direction.applyQuaternion(panRotation);app.fieldTarget=skyCoordinates(direction.toArray());}
    if(step.zoomFactor!==1){$('vr-field').value=step.field;app.window=true;}
    if(step.panX||step.panY||step.zoomFactor!==1){previewZoom();queueFieldRefinement();}
  }
  syncPose();anchorUI();if(performance.now()-lastNavigationPanel>150){lastNavigationPanel=performance.now();drawPanel();}
}
function updateControllerStatus(){
  const hands=input.sources.filter(s=>s.gamepad).map(s=>s.handedness==='left'?'Left':s.handedness==='right'?'Right':'Controller');
  const message=hands.length?hands.join(' + ')+' connected · Trigger: choose · Grip: controls':'Wake your controllers and close the SteamVR menu.';
  if(message===lastControllerStatus)return;lastControllerStatus=message;if($('controller-status'))$('controller-status').textContent=message;drawPanel();
}
const xrConnection={check:null,serial:0,pending:false,refreshQueued:false,slowTimer:null,supported:null,message:'Checking browser and headset…',bound:false};
function showXRConnection(message){
  if(message)xrConnection.message=message;if(app.disposed)return;
  const button=$('enter-vr');button.textContent=xrConnection.pending?'Starting VR…':app.session?'Exit VR':xrConnection.check?'Checking VR…':'Enter VR';
  button.disabled=xrConnection.pending||(!app.session&&(Boolean(xrConnection.check)||xrConnection.supported!==true));
  $('check-vr').disabled=xrConnection.pending||Boolean(xrConnection.check)||Boolean(app.session);
  $('vr-quality').disabled=xrConnection.pending||Boolean(app.session);$('xr-status').textContent=xrConnection.message;
}
function checkXR(){
  if(app.disposed||xrConnection.pending||app.session)return Promise.resolve();
  if(xrConnection.check)return xrConnection.check;
  const serial=++xrConnection.serial;
  // Run one support probe at a time. A connection event during this probe queues a fresh result.
  const task=Promise.resolve().then(async()=>{
    let supported=null,message;
    if(!isSecureContext)message='VR needs a secure context. Use the local PC address shown above.';
    else if(!navigator.xr)message='This browser does not expose WebXR. Connect Quest Link and try a desktop browser with immersive WebXR support.';
    else try{supported=await navigator.xr.isSessionSupported('immersive-vr');message=supported?'Immersive VR is available. Put on your headset and choose Enter VR.':'No headset is currently detected in this browser. Start Quest Link, verify the active OpenXR runtime, then return here or check the connection again.';}
    catch(e){message='The browser could not check the headset: '+e.message+'. Check the connection again when Quest Link is ready.';}
    if(serial===xrConnection.serial&&!app.disposed&&!xrConnection.pending&&!app.session){xrConnection.supported=supported;showXRConnection(message);}
  }).finally(()=>{
    if(xrConnection.check!==task)return;xrConnection.check=null;
    const refresh=xrConnection.refreshQueued;xrConnection.refreshQueued=false;
    if(refresh&&!app.disposed&&!xrConnection.pending&&!app.session&&!document.hidden)void checkXR();else showXRConnection();
  });
  xrConnection.check=task;showXRConnection('Checking browser and headset…');return task;
}
function refreshXRConnection(){
  if(app.disposed||document.hidden||xrConnection.pending||app.session)return;
  if(xrConnection.check){xrConnection.serial++;xrConnection.refreshQueued=true;return;}
  void checkXR();
}
function bindXRConnection(){
  if(xrConnection.bound)return;xrConnection.bound=true;
  window.addEventListener('focus',refreshXRConnection);document.addEventListener('visibilitychange',refreshXRConnection);navigator.xr?.addEventListener('devicechange',refreshXRConnection);
}
function disposeXRConnection(){
  xrConnection.serial++;xrConnection.refreshQueued=false;clearTimeout(xrConnection.slowTimer);
  window.removeEventListener('focus',refreshXRConnection);document.removeEventListener('visibilitychange',refreshXRConnection);navigator.xr?.removeEventListener('devicechange',refreshXRConnection);
}
async function enterVR(){
  if(app.disposed||xrConnection.pending||xrConnection.check)return;
  if(app.session){await app.session.end();return;}if(!navigator.xr)return;
  xrConnection.pending=true;xrConnection.serial++;xrConnection.refreshQueued=false;$('vr-setup').open=true;
  showXRConnection('Starting VR. Put on your headset and check for a Quest Link or browser permission prompt.');
  xrConnection.slowTimer=setTimeout(()=>{if(xrConnection.pending&&!app.disposed)showXRConnection('Still starting VR. The browser is waiting for the headset and OpenXR runtime. Keep this tab open, enter Quest Link in your headset, and check for a permission prompt. Connection checks will resume after this request finishes.');},10000);
  let session;
  try{
    session=await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['local-floor','bounded-floor']});
    if(app.disposed){await session.end();return;}
    let floor=true;try{await session.requestReferenceSpace('local-floor');}catch{floor=false;}
    if(app.disposed){await session.end();return;}
    renderer.xr.setReferenceSpaceType(floor?'local-floor':'local');renderer.xr.setFramebufferScaleFactor(quality[$('vr-quality').value].scale);
    const desktopPose={camera:camera.position.clone(),rotation:camera.quaternion.clone(),position:rig.position.clone(),rigRotation:rig.quaternion.clone()};
    app.session=session;app.xrFrames=0;input.bind(session);if(!floor)rig.position.y+=1.6;turnArmed=true;
    session.addEventListener('end',()=>{if(app.session!==session)return;input.unbind();app.session=null;pauseAudio();queueMicrotask(()=>{if(app.disposed)return;camera.position.copy(desktopPose.camera);camera.quaternion.copy(desktopPose.rotation);rig.position.copy(desktopPose.position);rig.quaternion.copy(desktopPose.rigRotation);resize();anchorUI();updateVRVisibility();showXRConnection('VR session ended. Choose Enter VR to connect again.');drawPanel();});});
    session.addEventListener('visibilitychange',()=>{if(session.visibilityState!=='visible')pauseAudio();});
    // Three stops its desktop RAF on sessionstart. Set the callback before that
    // handoff: setting it afterward starts a second desktop loop during XR.
    renderer.setAnimationLoop(frame);
    await renderer.xr.setSession(session);if(app.disposed){await session.end();return;}if(app.session!==session)return;renderer.xr.setFoveation(.4);setTimeout(()=>{if(app.session!==session||app.disposed)return;if(app.mode==='stars')placeHeadAt(starsGroup.position);anchorUI();},250);$('vr-setup').open=false;xrConnection.supported=true;showXRConnection('VR connected. Use Exit VR to return to the desktop preview.');drawPanel();
  }catch(e){if(session)await session.end().catch(()=>{});input.unbind();app.session=null;if(!app.disposed){showXRConnection('VR session could not start: '+e.message+'. Check Quest Link, then choose Enter VR to try again.');error(new Error('VR session could not start: '+e.message));}}
  finally{clearTimeout(xrConnection.slowTimer);xrConnection.slowTimer=null;xrConnection.pending=false;updateVRVisibility();showXRConnection();}
}
function updateVRVisibility(){
  if(app.disposed)return;
  if(document.hidden)pauseAudio();
  // Keep the callback installed through native startup and let the XR session
  // own frame scheduling, even if the desktop tab becomes visible again.
  if(xrConnection.pending||app.session||renderer.xr.isPresenting)return;
  previousFrame=0;renderer.setAnimationLoop(document.hidden?null:frame);
}
function frame(time,xrFrame){
  if(renderer.xr.isPresenting&&!xrFrame)return;
  if(xrFrame)app.xrFrames++;
  if(app.disposed||document.hidden&&!renderer.xr.isPresenting)return;advanceFade();syncPose();const dt=previousFrame?(time-previousFrame)/1000:0;previousFrame=time;
  if(app.session){input.update(app.session,xrFrame,renderer.xr.getReferenceSpace());handleSticks(dt);updateControllerStatus();for(const {controller,line} of controls){if(!controller.visible)continue;const hit=intersect(controllerRay(controller));line.scale.z=Math.min(8,hit?.distance||8);line.material.color.set(hit?0xffffff:0x95e3cf);}const sample=budget.sample(dt);if(sample){renderer.xr.setFoveation(sample.foveation);$('performance').textContent=`${sample.fps} frames/s · adaptive foveation ${Math.round(sample.foveation*100)}%`;}}
  const pos=headPose().position;sky.group.position.copy(pos);markers.position.copy(pos);fade.position.copy(pos);
  renderer.render(scene,camera);
}
renderer.domElement.addEventListener('pointerdown',e=>{if(app.session)return;drag={x:e.clientX,y:e.clientY,moved:0};renderer.domElement.setPointerCapture(e.pointerId);});
renderer.domElement.addEventListener('pointermove',e=>{if(!drag||app.session)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.moved+=Math.abs(dx)+Math.abs(dy);drag.x=e.clientX;drag.y=e.clientY;desktopYaw-=dx*.003;desktopPitch=Math.max(-1.45,Math.min(1.45,desktopPitch-dy*.003));camera.quaternion.setFromEuler(new THREE.Euler(desktopPitch,desktopYaw,0,'YXZ'));});
renderer.domElement.addEventListener('pointerup',e=>{if(!drag)return;const click=drag.moved<5;drag=null;if(click){const b=renderer.domElement.getBoundingClientRect();raycaster.setFromCamera(new THREE.Vector2((e.clientX-b.left)/b.width*2-1,-(e.clientY-b.top)/b.height*2+1),camera);pick(intersect(raycaster.ray.clone()));}});
renderer.domElement.addEventListener('pointercancel',()=>drag=null);
renderer.domElement.addEventListener('wheel',e=>{e.preventDefault();changeZoom(e.deltaY>0?1.2:1/1.2);},{passive:false});
document.addEventListener('visibilitychange',updateVRVisibility);
window.addEventListener('pagehide',()=>{app.disposed=true;disposeXRConnection();input.dispose();windowTexture?.dispose();app.serial++;app.fadeMotion?.resolve();app.fadeMotion=null;clearTimeout(app.autoTimer);clearTimeout(app.zoomTimer);stopAudio();renderer.setAnimationLoop(null);sky.dispose();if(app.session)void app.session.end().catch(()=>{}).finally(()=>renderer.dispose());else renderer.dispose();});

async function boot(){
  app.config=await get('/api/vr/config');const routes=await get('/api/vr/routes');
  $('vr-survey').replaceChildren(...app.config.surveys.map(s=>new Option(s.name,s.id)));$('vr-survey').value='optical';
  for(const route of routes.rows)$('vr-route').append(new Option(route.title+' · '+route.stop_count+' stops',route.id));
  $('vr-search').oninput=refreshDestinations;$('visit').onclick=()=>visitDestination($('vr-destination').value).catch(error);
  $('vr-survey').onchange=async()=>{const serial=beginNavigation();stopAudio();app.stops=[];refreshDestinations();try{await selectSurvey($('vr-survey').value);if(serial===app.serial&&!app.disposed)await inspect();}catch(e){if(serial===app.serial)error(e);}};
  $('load-route').onclick=async()=>{try{if(!$('vr-route').value)return;const serial=beginNavigation();stopAudio();const route=await get('/api/vr/routes/'+encodeURIComponent($('vr-route').value));if(serial!==app.serial||app.disposed)return;app.stops=route.stops;app.index=0;await visitIndex(0);}catch(e){error(e);}};
  $('vr-mode').onchange=()=>{stopAudio();beginNavigation();app.mode=$('vr-mode').value;syncMode();if(app.mode==='stars'){placeHeadAt(starsGroup.position);sky.cancel();app.survey=null;app.stops=[];showStory({title:'Gaia stellar neighborhood',story:'Load measured nearby star positions, then point and trigger to inspect a star. The Sun is the origin. Use Approach selected star to move with a fade.',sources:[]});}else if(app.lastSkyStop)void visit(app.lastSkyStop);else{showStory({title:'Explore the sky',story:null,sources:[]});void selectSurvey($('vr-survey').value).catch(error);}anchorUI();};
  $('look-here').onclick=()=>inspect().catch(error);$('vr-field').onchange=()=>changeZoom(1);$('zoom-in').onclick=()=>changeZoom(1/1.5);$('zoom-out').onclick=()=>changeZoom(1.5);
  $('reload-sky').onclick=()=>reloadSky().catch(error);
  $('vr-quality').onchange=()=>{sky.resolution=quality[$('vr-quality').value].size;if(app.mode==='sky')void reloadSky().catch(error);};
  $('load-stars').onclick=async()=>{const button=$('load-stars');button.disabled=true;try{await loadStars();}catch(e){error(e);}finally{button.disabled=false;}};
  $('star-home').onclick=()=>moveInStars(()=>{placeHeadAt(starsGroup.position);anchorUI();}).catch(error);
  $('star-approach').onclick=()=>moveInStars(approachStar).catch(error);
  $('labels').onclick=()=>action('labels');$('recenter').onclick=anchorUI;$('check-vr').onclick=checkXR;$('enter-vr').onclick=enterVR;
  refreshDestinations();buildMarkers();resize();anchorUI();drawPanel();renderer.setAnimationLoop(frame);bindXRConnection();void checkXR();
  const params=new URLSearchParams(location.search),id=params.get('survey'),serial=app.serial;await selectSurvey(app.config.surveys.some(s=>s.id===id)?id:'optical');if(serial!==app.serial)return;
  const ra=Number(params.get('ra')),dec=Number(params.get('dec'));if(params.has('ra')&&Number.isFinite(ra)&&ra>=0&&ra<360&&Number.isFinite(dec)&&Math.abs(dec)<=90){app.fieldTarget={ra,dec};face(ra,dec);$('vr-field').value=clampField(params.get('fov'));await sky.focus(ra,dec,Number($('vr-field').value));drawPanel();}
}
// Available during preparation too, including when an early destination visit
// supersedes the initial sky load. Expose values only, never renderer controls.
window.UniverseVR={get state(){return {mode:app.mode,survey:app.survey,session:Boolean(app.session),stops:app.stops.length,detail:Boolean(sky.detailTexture),xrFrames:app.xrFrames,presenting:renderer.xr.isPresenting,visibility:app.session?.visibilityState||null,layer:renderer.xr.getBaseLayer()?.constructor.name||null,controllers:input.sources.map(s=>({hand:s.handedness,profiles:Array.from(s.profiles||[]),axes:controlAxes(s)})),field:clampField($('vr-field').value),target:app.fieldTarget?{...app.fieldTarget}:null,rigPosition:rig.position.toArray(),rigQuaternion:rig.quaternion.toArray()};}};
boot().catch(error);
