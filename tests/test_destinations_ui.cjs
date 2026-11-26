const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../static',file),'utf8');
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'../resources/dss2-destinations.json'),'utf8')).destinations;
const sdssCatalog=JSON.parse(fs.readFileSync(path.join(__dirname,'../resources/sdss-destinations.json'),'utf8')).destinations.map(d=>({...catalog.find(o=>o.id===d.id),survey:'sdss-color',fov:d.fov,view_label:d.view_label||''}));
const settle=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
const record=(id='a'.repeat(64),audio=null)=>({id,status:'ready',research:{narration:'The approved astronomy story.',story:{identified:true,paragraphs:[]},sources:[],created_at:'2026-10-19'},audio});
function harness(){
  const nodes=new Map(),requests=[],timers=new Map(),calls=[];let timer=0,clock=0,field={ra:0,dec:0,fov:360};
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',checked:true,innerHTML:'',textContent:'',hidden:false,disabled:false,ended:false,currentTime:0,scrollLeft:0,clientWidth:600,scrollWidth:11000,events:{},
    pause(){calls.push('pause');},play(){calls.push('play');return this.failPlay?Promise.reject(Error('gesture')):Promise.resolve();},addEventListener(e,f){this.events[e]=f;},scrollBy(v){this.scrollLeft+=v.left;}});return nodes.get(id);};
  const c=vm.createContext({$, $$:()=>[],console,document:{activeElement:null},window:{addEventListener(){}},
    state:{sky:{},page:'explore',survey:'2mass',config:{destinations:catalog,sdss_destinations:sdssCatalog}},mapUI:{enabled:false,selected:null},
    esc:s=>String(s??''),date:()=>'',tourStoryMarkup:()=>'<p>Saved story</p>',storySourcesMarkup:()=>'',failure:e=>{throw e;},
    localStorage:{getItem:()=>null,setItem(){}},performance:{now:()=>clock},requestAnimationFrame:fn=>fn(),
    setTimeout:fn=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),
    currentField:()=>field,FlightMath:{separation:(a,b)=>Math.hypot(a.ra-b.ra,a.dec-b.dec)},
    setMapPanel(){},toggleMapping(){c.mapUI.enabled=true;},pauseTourNarration(){},openCloudConnection:async()=>{},openElevenLabsConnection:async()=>{},toast:m=>calls.push(m),
    jsonPost:(url,body)=>new Promise((resolve,reject)=>requests.push({url,body,resolve,reject})),
    api:url=>new Promise((resolve,reject)=>requests.push({url,resolve,reject})),
    flyTo:d=>{c.cancelDestinationVisit();c.state.survey=d.survey;calls.push('fly:'+d.id);},
    stopObjectVideo:()=>c.cancelDestinationVisit(),
  });
  vm.runInContext(read('object-research.js'),c);vm.runInContext(read('destinations.js'),c);
  c.showObjectDetail=o=>{c.cancelDestinationVisit();c.mapUI.selected=o;return c.loadObjectResearch(o);};
  return {c,$,requests,calls,run:s=>vm.runInContext(s,c),visit:i=>c.visitDestinationShortcut(catalog[i]),
    async arrive(i,library=catalog){field={...library[i]};clock+=3500;const pending=[...timers.values()];timers.clear();for(const fn of pending)fn();await settle();},
  };
}

test('arrival precedes research; the saved story precedes ElevenLabs, then audio plays',async()=>{
  const h=harness(),done=h.visit(2);await settle();assert.equal(h.c.state.survey,'optical');
  assert.equal(h.requests[0].url,'/api/object-research/lookup');h.requests[0].resolve({id:'a'.repeat(64),status:'empty'});await settle();
  assert.equal(h.requests.length,1);await h.arrive(2);
  assert.equal(h.requests[1].url,'/api/object-research/research');assert.equal(h.requests[1].body.target.name,'M 42');
  h.requests[1].resolve(record());await settle();assert.equal(h.requests[2].url,'/api/object-research/'+record().id+'/narration');
  h.requests[2].resolve({url:'/saved.mp3',cached:false});await done;
  assert.equal(h.calls.filter(v=>v==='play').length,1);assert.match(h.$('#destination-status').textContent,/playing saved ElevenLabs/);
});

test('return visits play cached audio without research or synthesis requests',async()=>{
  const h=harness(),done=h.visit(4);h.requests[0].resolve(record('b'.repeat(64),{url:'/existing.mp3',cached:true}));await h.arrive(4);await done;
  assert.equal(h.requests.length,1);assert.equal(h.calls.filter(v=>v==='play').length,1);
});

