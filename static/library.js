'use strict';
globalThis.LibraryUI={
  page:1,serial:0,rows:[],kind:'images',noteOrganization:{},labSerial:0,
  pauseAudio(){document.querySelectorAll('#library-results audio').forEach(player=>player.pause());},
  init(){
    const page=document.createElement('section');page.id='library-page';page.className='page workspace-page';
    page.innerHTML='<div class="page-heading"><div><div class="overline">SAVED ON THIS PC</div><h1>Your library<span>.</span></h1><p>Find your images, researched objects, recordings, and notebook entries.</p></div></div><form class="saved-library-controls" id="library-search-form"><label>Search saved items<input id="library-query" type="search" placeholder="Object name, catalog alias, or tag"></label><label>Collection<select id="library-kind"><option value="images">Images</option><option value="stories">Researched objects & audio</option><option value="notes">Notebook</option></select></label><label id="library-status-label">Status<select id="library-status"><option value="all">All saved items</option><option value="ready">Story ready</option><option value="audio">Audio saved</option><option value="unfinished">Needs research</option></select></label><label>Tag<input id="library-tag" placeholder="Any tag" maxlength="60"></label><label><input type="checkbox" id="library-favorite"> Favorites</label><button class="button primary" type="submit">Search</button></form><p class="saved-library-status" id="library-result-status" role="status"></p><div class="saved-grid" id="library-results"></div><div class="saved-pagination"><button class="button" id="library-prev">← Previous</button><span id="library-page-label"></span><button class="button" id="library-next">Next →</button></div>';
    document.querySelector('main').append(page);
    document.querySelector('#library-search-form').onsubmit=e=>{e.preventDefault();this.page=1;this.load();};
    document.querySelector('#library-kind').onchange=()=>{this.kind=document.querySelector('#library-kind').value;this.page=1;document.querySelector('#library-status').value='all';this.load();};
    document.querySelector('#library-favorite').onchange=()=>{this.page=1;this.load();};
    document.querySelector('#library-status').onchange=()=>{this.page=1;this.load();};
    document.querySelector('#library-prev').onclick=()=>{this.page=Math.max(1,this.page-1);this.load();};
    document.querySelector('#library-next').onclick=()=>{this.page++;this.load();};
    this.installNotebookFilters();
  },
  async load(){
    const serial=++this.serial,kind=this.kind;document.querySelector('#library-kind').value=kind;
    document.querySelector('#library-status-label').hidden=kind==='images';
    const audio=document.querySelector('#library-status option[value="audio"]');audio.disabled=kind==='notes';
    const params=new URLSearchParams({q:document.querySelector('#library-query').value,page:this.page,page_size:24,favorite:document.querySelector('#library-favorite').checked,tag:document.querySelector('#library-tag').value.trim()});
    if(kind!=='images')params.set('status',document.querySelector('#library-status').value);
    const endpoint=kind==='images'?'/api/images':kind==='stories'?'/api/object-research':'/api/workspace/notebook';
    const status=document.querySelector('#library-result-status');status.textContent='Finding saved items…';
    try{
      const result=await api(endpoint+'?'+params);if(serial!==this.serial)return;
      this.rows=result.rows;this.page=result.page||this.page;
      status.textContent=`${result.total??result.rows.length} saved ${kind==='stories'?'object records':kind==='notes'?'notebook entries':'images'} match your filters.`;
      document.querySelector('#library-results').innerHTML=result.rows.length?result.rows.map((row,index)=>this.card(row,index,kind)).join(''):'<div class="empty-state"><h2>No matching items.</h2><p>Try another name or clear your filters.</p></div>';
      document.querySelector('#library-page-label').textContent=`Page ${this.page} of ${result.pages||1}`;
      document.querySelector('#library-prev').disabled=this.page<=1;document.querySelector('#library-next').disabled=this.page>=(result.pages||1);
      document.querySelectorAll('[data-saved-open]').forEach(button=>button.onclick=()=>this.open(result.rows[Number(button.dataset.savedOpen)],kind));
      document.querySelectorAll('[data-saved-favorite]').forEach(button=>button.onclick=()=>this.organize(result.rows[Number(button.dataset.savedFavorite)],kind,{favorite:!result.rows[Number(button.dataset.savedFavorite)].favorite}).catch(failure));
      document.querySelectorAll('[data-saved-tags]').forEach(button=>button.onclick=()=>this.editTags(result.rows[Number(button.dataset.savedTags)],kind));
      document.querySelectorAll('#library-results audio').forEach(player=>player.onplay=()=>{pauseTourNarration?.();stopObjectVideo?.();document.querySelector('#object-research-audio')?.pause();document.querySelectorAll('#library-results audio').forEach(other=>{if(other!==player)other.pause();});});
    }catch(error){if(serial===this.serial){status.textContent=error.message;document.querySelector('#library-results').replaceChildren();}}
  },
  card(row,index,kind){
    const title=kind==='images'?row.name:kind==='stories'?row.research?.story?.title||row.target?.name||'Saved object':row.title;
    const image=kind==='images'?row.preview_url:kind==='notes'?notebookImage(row):null;
    const summary=kind==='stories'?(row.research?.narration||row.error||'No researched story yet.'):kind==='notes'?(row.research?.identity_label||row.body||'Saved sky location'):`${row.width||'?'} × ${row.height||'?'} pixels · ${row.scientific?'Original FITS':'Display image'}`;
    const label=kind==='stories'?(row.audio?'Audio saved':row.research?'Story ready':'Needs research'):kind==='notes'?(notebookReady(row)?'Story ready':'Saved field'):(row.local_history?.length||row.cloud_history?.length?'Enhancement versions saved':'Original preserved');
    return `<article class="saved-card">${image?`<img src="${esc(image)}" alt="${esc(title)}" loading="lazy">`:''}<h2>${esc(title)}</h2><span class="badge teal">${esc(label)}</span><p>${esc(summary.slice(0,220))}${summary.length>220?'…':''}</p>${row.tags?.length?`<p class="tags">${row.tags.map(esc).join(' · ')}</p>`:''}${kind==='stories'&&row.audio?.url?`<audio controls preload="none" src="${esc(row.audio.url)}" aria-label="Saved narration for ${esc(title)}"></audio>`:''}<div class="saved-actions"><button class="button" data-saved-open="${index}">${kind==='images'?'Open in Image Lab':kind==='stories'?'Open object & story':'Open notebook entry'}</button><button class="text-button" data-saved-favorite="${index}" aria-pressed="${Boolean(row.favorite)}">${row.favorite?'★ Favorite':'☆ Favorite'}</button><button class="text-button" data-saved-tags="${index}">Edit tags</button></div></article>`;
  },
  async open(row,kind){
    try{
      if(kind==='images'){openImage(await api('/api/images/'+row.id));return;}
      if(kind==='notes'){showPage('notebook');await loadNotes();document.querySelector('#notebook-search').value='';document.querySelector('#notebook-status').value='all';document.querySelector('#notebook-favorites').checked=false;this.filterNotebook();document.querySelector(`[data-notebook-id="${row.id}"]`)?.scrollIntoView({behavior:'smooth',block:'start'});return;}
      const target=row.target;flyTo({name:target.name,ra:target.ra,dec:target.dec,fov:.3,survey:state.survey,type:target.type||'SAVED OBJECT',description:'Your researched story and saved recording.'});
      setNearbyVisible(false);setMapPanel('objects',false);await showObjectDetail({...target,summary:row.research?.narration||'',featured:false});
    }catch(error){failure(error);}
  },
  async organize(row,kind,change){
    const endpoint=kind==='images'?'/api/images/'+row.id+'/organization':kind==='stories'?'/api/object-research/'+row.id+'/metadata':'/api/workspace/notebook/'+row.id+'/organization';
    const payload={favorite:Boolean(row.favorite),tags:row.tags||[],...change};if(kind==='stories')payload.revision=row.revision;
    await api(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if(kind==='notes')this.noteOrganization[row.id]={favorite:payload.favorite,tags:payload.tags};
    await this.load();
  },
  editTags(row,kind){
    modal('Organize saved item','<form id="saved-tags-form"><label>Tags, separated by commas<input id="saved-tags" maxlength="1200"></label><p class="small muted">Up to 20 tags. Originals, research, and narration stay intact.</p><button class="button primary">Save tags</button></form>');
    document.querySelector('#saved-tags').value=(row.tags||[]).join(', ');
    document.querySelector('#saved-tags-form').onsubmit=event=>{event.preventDefault();busy(document.querySelector('#saved-tags-form button'),'Saving…',async()=>{await this.organize(row,kind,{tags:document.querySelector('#saved-tags').value.split(',').map(t=>t.trim()).filter(Boolean)});closeModal();});};
  },
  async loadImages(){
    const serial=++this.labSerial,result=await api('/api/images?page=1&page_size=12');if(serial!==this.labSerial)return;
    const host=document.querySelector('#image-library');host.innerHTML='<div class="lab-library-header"><span class="overline">RECENT IMAGES · SAVED ON THIS PC</span><button class="text-button" id="lab-open-library">Search all '+(result.total??result.rows.length)+' images ↗</button></div><div class="library-items">'+result.rows.map((row,index)=>`<button class="library-item" data-library="${index}"><img src="${esc(row.preview_url)}" alt="" loading="lazy"><span>${esc(row.name)}<small>${row.scientific?'Original FITS':'Display image'}</small></span></button>`).join('')+'</div>';
    document.querySelector('#lab-open-library').onclick=()=>{this.kind='images';this.page=1;showPage('library');};
    host.querySelectorAll('[data-library]').forEach(button=>button.onclick=()=>openImage(result.rows[Number(button.dataset.library)]));
  },
  installNotebookFilters(){
    const bar=document.createElement('div');bar.className='notebook-filters';bar.innerHTML='<label>Search notebook<input id="notebook-search" type="search" placeholder="Object, story, notes, or tag"></label><label>Status<select id="notebook-status"><option value="all">All entries</option><option value="ready">Story ready</option><option value="unfinished">Needs research</option></select></label><label><input type="checkbox" id="notebook-favorites"> Favorites</label><span id="note-filter-summary" class="note-filter-summary" role="status"></span>';
    document.querySelector('#notes-list').before(bar);
    bar.querySelectorAll('input,select').forEach(input=>input.addEventListener('input',()=>this.filterNotebook()));
    new MutationObserver(()=>this.filterNotebook()).observe(document.querySelector('#notes-list'),{childList:true});
    api('/api/workspace/notebook-organization').then(result=>{this.noteOrganization=result.items;this.filterNotebook();}).catch(()=>{});
  },
  filterNotebook(){
    const search=document.querySelector('#notebook-search');if(!search)return;const q=search.value.toLowerCase(),status=document.querySelector('#notebook-status').value,favorites=document.querySelector('#notebook-favorites').checked;
    let count=0;for(const note of notebookUI.notes||[]){const card=document.querySelector(`[data-notebook-id="${note.id}"]`);if(!card)continue;
      const org=this.noteOrganization[note.id]||{},ready=notebookReady(note);
      const matches=[note.title,note.body,note.research?.identity_label,note.research?.story,...org.tags||[]].join(' ').toLowerCase().includes(q);
      card.hidden=!matches||favorites&&!org.favorite||status==='ready'&&!ready||status==='unfinished'&&ready;if(!card.hidden)count++;
      const story=card.querySelector('.notebook-story');if(story&&!story.dataset.compact){story.open=false;story.dataset.compact='true';}
    }
    document.querySelector('#note-filter-summary').textContent=`${count} of ${notebookUI.notes?.length||0} entries`;
  }
};
