const test=require('node:test');
const assert=require('node:assert/strict');
const {ImageViewport,applyImageView,releaseId,originalURL}=require('../static/release-image.js');
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-7,`${actual} is not ${expected}`);

test('the complete 16000 by 8000 image fits and native mode retains exact original pixel dimensions',()=>{
  const view=new ImageViewport(16000,8000,1200,700);
  near(view.scale,.075);assert.deepEqual(view.layout(),{width:1200,height:600,stageWidth:1200,stageHeight:700,left:0,top:50});
  view.native();assert.equal(view.scale,1);assert.equal(view.layout().width,16000);assert.equal(view.layout().height,8000);
  near(view.imagePoint(600,350).x,8000);near(view.imagePoint(600,350).y,4000);
});

test('cursor-anchored zoom preserves the same source pixel after panning at native detail',()=>{
  const view=new ImageViewport(16000,8000,1200,700);view.native();view.scrollTo(5000,2500);
  const point=view.imagePoint(287,411);view.zoomBy(1.5,287,411);
  near(view.imagePoint(287,411).x,point.x);near(view.imagePoint(287,411).y,point.y);
  view.zoomBy(1/1.5,287,411);near(view.scrollX,5000);near(view.scrollY,2500);
});

test('zoom and pan cannot move beyond the image bounds or exceed four CSS pixels per original pixel',()=>{
  const view=new ImageViewport(16000,8000,1200,700);view.zoomTo(999);assert.equal(view.scale,4);
  view.scrollTo(1e9,1e9);assert.equal(view.scrollX,64000-1200);assert.equal(view.scrollY,32000-700);
  view.scrollTo(-100,-100);assert.equal(view.scrollX,0);assert.equal(view.scrollY,0);
  view.zoomTo(.00001);near(view.scale,view.fitScale);assert.equal(view.scrollX,0);assert.equal(view.scrollY,0);
});

test('fit adapts to a phone viewport while a native view preserves its center on resize',()=>{
  const view=new ImageViewport(16000,8000,1200,700);view.resize(360,600);near(view.layout().width,360);near(view.layout().height,180);
  view.native();view.scrollTo(4000,2000);const point=view.imagePoint(180,300);view.resize(700,360);
  assert.equal(view.scale,1);near(view.imagePoint(350,180).x,point.x);near(view.imagePoint(350,180).y,point.y);
});

test('zoom, fit and pan update CSS dimensions without replacing or requesting the original image',()=>{
  const view=new ImageViewport(16000,8000,1200,700),viewport={},stage={style:{}},image={style:{}};
  Object.defineProperty(image,'src',{get:()=>'/api/releases/gaia-dr4/original',set:()=>{throw Error('Zoom must not request a replacement image');}});
  view.native();applyImageView(view,viewport,stage,image);assert.equal(image.style.width,'16000px');assert.equal(image.style.height,'8000px');
  for(let i=0;i<10;i++){view.zoomBy(1.2,300,250);view.scrollTo(i*100,i*80);applyImageView(view,viewport,stage,image);}
  view.fit();applyImageView(view,viewport,stage,image);assert.equal(image.src,'/api/releases/gaia-dr4/original');assert.equal(image.style.width,'1200px');
});

test('release identifiers and original URLs cannot introduce arbitrary remote or local image sources',()=>{
  assert.equal(releaseId('?id=gaia-dr4'),'gaia-dr4');assert.equal(releaseId('?id=https://untrusted.invalid/file'),'gaia-dr4');
  assert.equal(originalURL('/api/releases/gaia-dr4/original','gaia-dr4','http://localhost:8765'),'http://localhost:8765/api/releases/gaia-dr4/original');
  for(const url of ['https://untrusted.invalid/image.png','/api/images/private/original','/api/releases/gaia-dr4/original?url=https://elsewhere.invalid','javascript:alert(1)'])assert.throws(()=>originalURL(url,'gaia-dr4','http://localhost:8765'));
});