test('destination visits preserve the marker preference while still opening and narrating the card',async()=>{
  for(const enabled of [false,true]){
    const h=harness();h.c.mapUI.enabled=enabled;const done=h.visit(2);
    h.requests[0].resolve(record('b'.repeat(64),{url:'/existing.mp3',cached:true}));await h.arrive(2);await done;
    assert.equal(h.c.mapUI.enabled,enabled);assert.equal(h.c.mapUI.selected.research_name,'M 42');
    assert.equal(h.calls.filter(v=>v==='play').length,1);assert.equal(h.requests.length,1);
  }
});

test('changing destinations during research preserves its result but never starts old speech',async()=>{
  const h=harness(),first=h.visit(2);h.requests[0].resolve({id:'a'.repeat(64),status:'empty'});await h.arrive(2);
  const second=h.visit(4);h.requests[2].resolve(record('b'.repeat(64),{url:'/andromeda.mp3'}));await h.arrive(4);await second;
  h.requests[1].resolve(record());await first;
  assert.equal(h.requests.length,3);assert.equal(h.calls.filter(v=>v==='play').length,1);assert.equal(h.run('objectResearchUI.record.id'),'b'.repeat(64));
});

test('late synthesis from a previous destination cannot autoplay',async()=>{
  const h=harness(),first=h.visit(2);h.requests[0].resolve(record());await h.arrive(2);
  assert.match(h.requests[1].url,/\/narration$/);h.run('cancelDestinationVisit()');h.requests[1].resolve({url:'/late.mp3'});await first;
  assert.equal(h.calls.includes('play'),false);
});

test('manual cancellation before arrival makes no paid request',async()=>{
  const h=harness(),done=h.visit(2);h.requests[0].resolve({id:record().id,status:'empty'});await settle();h.run('cancelDestinationVisit()');await done;
  assert.equal(h.requests.length,1);assert.equal(h.calls.includes('play'),false);
});

test('Narrate visits off opens research without generating or speaking',async()=>{
  const h=harness();h.$('#destination-auto-narrate').checked=false;const done=h.visit(2);
  h.requests[0].resolve({id:record().id,status:'empty'});await h.arrive(2);await done;assert.equal(h.requests.length,1);assert.equal(h.calls.includes('play'),false);
});

test('unfinished research is not automatically retried or billed on revisit',async()=>{
  const h=harness(),done=h.visit(2);h.requests[0].resolve({id:record().id,status:'unfinished',error:'Earlier attempt interrupted'});await h.arrive(2);await done;
  assert.equal(h.requests.length,1);assert.match(h.$('#destination-status').textContent,/Retry research/);
});

test('browser autoplay restrictions leave the saved recording ready for a click',async()=>{
  const h=harness();h.$('#object-research-audio').failPlay=true;const done=h.visit(2);h.requests[0].resolve(record(record().id,{url:'/saved.mp3'}));await h.arrive(2);await done;
  assert.match(h.$('#destination-status').textContent,/click Listen/);assert.equal(h.requests.length,1);
});

test('all 100 are rendered with readable numbering and searchable catalog names and categories',()=>{
  const h=harness();h.run('initDestinationShortcuts()');const html=h.$('#destinations').innerHTML;
  assert.equal((html.match(/data-destination=/g)||[]).length,100);assert.match(html,/>100<\/span>/);assert.doesNotMatch(html,/>050</);
  assert.equal(h.c.shortcutMatches(catalog[0],'M16',''),true);assert.equal(h.c.shortcutMatches(catalog[4],'Andromeda','Nebulae'),false);
  h.$('#destination-search').value='Whirlpool';h.run('renderDestinationShortcuts()');assert.match(h.$('#destination-count').textContent,/1 of 100/);
});

