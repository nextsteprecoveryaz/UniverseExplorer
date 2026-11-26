'use strict';
// Shared HiPS readiness: rendering alone can be idle while a tile is in transit.
// Track requests made by Aladin's Image/fetch/XHR loaders before the viewer starts.
(function(root){
  const pending=new Map(),finished=new Map(),viewers=new WeakMap();let sequence=0;
  const clock=()=>root.performance?.now?.()??Date.now();
  const absolute=value=>{try{return new URL(String(value?.url||value),root.location?.href||'http://localhost/').href;}catch{return '';}};
  const surveyURL=value=>absolute(value).replace(/\/(?:Norder\d+\/.*|properties|Moc\.fits|metadata\.xml)(?:\?.*)?$/,'').replace(/\/$/,'');
  const isTile=value=>/\/(?:Norder\d+\/(?:Allsky\.[a-z]+|Dir\d+\/Npix\d+\.[a-z]+)|properties|Moc\.fits)(?:\?|$)/i.test(absolute(value));
  function begin(value,transport='manual'){
    const url=absolute(value);if(!isTile(url))return null;
    const token=++sequence;pending.set(token,{url,survey:surveyURL(url),started:clock(),transport});return token;
  }
  function end(token,error=false){
    const item=pending.get(token);if(!item)return;
    pending.delete(token);const prior=finished.get(item.survey)||{errors:0};
    finished.set(item.survey,{at:clock(),errors:prior.errors+(error?1:0)});
    if(finished.size>100)finished.delete(finished.keys().next().value);
  }
  function rendererBusy(sky){
    try{return Boolean(sky?.isStillActive?.()||sky?.view?.wasm?.isRendering?.());}catch{return true;}
  }
  function signature(sky){
    try{return JSON.stringify([Array.from(sky.getRaDec?.()||[]),Array.from(sky.getFov?.()||[]),sky.getRotation?.(),sky.getProjectionName?.(),sky.getBaseImageLayer?.()?.url]);}catch{return '';}
  }
  function attach(sky){
    if(sky&&!viewers.has(sky)){
      let survey='';try{survey=surveyURL(sky.getBaseImageLayer?.()?.url||'');}catch{}
      viewers.set(sky,{key:signature(sky),changed:clock(),errorBase:finished.get(survey)?.errors||0,survey});
    }
    return sky;
  }
  function status(sky,{quiet=650}={}){
    if(!sky)return {busy:true,ready:false,pending:0,reason:'Viewer not ready',errors:0};
    attach(sky);const now=clock(),v=viewers.get(sky),key=signature(sky);
    let url;try{url=sky.getBaseImageLayer?.()?.url;}catch{}
    const survey=surveyURL(url||'');
    if(key!==v.key){v.key=key;v.changed=now;v.errorBase=finished.get(survey)?.errors||0;}
    if(v.survey!==survey){v.survey=survey;v.changed=now;v.errorBase=finished.get(survey)?.errors||0;}
    let count=0;
    for(const [token,item] of pending){
      // A browser abort can omit its completion event. Expired requests become
      // explicit failures rather than making the application wait forever.
      if(now-item.started>60000){end(token,true);continue;}
      if(item.survey===survey)count++;
    }
    const completed=finished.get(survey),rendering=rendererBusy(sky),settling=now-Math.max(v.changed,completed?.at||0)<quiet;
    const busy=!url||count>0||rendering||settling;
    return {busy,ready:!busy,pending:count,rendering,settling,errors:Math.max(0,(completed?.errors||0)-v.errorBase),
      reason:!url?'Survey starting':count?'Downloading survey tiles':rendering?'Rendering survey tiles':settling?'Settling view':'View settled'};
  }
  async function wait(sky,{timeout=15000,signal,quiet=650}={}){
    const started=clock();let result=status(sky,{quiet});
    while(result.busy&&clock()-started<timeout){
      if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
      await new Promise(resolve=>setTimeout(resolve,100));result=status(sky,{quiet});
    }
    return result;
  }
  function install(){
    const imageProto=root.HTMLImageElement?.prototype,descriptor=imageProto&&Object.getOwnPropertyDescriptor(imageProto,'src');
    if(descriptor?.set&&descriptor.configurable){
      const inflight=new WeakMap();
      Object.defineProperty(imageProto,'src',{...descriptor,set(value){
        const previous=inflight.get(this);if(previous)previous.cancel();
        const token=begin(value,'image');
        if(token){
          const cleanup=error=>{end(token,error);this.removeEventListener('load',loaded);this.removeEventListener('error',failed);if(inflight.get(this)?.token===token)inflight.delete(this);};
          const loaded=()=>cleanup(false),failed=()=>cleanup(true);
          inflight.set(this,{token,cancel:()=>cleanup(false)});this.addEventListener('load',loaded);this.addEventListener('error',failed);
        }
        try{return descriptor.set.call(this,value);}catch(error){end(token,true);throw error;}
      }});
    }
    if(typeof root.fetch==='function'){
      const nativeFetch=root.fetch;
      root.fetch=function(input,...args){
        const token=begin(input,'fetch');
        return nativeFetch.call(this,input,...args).then(response=>{
          if(!token)return response;
          if(!response.ok){end(token,true);return response;}
          // Keep the request pending through body consumption, not just headers.
          for(const method of ['arrayBuffer','blob','text','json']){
            const original=response[method];if(typeof original!=='function')continue;
            response[method]=function(...values){return original.apply(this,values).then(value=>{end(token);return value;},error=>{end(token,true);throw error;});};
          }
          if(!root.PerformanceObserver)setTimeout(()=>end(token),1000);
          return response;
        },error=>{end(token,true);throw error;});
      };
    }
    const xhr=root.XMLHttpRequest?.prototype;
    if(xhr){
      const open=xhr.open,send=xhr.send,urls=new WeakMap();
      xhr.open=function(method,url,...args){urls.set(this,url);return open.call(this,method,url,...args);};
      xhr.send=function(...args){const token=begin(urls.get(this),'xhr');if(token)this.addEventListener('loadend',()=>end(token,this.status>=400||this.status===0),{once:true});try{return send.apply(this,args);}catch(error){end(token,true);throw error;}};
    }
    if(root.PerformanceObserver){
      try{const observer=new root.PerformanceObserver(list=>{for(const entry of list.getEntries())for(const [token,item] of pending)if(item.transport==='fetch'&&item.url===entry.name&&entry.startTime>=item.started-5)end(token,entry.responseStatus>=400);});observer.observe({type:'resource',buffered:true});}catch{}
    }
  }
  root.SkyReadiness={attach,status,busy:sky=>status(sky).busy,wait};
  if(typeof module!=='undefined'&&module.exports)module.exports={create:()=>({begin,end,status,attach,wait}),isTile,surveyURL};
  install();
})(globalThis);
