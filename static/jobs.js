'use strict';
globalThis.universeJobsState={gpuBusy:false,rows:[],running:0};
function renderJobs(){
  if(!$('#jobs-list'))return;
  const active=$('#jobs-show-active').checked,done=['completed','complete','failed','cancelled','interrupted'];
  const rows=universeJobsState.rows.filter(job=>!active||!done.includes(job.status));
  $('#jobs-list').innerHTML=rows.length?rows.map((job,index)=>`<article class="work-card"><div class="flex"><strong>${esc(job.provider||job.kind)}</strong><span class="badge">${esc(job.status)}</span></div><p>${esc(job.message||'Saved on this PC')}</p>${typeof job.progress==='number'?`<progress max="100" value="${job.progress}" aria-label="Job progress"></progress>`:''}<div class="toolbar">${job.image_id?`<button class="button" data-job-open="${index}">Open image & results</button>`:''}${job.route_id?`<button class="button" data-job-route="${index}">Open tour</button>`:''}${job.can_check?`<button class="button primary" data-job-check="${index}">Check existing result</button>`:''}${job.can_cancel?`<button class="button" data-job-cancel="${index}">Cancel job</button>`:''}</div></article>`).join(''):'<p class="empty-state">No jobs in this view. Completed results remain in Image Lab.</p>';
  for(const button of $$('[data-job-open]'))button.onclick=()=>busy(button,'Opening…',async()=>openImage(await api('/api/images/'+rows[Number(button.dataset.jobOpen)].image_id)));
  for(const button of $$('[data-job-route]'))button.onclick=()=>busy(button,'Opening…',async()=>{showPage('routes');await editSavedRoute(rows[Number(button.dataset.jobRoute)].route_id);});
  for(const button of $$('[data-job-check]'))button.onclick=()=>busy(button,'Checking…',async()=>{const job=await jsonPost('/api/jobs/topaz/'+rows[Number(button.dataset.jobCheck)].image_id+'/check',{});toast('Checking the saved Topaz job. No new upscale was submitted.');await refreshJobs();void watchBackgroundEnhancement(job.id).catch(failure);});
  for(const button of $$('[data-job-cancel]'))button.onclick=()=>busy(button,'Stopping…',async()=>{const job=rows[Number(button.dataset.jobCancel)];await jsonPost('/api/jobs/'+job.kind+'/'+job.id+'/cancel',{});await refreshJobs();});
}
async function refreshJobs(){
  const data=await api('/api/jobs');universeJobsState.rows=data.rows;universeJobsState.gpuBusy=Boolean(data.gpu.busy);
  universeJobsState.running=data.rows.filter(job=>['queued','running','cancelling'].includes(job.status)).length;
  if($('#jobs-nav'))$('#jobs-nav').textContent='Jobs'+(universeJobsState.running?' · '+universeJobsState.running:'');
  if($('#jobs-gpu-status'))$('#jobs-gpu-status').textContent=data.gpu.busy?'GPU busy · '+data.gpu.owner.kind+' · live sky refinement pauses until local generation finishes.':data.gpu.waiting.length?'Local GPU work is queued.':'GPU available · upscaling and TRELLIS share a queue.';
  renderJobs();
}
async function watchBackgroundEnhancement(id){
  while(true){
    const job=await api('/api/jobs/cloud/'+id);
    if(!['queued','running'].includes(job.status)){
      await refreshJobs();
      if(job.status==='completed')return api('/api/images/'+job.image_id);
      throw Error(job.message+(job.can_check?' Open Jobs → Check existing result.':''));
    }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
}
async function startBackgroundEnhancement(image_id,provider,settings){
  const job=await jsonPost('/api/jobs/cloud',{image_id,provider,settings});await refreshJobs();
  toast('Started. You can follow this task in Jobs, even after changing screens.');
  return watchBackgroundEnhancement(job.id);
}
function initJobs(){
  if($('#jobs-page'))return;
  const nav=document.createElement('button');nav.className='nav-item';nav.id='jobs-nav';nav.dataset.page='jobs';nav.textContent='Jobs';nav.onclick=()=>{showPage('jobs');refreshJobs().catch(failure);};$('nav[aria-label="Workspace"]').append(nav);
  const page=document.createElement('section');page.id='jobs-page';page.className='page workspace-page';
  page.innerHTML='<div class="page-heading"><div><div class="overline">WORK SAVED ON THIS PC</div><h1>Jobs</h1><p>Follow generation, recover existing results, and open saved image versions.</p></div><button id="jobs-refresh" class="button">Refresh jobs</button></div><p id="jobs-gpu-status" class="help-strip"></p><label><input type="checkbox" id="jobs-show-active"> Active & waiting only</label><p class="small muted">Check existing result only retrieves an already submitted Topaz job. Interrupted OpenAI requests are never resubmitted automatically. Local generation can be cancelled here.</p><div id="jobs-list" class="jobs-list"></div>';
  $('main').append(page);$('#jobs-refresh').onclick=()=>refreshJobs().catch(failure);$('#jobs-show-active').onchange=renderJobs;
  refreshJobs().catch(()=>{});setInterval(()=>{if(!document.hidden)refreshJobs().catch(()=>{});},3000);
}