test('mouse-wheel scrolls the strip without zooming the sky and arrows reach later destinations',()=>{
  const h=harness();h.run('initDestinationShortcuts()');let prevented=false,stopped=false;
  h.$('#destinations').events.wheel({deltaY:140,deltaX:0,deltaMode:0,preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
  assert.equal(h.$('#destinations').scrollLeft,140);assert.ok(prevented&&stopped);
  h.$('#destinations-next').onclick();assert.ok(h.$('#destinations').scrollLeft>140);
});

test('SDSS shelf shows only covered galaxies and switching restores the DSS2 collection',()=>{
  const h=harness();h.run('initDestinationShortcuts()');
  h.$('#destination-search').value='Orion';h.$('#destination-category').value='Nebulae';
  h.c.state.survey='sdss-color';h.run('renderDestinationShortcuts()');
  assert.equal((h.$('#destinations').innerHTML.match(/data-destination=/g)||[]).length,26);
  assert.equal(h.$('#destination-count').textContent,'26 of 26 · SDSS galaxy color');
  assert.equal(h.$('#destination-search').value,'');assert.equal(h.$('#destination-category').value,'');
  assert.match(h.$('#destinations').innerHTML,/Central region/);
  assert.doesNotMatch(h.$('#destinations').innerHTML,/Sculptor Galaxy|Eagle Nebula/);
  h.$('#destination-search').value='Whirlpool';h.run('renderDestinationShortcuts()');
  assert.match(h.$('#destination-count').textContent,/1 of 26/);
  h.c.state.survey='optical';h.run('renderDestinationShortcuts()');
  assert.equal((h.$('#destinations').innerHTML.match(/data-destination=/g)||[]).length,100);
  assert.equal(h.$('#destination-count').textContent,'100 of 100 · DSS2');
});

test('Rubin fields replace DSS2 shortcuts and never trigger unrelated object research',async()=>{
  const h=harness();h.c.state.config.surveys=[{id:'rubin-2026',name:'Rubin 2026',explore_fields:[{name:'COSMOS',ra:150,dec:3,fov:2.8,type:'Published field'},{name:'Ocean of Stars',ra:224,dec:-39,fov:3.6,type:'Published field'}]}];
  h.c.state.survey='rubin-2026';h.run('renderDestinationShortcuts()');
  assert.equal((h.$('#destinations').innerHTML.match(/data-destination=/g)||[]).length,2);
  assert.match(h.$('#destinations').innerHTML,/COSMOS/);assert.doesNotMatch(h.$('#destinations').innerHTML,/Orion Nebula/);
  await h.run('visitDestinationShortcut(destinationCatalog()[0])');
  assert.equal(h.c.state.survey,'rubin-2026');assert.equal(h.requests.length,0);
  h.$('#destination-scope').value='all';h.run('renderDestinationShortcuts()');
  assert.equal(h.run('destinationCatalog().length'),100);assert.match(h.$('#destination-status').textContent,/changes the survey/);
});

test('full-sky wavelength landmarks preserve the current survey and share object identities',()=>{
  const h=harness();h.c.state.survey='2mass';
  assert.equal(h.run('destinationCatalog()[0].survey'),'2mass');
  assert.equal(h.run('destinationCatalog()[0].object_id'),catalog[0].object_id);
});

test('SDSS visit keeps its survey and replays exactly the same object audio as DSS2',async()=>{
  const h=harness(),d=sdssCatalog[0],original=catalog.find(o=>o.id===d.id);
  h.c.state.survey='sdss-color';const done=h.c.visitDestinationShortcut(d);
  assert.equal(h.c.state.survey,'sdss-color');
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0].body.target)),JSON.parse(JSON.stringify(h.c.researchTarget(h.c.shortcutObject(original)))));
  h.requests[0].resolve(record('b'.repeat(64),{url:'/dss2-original-recording.mp3',cached:true}));
  await h.arrive(0,sdssCatalog);await done;
  assert.equal(h.requests.length,1);assert.equal(h.calls.filter(v=>v==='play').length,1);
  assert.equal(h.c.state.survey,'sdss-color');assert.equal(h.run('objectResearchUI.record.audio.url'),'/dss2-original-recording.mp3');
});

test('first SDSS visit researches the object then saves its narration in the shared library',async()=>{
  const h=harness();h.c.state.survey='sdss-color';const done=h.c.visitDestinationShortcut(sdssCatalog[0]);
  h.requests[0].resolve({id:record().id,status:'empty'});await h.arrive(0,sdssCatalog);
  assert.equal(h.requests[1].url,'/api/object-research/research');
  assert.equal(h.requests[1].body.target.name,sdssCatalog[0].research_name);
  assert.equal(h.requests[1].body.target.survey,undefined);
  h.requests[1].resolve(record());await settle();h.requests[2].resolve({url:'/shared.mp3'});await done;
  assert.equal(h.c.state.survey,'sdss-color');assert.equal(h.calls.filter(v=>v==='play').length,1);
});

test('changing survey during SDSS research prevents late synthesis and playback',async()=>{
  const h=harness();h.c.state.survey='sdss-color';const done=h.c.visitDestinationShortcut(sdssCatalog[0]);
  h.requests[0].resolve({id:record().id,status:'empty'});await h.arrive(0,sdssCatalog);
  h.c.state.survey='optical';h.requests[1].resolve(record());await done;
  assert.equal(h.requests.length,2);assert.equal(h.calls.includes('play'),false);
});

test('SDSS can be browsed without paid requests or speech when Narrate visits is off',async()=>{
  const h=harness();h.$('#destination-auto-narrate').checked=false;h.c.state.survey='sdss-color';
  const done=h.c.visitDestinationShortcut(sdssCatalog[0]);h.requests[0].resolve({id:record().id,status:'empty'});
  await h.arrive(0,sdssCatalog);await done;
  assert.equal(h.requests.length,1);assert.equal(h.calls.includes('play'),false);
  assert.match(h.$('#destination-status').textContent,/SDSS galaxy color/);
});
