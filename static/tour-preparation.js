'use strict';
const tourPreparationUI={serial:0,timer:null,job:null};
async function checkTourPreparation(){
  const r=navigationUI.editor;if(!r)throw Error('Choose a saved tour first.');
  if(navigationUI.dirty)await saveEditedRoute();
  const serial=++tourPreparationUI.serial,mode=typeof tourSkyMode==='function'?tourSkyMode():'saved';
  const plan=await api('/api/tour-packages/'+r.id+'/status?survey='+encodeURIComponent(mode));
  const generateMissing=Boolean(plan.stories_missing||plan.audio_missing);
  modal('Prepare '+plan.title,`<p>${plan.stories_missing} stories and ${plan.audio_missing} recordings still need preparation. ${plan.stories_to_save||0} cached stories can be saved into this route without new research. Saved work is reused.</p><p class="small muted">${esc(plan.note)}</p><div class="tour-preparation-list">${plan.rows.map(row=>`<p><strong>${row.index+1}. ${esc(row.title)}</strong><br>${esc(row.survey)} · Story ${row.story_ready?(row.story_frozen?'saved in route':'cached'):'needed'} · Audio ${row.audio_ready?'saved':'needed'} · Snapshot ${row.snapshot_ready?'saved':'not saved'}${row.error?'<br>'+esc(row.error):''}</p>`).join('')}</div><p>${generateMissing?'Preparing missing stories uses OpenAI credits. Creating missing recordings uses ElevenLabs credits. Existing MP3s are replayed without generation.':'This only saves cached stories into the tour. It makes no new research or audio requests.'}</p><p id="tour-preparation-status" role="status"></p><button id="tour-preparation-start" class="button primary" ${plan.ready?'disabled':''}>${plan.ready?'Stories and audio are ready':generateMissing?'Prepare missing stories & audio':'Save cached stories into tour'}</button><button id="tour-preparation-cancel" class="button" hidden>Cancel remaining stops</button>`);
  $('#tour-preparation-start').onclick=()=>busy($('#tour-preparation-start'),'Starting…',async()=>{
    const job=await jsonPost('/api/tour-packages/'+r.id+'/prepare',{revision:plan.revision,survey:mode,audio:true,generate_missing:generateMissing});
    tourPreparationUI.job=job.id;$('#tour-preparation-start').hidden=true;$('#tour-preparation-cancel').hidden=false;
    $('#tour-preparation-cancel').onclick=()=>jsonPost('/api/tour-packages/jobs/'+job.id+'/cancel',{}).catch(failure);
    await pollTourPreparation(job.id,serial,r.id);
  });
}
async function pollTourPreparation(id,serial,routeId){
  if(serial!==tourPreparationUI.serial)return;
  const job=await api('/api/tour-packages/jobs/'+id);
  if(serial!==tourPreparationUI.serial)return;
  const status=$('#tour-preparation-status');if(status)status.textContent=`${job.completed} / ${job.total} · ${job.message}`;
  if(['queued','running'].includes(job.state)){
    clearTimeout(tourPreparationUI.timer);tourPreparationUI.timer=setTimeout(()=>pollTourPreparation(id,serial,routeId).catch(failure),1500);return;
  }
  if($('#tour-preparation-cancel'))$('#tour-preparation-cancel').hidden=true;
  await loadSavedRoutes();
  if(navigationUI.editor?.id===routeId&&!navigationUI.dirty)await editSavedRoute(routeId);
  toast(job.message,job.state==='failed');
}
function initTourPreparation(){
  const prepare=document.createElement('button');prepare.type='button';prepare.className='button';prepare.id='route-prepare';prepare.textContent='Prepare tour';
  prepare.onclick=()=>checkTourPreparation().catch(failure);$('#route-play').after(prepare);
  const preparePlaying=document.createElement('button');preparePlaying.type='button';preparePlaying.className='text-button';preparePlaying.textContent='Prepare this tour';
  preparePlaying.onclick=async()=>{try{const id=routePlayer.route?.id;if(!id)throw Error('Save this route first to prepare its stories.');if(navigationUI.dirty)await saveEditedRoute();await editSavedRoute(id);await checkTourPreparation();}catch(error){failure(error);}};
  $('#route-stop-actions').append(preparePlaying);
  const exportButton=document.createElement('button');exportButton.type='button';exportButton.className='text-button';exportButton.id='route-package-export';exportButton.textContent='↓ Export tour package';
  exportButton.onclick=()=>busy(exportButton,'Preparing package…',async()=>{
    if(navigationUI.dirty)await saveEditedRoute();const r=navigationUI.editor;if(!r)throw Error('Choose a saved tour first.');
    const response=await fetch('/api/tour-packages/'+r.id+'/export');
    if(!response.ok){const error=await response.json();throw Error(error.detail||'The tour package could not be created.');}
    const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=r.title.replace(/[^a-z0-9 -]/gi,'').slice(0,70)+'.universe-tour.zip';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
    toast('Tour package exported with saved stories, available snapshots and recordings.');
  });$('#route-export').after(exportButton);
  const label=document.createElement('label');label.className='button upload-button route-import-label';label.textContent='↑ Import tour package';
  const input=document.createElement('input');input.type='file';input.accept='.zip';input.id='route-package-import';label.append(input);$('#route-import').closest('label').after(label);
  input.onchange=async()=>{try{
    const file=input.files[0];if(!file)return;if(file.size>256*1024*1024)throw Error('Choose a package smaller than 256 MiB.');
    if(navigationUI.dirty)await saveEditedRoute();input.disabled=true;const form=new FormData();form.append('file',file);
    const route=await api('/api/tour-packages/import',{method:'POST',body:form});await loadSavedRoutes();await editSavedRoute(route.id);toast('Tour imported as a new copy. Existing recordings were reused.');
  }catch(error){failure(error);}finally{input.disabled=false;input.value='';}};
}
