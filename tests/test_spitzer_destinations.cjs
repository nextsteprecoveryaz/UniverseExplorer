const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../static/destinations.js'),'utf8');
function harness(fields){
  const calls=[],nodes=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:''});return nodes.get(id);};
  const c=vm.createContext({console,$,clearTimeout(){},
    state:{sky:{},survey:'spitzer-glimpse360',config:{destinations:[],surveys:[{id:'spitzer-glimpse360',name:'Spitzer',explore_fields:fields}]}},
    flyTo:d=>calls.push(['fly',d]),showObjectList:()=>calls.push(['list']),setMapPanel:(...args)=>calls.push(['panel',...args]),
    showObjectDetail:()=>{throw Error('Field-only destinations must not request research');}});
  vm.runInContext(code,c);return {c,calls};
}

test('only explicitly researchable fields preserve a canonical object and enter narration',()=>{
  const fields=[{id:'spitzer-eagle',name:'Eagle Nebula',research_name:'M 16',object_id:'simbad:M  16',catalog:'SIMBAD',researchable:true,ra:274.707,dec:-13.758,object_ra:274.688,object_dec:-13.792,category:'Nebulae'},
    {name:'Legacy published field',object_id:'legacy-id'},{name:'Nebula',researchable:false,object_id:'spitzer:nebula'}];
  const {c}=harness(fields);const rows=c.destinationCatalog();
  assert.equal(rows[0].id,'spitzer-eagle');assert.equal(rows[0].research_name,'M 16');
  assert.equal(rows[0].field_only,false);assert.equal(rows[0].category,'Nebulae');
  const object=c.shortcutObject(rows[0]);
  assert.equal(object.id,'simbad:M  16');assert.equal(object.catalog,'SIMBAD');
  assert.equal(object.ra,274.688);assert.equal(object.dec,-13.792);
  assert.equal(rows[0].ra,274.707); // Camera framing is independent of the catalog anchor.
  assert.equal(rows[1].field_only,true);assert.equal(rows[2].field_only,true);
});

test('research opt-in without an object identity remains a safe field visit',()=>{
  const {c}=harness([{name:'Unnamed field',researchable:true}]);
  assert.equal(c.destinationCatalog()[0].field_only,true);
});

test('vague publisher fields travel without starting research or narration',async()=>{
  const {c,calls}=harness([{id:'spitzer-nebula',name:'Nebula',ra:254.285,dec:-40.306,fov:2.12,researchable:false}]);
  await c.visitDestinationShortcut(c.destinationCatalog()[0]);
  assert.equal(calls[0][0],'fly');assert.equal(calls[0][1].survey,'spitzer-glimpse360');
  assert.equal(calls.filter(c=>c[0]==='list').length,1);
});
