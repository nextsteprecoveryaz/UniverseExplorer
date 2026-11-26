const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
function harness(extra={}){
  let now=0,rendering=false,ra=1;const timers=[];
  const context=vm.createContext({URL,Date,console,module:{exports:{}},location:{href:'http://localhost/'},performance:{now:()=>now},setTimeout:fn=>timers.push(fn),...extra});
  vm.runInContext(fs.readFileSync('static/sky-readiness.js','utf8'),context);
  const sky={getRaDec:()=>[ra,2],getFov:()=>[1,.5],getRotation:()=>0,getProjectionName:()=> 'AIT',getBaseImageLayer:()=>({url:'http://localhost/api/atlas/surveys/rubin-2026'}),view:{wasm:{isRendering:()=>rendering}}};
  return {context,api:context.module.exports.create(),sky,timers,advance:n=>now+=n,move:()=>ra++,render:value=>rendering=value};
}
test('pending HD tiles keep an idle Aladin renderer busy until network and view settle',()=>{
  const h=harness();h.api.attach(h.sky);h.advance(1000);
  assert.equal(h.api.status(h.sky).ready,true);
  const token=h.api.begin('http://localhost/api/atlas/surveys/rubin-2026/Norder11/Dir10000/Npix12345.webp');
  h.advance(1000);assert.equal(h.api.status(h.sky).pending,1);assert.equal(h.api.status(h.sky).ready,false);
  h.api.end(token);assert.equal(h.api.status(h.sky).ready,false);
  h.advance(700);assert.equal(h.api.status(h.sky).ready,true);
  h.move();assert.equal(h.api.status(h.sky).settling,true);
  h.advance(700);h.render(true);assert.equal(h.api.status(h.sky).ready,false);
  h.render(false);assert.equal(h.api.status(h.sky).ready,true);
});
test('unrelated image jobs and other surveys do not hold the current map',()=>{
  const h=harness();h.api.attach(h.sky);h.advance(1000);
  assert.equal(h.api.begin('/api/images/123/preview'),null);
  h.api.begin('/api/atlas/surveys/optical/Norder3/Allsky.jpg');
  assert.equal(h.api.status(h.sky).ready,true);
});
test('failed or abandoned tiles settle with an explicit failure instead of hanging forever',()=>{
  const h=harness();h.api.attach(h.sky);h.advance(1000);
  h.api.begin('/api/atlas/surveys/rubin-2026/Norder3/Allsky.webp');h.advance(61000);
  assert.equal(h.api.status(h.sky).errors,1);h.advance(700);
  assert.equal(h.api.status(h.sky).ready,true);
});
test('Image src interception tracks repeated assignments and native load/error events',()=>{
  class Image {constructor(){this.events=new Map();}addEventListener(name,fn){this.events.set(name,fn);}removeEventListener(name){this.events.delete(name);}emit(name){this.events.get(name)?.();}}
  Object.defineProperty(Image.prototype,'src',{configurable:true,get(){return this.value;},set(value){this.value=value;}});
  const h=harness({HTMLImageElement:Image});h.api.attach(h.sky);h.advance(1000);
  const img=new Image();img.src='/api/atlas/surveys/rubin-2026/Norder3/Allsky.webp';
  assert.equal(h.api.status(h.sky).pending,1);
  img.src='/api/atlas/surveys/rubin-2026/Norder11/Dir10000/Npix12345.webp';
  assert.equal(h.api.status(h.sky).pending,1);img.emit('load');h.advance(700);
  assert.equal(h.api.status(h.sky).ready,true);
});
test('fetch headers do not finish a HiPS request before the body is consumed',async()=>{
  let complete;const body=new Promise(resolve=>complete=resolve);
  const h=harness({fetch:async()=>({ok:true,arrayBuffer:()=>body}),PerformanceObserver:class{observe(){}}});
  h.api.attach(h.sky);h.advance(1000);
  const response=await h.context.fetch('/api/atlas/surveys/rubin-2026/Norder3/Allsky.webp');
  assert.equal(h.api.status(h.sky).pending,1);const reading=response.arrayBuffer();h.advance(700);
  assert.equal(h.api.status(h.sky).ready,false);complete(new ArrayBuffer(8));await reading;h.advance(700);
  assert.equal(h.api.status(h.sky).ready,true);
});
