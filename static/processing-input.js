'use strict';
const processingInput={image:null,rows:[],serial:0,busy:false};
function processingInputChoice(){
  const mode=$('#processing-input-mode')?.value||'original';
  if(mode==='adjusted'){
    const colors=imageLabColors?.unadjusted?{}:imageLabColors?.settings()||{};
    const source=imageLabColors?.target==='enhanced'?imageLabColors.variant():'original';
    return {source,stretch:$('#fits-stretch').value,colors:{...colors}};
  }
  return {source:mode==='version'?$('#processing-input-version').value:'original',stretch:$('#fits-stretch').value,colors:{}};
}
function updateProcessingInput(){
  if(!state.image||!$('#processing-input-mode'))return;
  const mode=$('#processing-input-mode').value,choice=processingInputChoice();
  $('#processing-input-version-label').hidden=mode!=='version';
  const row=processingInput.rows.find(r=>r.id===choice.source)||{width:state.image.width,height:state.image.height};
  const provider=$('#enhancement-provider').value;
  const limit=provider==='cloud'?1600:provider==='local'?1200:Infinity;
  const factor=Math.min(1,limit/Math.max(row.width,row.height)),width=Math.round(row.width*factor),height=Math.round(row.height*factor);
  const scale=provider==='gpu'?Number($('#gpu-scale').value):provider==='topaz'?Number($('#topaz-scale').value):provider==='local'?2:null;
  $('#processing-input-size').textContent=`Saved source ${row.width} × ${row.height} · ${provider==='cloud'?'OpenAI input':provider==='local'?'CPU preview input':'Processing input'} ${width} × ${height}${scale?' → '+width*scale+' × '+height*scale+' output':' · output size chosen by OpenAI'}.`;
  $('#processing-input-note').textContent=mode==='original'?'Processes the original image. Color preview changes are separate.':mode==='adjusted'?'Applies the selected color controls at full source resolution, then processes a separate saved display copy.':'Processes this exact saved version as a separate copy. Its existing AI provenance is retained.';
}
async function bindProcessingInput(image){
  const serial=++processingInput.serial;processingInput.image=image?.id;
  if(!image||!$('#processing-input-mode'))return;
  $('#processing-input-mode').value='original';
  processingInput.rows=[{id:'original',label:'Original',width:image.width,height:image.height}];
  try{
    const data=await api('/api/images/'+image.id+'/processing-inputs');if(serial!==processingInput.serial)return;
    processingInput.rows=data.rows;
    $('#processing-input-version').replaceChildren(...data.rows.filter(row=>row.id!=='original').map(row=>new Option(`${row.label} · ${row.width} × ${row.height}${row.created_at?' · '+date(row.created_at):''}`,row.id)));
    $('#processing-input-mode option[value="version"]').disabled=data.rows.length<2;
  }catch(error){$('#processing-input-note').textContent=error.message;}
  updateProcessingInput();
}
async function ensureProcessingInput(){
  if(!state.image)return null;
  const mode=$('#processing-input-mode')?.value||'original';if(mode==='original')return state.image;
  if(processingInput.busy)throw Error('The selected input is already being prepared.');
  const id=state.image.id,choice=processingInputChoice();processingInput.busy=true;
  try{
    $('#processing-input-note').textContent='Preparing a full-resolution display copy…';
    const copy=await jsonPost('/api/images/'+id+'/processing-copy',choice);
    if(state.image?.id!==id)throw Error('The selected image changed. Your processing copy was saved in the library.');
    openImage(copy);await bindProcessingInput(copy);return copy;
  }finally{processingInput.busy=false;}
}
function initProcessingInput(){
  if($('#processing-input-mode'))return;
  const panel=document.createElement('section');panel.className='work-card processing-input';panel.setAttribute('aria-label','Image processing input');
  panel.innerHTML='<div class="toolbar"><label>Image to process<select id="processing-input-mode"><option value="original">Original</option><option value="adjusted">Current color adjustments</option><option value="version" disabled>Saved enhancement version</option></select></label><label id="processing-input-version-label" hidden>Saved version<select id="processing-input-version"></select></label></div><p id="processing-input-size" class="small"></p><p id="processing-input-note" class="small muted"></p>';
  $('#lab-content .enhancement-tools').before(panel);
  for(const id of ['processing-input-mode','processing-input-version','enhancement-provider','gpu-scale','topaz-scale'])$('#'+id).addEventListener('change',updateProcessingInput);
  window.addEventListener('universe:image-opened',event=>bindProcessingInput(event.detail?.image));
  document.addEventListener('input',event=>{if(event.target.matches('[data-lab-channel]'))updateProcessingInput();});
  if(state.image)void bindProcessingInput(state.image);
}
