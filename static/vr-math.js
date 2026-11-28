export function skyVector(ra,dec){const a=ra*Math.PI/180,d=dec*Math.PI/180;return [Math.cos(d)*Math.cos(a),Math.sin(d),-Math.cos(d)*Math.sin(a)];}
export function skyCoordinates([x,y,z]){const r=Math.hypot(x,y,z);return {ra:(Math.atan2(-z,x)*180/Math.PI+360)%360,dec:Math.asin(Math.max(-1,Math.min(1,y/r)))*180/Math.PI};}
export function starPosition(xyz,pcPerMeter=5){return [xyz[0]/pcPerMeter,xyz[2]/pcPerMeter,-xyz[1]/pcPerMeter];}
export function localMedia(value,base){try{const u=new URL(value,base),b=new URL(base);return u.origin===b.origin&&['http:','https:'].includes(u.protocol)&&u.pathname.startsWith('/api/')?u.href:null;}catch{return null;}}
export function storyPages(text,limit=700){const words=String(text||'').split(/\s+/).filter(Boolean),pages=[];let page='';for(const word of words){if(page.length+word.length>limit&&page){pages.push(page);page='';}page+=(page?' ':'')+word;}if(page)pages.push(page);return pages.length?pages:['No researched story is saved for this stop yet. Research it in the desktop explorer, then return here.'];}
export function clampField(value){return Math.max(.01,Math.min(90,Number(value)||.5));}
export function controlAxes(source){
  const axes=source?.gamepad?.axes||[],value=i=>Number.isFinite(axes[i])?Math.max(-1,Math.min(1,axes[i])):0;
  const first=[value(0),value(1)],stick=[value(2),value(3)];
  if(axes.length<4)return first;
  // xr-standard reserves the first pair for a touchpad. Some PC runtime
  // mappings are nonstandard and expose their only active stick there instead.
  return source.gamepad.mapping==='xr-standard'||Math.max(...stick.map(Math.abs))>.05?stick:first;
}
export class FrameBudget{
  constructor(){this.frames=0;this.elapsed=0;this.slow=0;this.foveation=.4;this.fps=0;}
  sample(dt){if(!(dt>0&&dt<.2))return null;this.frames++;this.elapsed+=dt;if(this.elapsed<2)return null;this.fps=Math.round(this.frames/this.elapsed);this.slow=this.fps<65?this.slow+1:0;if(this.slow>=2){this.foveation=Math.min(1,this.foveation+.15);this.slow=0;}else if(this.fps>=85)this.foveation=Math.max(.3,this.foveation-.05);this.frames=0;this.elapsed=0;return {fps:this.fps,foveation:this.foveation};}
}
