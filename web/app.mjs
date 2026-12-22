import { LIMITS, emptyWorkspace, makeFeed, normalizeWorkspace, addFeeds, mergeCapture, articleGroups, changeArticleState, exportOPML, safeURL, validDate } from './model.mjs';
import { parseFeed, parseOPML, globeHeadlines } from './xml.mjs';
import { normalizeDirectory, directoryMatches, directorySubscriptions } from './directory.mjs';
import { requestFeed } from './request.mjs';
const $=s=>document.querySelector(s),storageKey='coolcode:feedharbour:workspace';
let directory=null,directoryShown=12;
const picks = new Set();
let reviewing = false;
let workspace=emptyWorkspace(),config=null,filterState='all',shown=40,refreshing=false,controller=null,stopped=false,generation=0;
function el(tag,text,className){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;}
function button(text,action,className='quiet'){const b=el('button',text,className);b.type='button';b.addEventListener('click',action);return b;}
function message(text,error=false){$('#status').textContent=text;$('#status').className=error?'error':'';}
function dirty(){ $('#storage-status').textContent='Changes are in this tab only. Save or export to keep them.'; }
function manage(open=true){$('#manage').hidden=!open;$('#manage-toggle').setAttribute('aria-expanded',String(open));}
function dateLabel(value){return value?new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'Unknown';}
function options(select,values,defaultText){const value=select.value;select.replaceChildren();const option=el('option',defaultText);option.value='';select.append(option);for(const [id,title]of values){const o=el('option',title);o.value=id;select.append(o);}if([...select.options].some(o=>o.value===value))select.value=value;}
function filters(){return {feed:$('#feed-filter').value,folder:$('#folder-filter').value,state:filterState,query:$('#search').value,dedupe:$('#dedupe').checked,order:$('#sort').value};}
function currentGroups(){return articleGroups(workspace,filters());}
function render(){
  options($('#folder-filter'),[...new Set(workspace.feeds.map(f=>f.folder).filter(Boolean))].sort().map(f=>[f,f]),'All folders');
  options($('#feed-filter'),workspace.feeds.map(f=>[f.id,f.title]),'All feeds');
  const groups=articleGroups(workspace,{dedupe:$('#dedupe').checked});
  $('#desk-count').textContent=groups.length ? String(groups.length) : '';
  $('#all-count').textContent=groups.length;$('#unread-count').textContent=groups.filter(i=>!i.read).length;$('#saved-count').textContent=groups.filter(i=>i.saved).length;
  $('#workspace-summary').textContent=`${workspace.feeds.length} ${workspace.feeds.length===1?'feed':'feeds'} · ${workspace.items.length} captured items · ${groups.filter(i=>!i.read).length} unread groups`;
  $('#refresh-all').disabled=refreshing||!workspace.feeds.some(f=>f.kind==='remote')||!config;
  $('#add-feed button').disabled=!config||stopped;
  $('#read-added').hidden=!workspace.feeds.length;
  $('#load').disabled=refreshing;$('#import-json').disabled=refreshing;$('#clear-read').disabled=refreshing;
  renderManager();renderItems();renderDirectory();
}
function readFeed(id){
  $('#folder-filter').value='';
  $('#feed-filter').value=id;
  $('#search').value='';
  $('[data-state="all"]').click();
  $('#headlines').focus();
  $('#headlines').scrollIntoView({block:'start'});
}
function renderManager(){
  const node=$('#feed-manager');node.replaceChildren();
  for(const feed of workspace.feeds){
    const row=el('article',undefined,'feed-row');const info=el('div',undefined,'feed-info');info.append(el('strong',feed.title),el('small',feed.kind==='local'?'Local XML · no remote refresh':feed.url));
    const times=el('p',`${feed.kind==='local'?'Imported':'Last successful fetch'}: ${dateLabel(feed.fetchedAt)} · Publisher update: ${dateLabel(feed.sourceUpdated)}`,'feed-dates');info.append(times);if(feed.error)info.append(el('p',feed.error,'error'));row.append(info);
    const folder=el('label','Folder'),input=el('input');input.value=feed.folder;input.maxLength=80;input.setAttribute('aria-label',`Folder for ${feed.title}`);input.disabled=refreshing;input.addEventListener('change',()=>{feed.folder=input.value.trim();dirty();render();});folder.append(input);row.append(folder);
    const actions=el('div',undefined,'actions');actions.append(button('Read feed',()=>readFeed(feed.id),'secondary'));if(feed.kind==='remote'){const b=button('Refresh',()=>refreshFeeds([feed.id]),'secondary');b.disabled=refreshing;actions.append(b);}
    const remove=button('Remove',()=>{workspace={...workspace,feeds:workspace.feeds.filter(f=>f.id!==feed.id),items:workspace.items.filter(i=>i.feedId!==feed.id)};generation++;dirty();render();message('Feed and its captured items removed from this tab. A previously saved workspace is unchanged.');});remove.disabled=refreshing;actions.append(remove);row.append(actions);node.append(row);
  }
}
function renderItems(){
  const groups=currentGroups(),visible=groups.slice(0,shown),container=$('#items');container.replaceChildren();
  $('#result-count').textContent=`${groups.length} ${groups.length===1?'item':'items'}${$('#dedupe').checked?' after grouping':''}${groups.length>shown?` · showing ${shown}`:''}`;
  $('#show-more').hidden=groups.length<=shown;$('#mark-visible').disabled=!visible.length;$('#empty').hidden=!!groups.length;
  if(!groups.length){$('#empty h2').textContent=workspace.items.length?'Nothing matches this view.':'Give your feeds a home.';$('#empty p').textContent=workspace.items.length?'Try another folder, switch to All items, or clear your search.':'Add any public RSS or Atom feed, import subscriptions from OPML, or open a local feed file.';}
  for(const item of visible){
    const card=el('article',undefined,`item${item.read?' read':''}`),meta=el('div',undefined,'item-meta');meta.append(el('span',item.sources.join(' · '),'source-name'),el('span',item.published?dateLabel(item.published):item.updated?`Updated ${dateLabel(item.updated)}`:'No publisher date'));card.append(meta);
    const h=el('h2');if(item.url){const a=el('a',item.title);a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer';a.addEventListener('click',()=>{workspace=changeArticleState(workspace,item.ids,'read',true);dirty();render();});h.append(a);}else h.textContent=item.title;card.append(h);
    if(item.summary)card.append(el('p',item.summary,'item-summary'));else card.append(el('p','This feed did not include a summary.','muted'));
    const actions=el('div',undefined,'item-actions');actions.append(button(item.read?'Mark unread':'Mark read',()=>{workspace=changeArticleState(workspace,item.ids,'read',!item.read);dirty();render();}));const save=button(item.saved?'★ Saved':'☆ Save for later',()=>{workspace=changeArticleState(workspace,item.ids,'saved',!item.saved);dirty();render();});save.setAttribute('aria-pressed',String(item.saved));actions.append(save);if(item.ids.length>1)actions.append(el('span',`${item.ids.length} feed copies grouped`,'muted'));if(!item.url)actions.append(el('span','No safe article link','muted'));card.append(actions);container.append(card);
  }
}
// One sequential queue also accepts subscriptions added during a slow fetch.
const pending=[];
function progress(text,error=false){
  message(text,error);
  $('#directory-status').textContent=text;
  $('#directory-status').className=error?'error':'';
  $('#read-added').hidden=!workspace.feeds.length;
}
function subscribe(feeds){
  const existing=new Set(workspace.feeds.map(f=>f.id));
  const result=addFeeds(workspace,feeds);
  if(!result.added){progress('Already subscribed. Use Refresh to check again.');return;}
  workspace=result.workspace;
  dirty();
  render();
  refreshFeeds(workspace.feeds.filter(f=>!existing.has(f.id)).map(f=>f.id));
}
async function refreshFeeds(ids){
  if(!config || stopped)return;
  pending.push(...ids);
  if(refreshing){progress('Added to the reading desk. '+pending.length+' waiting to load.');return;}
  refreshing=true;stopped=false;controller=new AbortController();const token=generation;$('#stop').hidden=false;render();let good=0,bad=0,truncated=0;
  try{while(pending.length){const id=pending.shift();if(stopped||token!==generation)break;const feed=workspace.feeds.find(f=>f.id===id&&f.kind==='remote');if(!feed)continue;progress(`Fetching ${feed.title}… (${good+bad+1} of ${good+bad+1+pending.length})`);
      try{
        const timeout=setTimeout(()=>controller.abort(),25000);let payload;
        try{payload=await requestFeed(feed.url,config,{signal:controller.signal});}finally{clearTimeout(timeout);}
        const capture=parseFeed(payload.data.xml,payload.data.url);if(token!==generation)break;workspace=mergeCapture(workspace,id,capture,payload.fetched_at);good++;if(capture.truncated)truncated++;dirty();
      }catch(e){if(stopped)break;bad++;const current=workspace.feeds.find(f=>f.id===id);if(current)current.error=e.name==='AbortError'?'Request timed out. Last good items kept.':`${e.message} Last good items kept.`;if(controller.signal.aborted)controller=new AbortController();}
      render();
    }
  }finally{
    const interrupted=stopped;
    pending.length=0;refreshing=false;stopped=false;controller=null;$('#stop').hidden=true;render();
    progress(`${interrupted?'Stopped. Use Refresh to try again. ':''}${good} ${good===1?'feed':'feeds'} refreshed, ${bad} failed.${truncated?' Some feeds were limited to 300 entries.':''}${bad?' Open Manage feeds for details or retry. Last good items are retained.':''}`,bad>0);
  }
}
function download(name,type,text){const url=URL.createObjectURL(new Blob([text],{type}));const a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function withStatus(action){try{action();}catch(e){message(e.message,true);}}
async function readFile(input,max,action){const file=input.files[0];if(!file)return;try{if(file.size>max)throw new Error(`File is too large; maximum ${max/1000000} MB.`);await action(await file.text(),file.name);}catch(e){message(`Import rejected: ${e.message} The current workspace was kept.`,true);}finally{input.value='';}}
async function addExample(){try{const response=await fetch('./data/example.xml');if(!response.ok)throw new Error('Example could not load.');const capture=parseFeed(await response.text());const feed={id:'local:example',kind:'local',url:'',title:'Invented example',folder:'Example',fetchedAt:'',sourceUpdated:'',error:''};const result=addFeeds(workspace,[feed]);workspace=mergeCapture(result.workspace,feed.id,capture,new Date().toISOString());dirty();render();message('Invented local example added. These are demonstration headlines, not live news.');}catch(e){message(e.message,true);}}
$('#find-link').addEventListener('click',()=>setDirectoryOpen(true));
$('#quick-add').addEventListener('click',()=>{
  manage();
  $('#feed-url').focus({preventScroll:true});
  $('#reading').scrollIntoView({block:'start'});
});
$('#compact').addEventListener('click',()=>{
  const compact=$('#items').classList.toggle('compact');
  $('#compact').setAttribute('aria-pressed',String(compact));
});
$('#manage-toggle').addEventListener('click',()=>manage($('#manage').hidden));$('#close-manage').addEventListener('click',()=>manage(false));$('#empty-add').addEventListener('click',()=>{manage();$('#feed-url').focus();});
$('#add-feed').addEventListener('submit',e=>{e.preventDefault();withStatus(()=>{const f=makeFeed($('#feed-url').value,'',$('#feed-folder').value);subscribe([f]);$('#feed-url').value='';});});
$('#add-starters').addEventListener('click',()=>{setDirectoryOpen(true);$('#directory').scrollIntoView({behavior:'smooth',block:'start'});$('#directory-search').focus({preventScroll:true});});
$('#refresh-all').addEventListener('click',()=>refreshFeeds(workspace.feeds.filter(f=>f.kind==='remote').map(f=>f.id)));
$('#stop').addEventListener('click',()=>{stopped=true;render();controller?.abort();});
for(const id of ['example','empty-example'])$('#'+id).addEventListener('click',addExample);
for(const b of document.querySelectorAll('[data-state]'))b.addEventListener('click',()=>{filterState=b.dataset.state;shown=40;for(const other of document.querySelectorAll('[data-state]'))other.setAttribute('aria-pressed',String(other===b));renderItems();});
for(const id of ['folder-filter','feed-filter','sort','dedupe'])$('#'+id).addEventListener('change',()=>{shown=40;render();});$('#search').addEventListener('input',()=>{shown=40;renderItems();});
$('#show-more').addEventListener('click',()=>{shown+=40;renderItems();});
$('#mark-visible').addEventListener('click',()=>{workspace=changeArticleState(workspace,currentGroups().slice(0,shown).flatMap(i=>i.ids),'read',true);dirty();render();});
$('#clear-read').addEventListener('click',()=>{const before=workspace.items.length;workspace={...workspace,items:workspace.items.filter(i=>!i.read||i.saved)};dirty();render();message(`${before-workspace.items.length} read, unsaved items removed from this tab. Refresh can re-import items still present in a feed.`);});
$('#save').addEventListener('click',()=>{try{localStorage.setItem(storageKey,JSON.stringify(normalizeWorkspace(workspace)));$('#storage-status').textContent='Saved on this browser/device. Nothing was sent to a server.';}catch(e){$('#storage-status').textContent=`Could not save: ${e.message} Export JSON to keep a backup.`;}});
$('#load').addEventListener('click',()=>withStatus(()=>{const raw=localStorage.getItem(storageKey);if(!raw)throw new Error('No saved workspace on this browser/device.');const clean=normalizeWorkspace(JSON.parse(raw));workspace=clean;generation++;shown=40;render();$('#storage-status').textContent='Saved workspace loaded. No feed was contacted.';}));
$('#forget').addEventListener('click',()=>{try{localStorage.removeItem(storageKey);$('#storage-status').textContent='Saved workspace removed. The open tab is unchanged.';}catch(e){$('#storage-status').textContent=e.message;}});
$('#export-json').addEventListener('click',()=>withStatus(()=>download('feedharbour-workspace.json','application/json',JSON.stringify(normalizeWorkspace(workspace),null,2)+'\n')));
$('#export-opml').addEventListener('click',()=>withStatus(()=>{download('feedharbour-subscriptions.opml','application/xml',exportOPML(workspace));message('Exported public subscriptions and folders. Local XML feeds and reading state are included only in JSON.');}));
$('#import-json').addEventListener('change',e=>readFile(e.target,LIMITS.workspaceBytes,async text=>{const clean=normalizeWorkspace(JSON.parse(text));workspace=clean;generation++;shown=40;render();dirty();message('JSON workspace imported. Nothing was saved or fetched automatically.');}));
$('#import-opml').addEventListener('change',e=>readFile(e.target,LIMITS.xmlBytes,async text=>{const parsed=parseOPML(text),result=addFeeds(workspace,parsed.feeds);workspace=result.workspace;dirty();render();manage();message(`OPML: ${result.added} feeds added, ${result.duplicates+parsed.duplicates} duplicates, ${parsed.skipped.length} unsupported URLs skipped. No feeds were fetched.`);}));
$('#import-xml').addEventListener('change',e=>readFile(e.target,LIMITS.xmlBytes,async text=>{const parsed=parseFeed(text);const feed={id:'local:'+crypto.randomUUID(),kind:'local',url:'',title:parsed.title,folder:'Local imports',fetchedAt:'',sourceUpdated:'',error:''};const result=addFeeds(workspace,[feed]);const next=mergeCapture(result.workspace,feed.id,parsed,new Date().toISOString());workspace=next;dirty();render();message(`Local XML imported: ${parsed.items.length} items${parsed.truncated?' (first 300 only)':''}. No publisher or gateway was contacted.`);}));
render();
try{const r=await fetch('./config.json');if(!r.ok)throw new Error('Configuration could not load.');const c=await r.json();if(!safeURL(c.gateway,'',true))throw new Error('Invalid configuration.');config=c;render();}catch(e){message(`${e.message} Local file imports and reading still work.`,true);}

function setDirectoryOpen(open){$('#directory-content').hidden=!open;$('#directory-toggle').setAttribute('aria-expanded',String(open));$('#directory-toggle').textContent=open?'Hide directory':'Browse feed directory';}
function addRecommendations(ids){
  try{subscribe(directorySubscriptions(directory,ids));}
  catch(e){progress(e.message,true);}
}
// Picks are transient directory IDs, independent from reading and subscription state.
function updatePicks(){
  $('#pick-actions').hidden = !picks.size;
  $('#picked-count').textContent = picks.size + ' selected' +
    (picks.size === LIMITS.feeds ? ' · list full' : '');
  $('#review-picks').textContent = reviewing ? 'Back to results' : 'Review';
  $('#review-picks').setAttribute('aria-pressed',String(reviewing));
  for(const input of document.querySelectorAll('#directory-cards input[data-pick]')){
    input.checked = picks.has(input.dataset.pick);
    input.disabled = !input.checked && picks.size >= LIMITS.feeds;
  }
}
function togglePick(id, checked){
  if(checked && picks.size < LIMITS.feeds) picks.add(id);
  else picks.delete(id);
  if(!reviewing){ updatePicks(); return; }
  if(!picks.size) reviewing=false;
  renderDirectory();
  (picks.size ? $('#review-picks') : $('#directory-search')).focus();
}
$('#review-picks').addEventListener('click',()=>{
  reviewing=!reviewing;
  renderDirectory();
  $('.directory-results').scrollIntoView({block:'start'});
});
$('#clear-picks').addEventListener('click',()=>{
  picks.clear();
  reviewing=false;
  renderDirectory();
  $('#directory-search').focus();
});
$('#download-picks').addEventListener('click',()=>{
  if(!directory || !picks.size) return;
  const feeds=directorySubscriptions(directory,[...picks]);
  download('feedharbour-selection.opml','application/xml',exportOPML({feeds}));
});
$('#clear-search').addEventListener('click',()=>{
  $('#directory-search').value='';
  $('#directory-category').value='';
  $('#directory-search').dispatchEvent(new Event('input'));
  $('#directory-search').focus();
});
let cardsKey='';
function renderDirectory(){
  if(!directory)return;
  const names=new Map(directory.categories.map(c=>[c.id,c.title])),category=$('#directory-category').value,query=$('#directory-search').value;
  const subject=directory.subjects.find(s=>'community-'+s.id===category);
  $('#subject-links').hidden=!subject;
  for(const b of $('#subject-shortcuts').children)b.setAttribute('aria-pressed',String(b.value===category));
  if(subject){
    $('#community-link').href='https://coolcode.ca/directory/#'+subject.id;
    $('#channel-link').href='https://coolcode.ca/channelqueue/?subject='+subject.id;
  }
  $('#clear-search').hidden = reviewing || (!category && !query);
  const matches=reviewing ? directory.feeds.filter(f=>picks.has(f.id)) : directoryMatches(directory,{category,query});
  const subscribed=new Set(workspace.feeds.filter(f=>f.kind==='remote').map(f=>f.url));
  $('#directory-meta').textContent=`${directory.feeds.length} checked feeds across ${directory.categories.length} topics and ${directory.subjects.length} community lists · Directory edited ${new Date(directory.reviewed_at).toLocaleDateString(undefined,{dateStyle:'medium'})}`;
  $('#directory-count').textContent=reviewing ? 'Your feed list' : `${matches.length} ${matches.length===1?'recommendation':'recommendations'}${matches.length>directoryShown?` · showing ${directoryShown}`:''}`;
  $('#directory-more').hidden=reviewing||matches.length<=directoryShown;$('#directory-empty').hidden=matches.length!==0;
  const pack=directoryMatches(directory,{category});const packButton=$('#add-topic');packButton.hidden=reviewing||!category||!!query.trim();packButton.textContent=`Add ${pack.length} feeds in this ${subject?"list":"topic"}`;packButton.disabled=!config||stopped||pack.every(f=>subscribed.has(f.url));
  const cards=$('#directory-cards');
  // Updating a subscription must preserve open source notes and keyboard focus.
  const key=JSON.stringify([category,query,directoryShown,reviewing?[...picks]:null]);
  if(key!==cardsKey){
    cardsKey=key;
    cards.replaceChildren();
    for(const f of (reviewing ? matches : matches.slice(0,directoryShown))){
      const card=el('article',undefined,'recommendation');card.dataset.feedId=f.id;
      const pick=el('label',undefined,'pick');
      const box=el('input');
      box.type='checkbox';
      box.dataset.pick=f.id;
      box.setAttribute('aria-label','Select '+f.title+' for OPML export');
      box.addEventListener('change',()=>togglePick(f.id,box.checked));
      pick.append(box,'Select');
      const line=el('div',undefined,'card-top');
      line.append(el('p',names.get(f.category),'recommendation-topic'),pick);
      card.append(line,el('h3',f.title),el('p',f.description,'recommendation-description'));
      const tags=el('p',f.tags.join(' · '),'recommendation-tags');card.append(tags);
      const actions=el('div',undefined,'recommendation-actions');const add=button('+ Add feed',()=>{
        const feed=workspace.feeds.find(item=>item.url===f.url);
        if(feed) readFeed(feed.id);
        else addRecommendations([f.id]);
      },'secondary');
      add.dataset.url=f.url;actions.append(add);
      const source=el('a','Publisher');source.href=f.site;source.target='_blank';source.rel='noopener noreferrer';source.referrerPolicy='no-referrer';actions.append(source);card.append(actions);
      const check=el('details',undefined,'recommendation-check');check.append(el('summary',`${f.verification.format} · checked ${new Date(f.verification.checked_at).toLocaleDateString(undefined,{month:'short',day:'numeric'})}`));check.append(el('p',`${f.verification.entry_count} entries were returned at verification. Latest dated entry: ${f.verification.latest_entry_at?new Date(f.verification.latest_entry_at).toLocaleDateString():'unknown'}. This is a past availability check, not a live news update.`));const feedLink=el('a','Feed XML');feedLink.href=f.url;feedLink.target='_blank';feedLink.rel='noopener noreferrer';feedLink.referrerPolicy='no-referrer';check.append(feedLink);card.append(check);cards.append(card);
    }
  }
  updatePicks();
  for(const b of cards.querySelectorAll('button[data-url]')){
    const added=subscribed.has(b.dataset.url);
    const label=added?'Read feed':'+ Add feed';
    if(b.textContent!==label)b.textContent=label;
    b.disabled=!added&&(!config||stopped);
  }
}
function setupSubjects(){
  const select=$('#directory-category');
  for(const [label,items] of [['Community reading lists',directory.subjects],['CoolCode topics',directory.categories]]){
    const group=el('optgroup');group.label=label;
    for(const item of items){
      const value=item.feeds?'community-'+item.id:item.id;
      group.append(new Option(`${item.title} (${directoryMatches(directory,{category:value}).length})`,value));
    }
    select.append(group);
  }
  const initial=new URLSearchParams(location.search).get('subject');
  if(directory.subjects.some(s=>s.id===initial))select.value='community-'+initial;
  for(const item of directory.subjects){
    const b=button(item.title,()=>{
      select.value=select.value===b.value?'':b.value;
      $('#directory-search').value='';
      select.dispatchEvent(new Event('change'));
    },'secondary');
    b.value='community-'+item.id;b.setAttribute('aria-controls','directory-cards');
    $('#subject-shortcuts').append(b);
  }
}
$('#directory-toggle').addEventListener('click',()=>setDirectoryOpen($('#directory-content').hidden));
for(const id of ['directory-category','directory-search'])$('#'+id).addEventListener(id==='directory-search'?'input':'change',()=>{reviewing=false;directoryShown=12;renderDirectory();});
$('#directory-more').addEventListener('click',()=>{directoryShown+=12;renderDirectory();});
$('#add-topic').addEventListener('click',()=>{if(directory){const category=$('#directory-category').value;if(category)addRecommendations(directoryMatches(directory,{category}).map(f=>f.id));}});
try{const r=await fetch('./data/feed-directory.json');if(!r.ok)throw new Error('Directory could not load.');directory=normalizeDirectory(await r.json());setupSubjects();renderDirectory();}catch(e){$('#directory-meta').textContent=`${e.message} You can still add your own feeds or import OPML below.`;$('#directory-content').hidden=true;$('#directory-toggle').disabled=true;}

// An explicit directory link opens the weekly capture in this tab. No publisher is contacted.
const smallWebSelection = new URLSearchParams(location.search).get('smallweb');
if (smallWebSelection) {
  try {
    const responses = await Promise.all([fetch('./data/small-web-sites.json'), fetch('./data/small-web.json')]);
    if (!responses.every(response => response.ok)) throw new Error('The weekly capture could not be loaded.');
    const [sites, snapshot] = await Promise.all(responses.map(response => response.json()));
    const selected = sites.filter(site => (smallWebSelection === 'all' || site.id === smallWebSelection) && snapshot.captures[site.id]?.items?.length);
    if (!selected.length) throw new Error('No captured site matches this link. Browse Small Web North to pick a publisher.');
    let next = workspace;
    for (const site of selected) {
      const capture = snapshot.captures[site.id];
      const feed = makeFeed(site.feed, site.name, 'Small Web North');
      next = mergeCapture(addFeeds(next, [feed]).workspace, feed.id, {title: site.name, items: capture.items}, capture.last_success_at);
    }
    workspace = next;
    setDirectoryOpen(false);
    dirty();
    render();
    const retained = selected.filter(site => snapshot.captures[site.id].status !== 'ok').length;
    message(`Small Web North · ${selected.length === 1 ? selected[0].name : selected.length + ' publishers'}. Weekly capture checked ${snapshot.checked_at.slice(0, 10)} UTC. Open a headline to read the original.` + (retained ? ` ${retained} unavailable feed(s) show an earlier capture.` : ''));
    $('#reading').focus({preventScroll:true});
    $('#reading').scrollIntoView();
  } catch (error) {
    message(error.message, true);
  }
}

// This preview has no subscription, saved copy, export or reading flags.
{
  const box=$('#globe'),load=$('#globe-load'),status=$('#globe-status'),list=$('#globe-list');
  const filter=$('#globe-filter'),more=$('#globe-more');
  let rows=[],count=6,request=null,checked='';
  function draw(){
    const q=filter.value.trim().toLowerCase();
    const matches=rows.filter(x=>(x.title+' '+x.summary).toLowerCase().includes(q));
    list.replaceChildren();
    for(const row of matches.slice(0,count)){
      const item=el('li'),link=el('a',row.title);
      link.href=row.url;link.target='_blank';link.rel='noreferrer noopener';
      item.append(link);
      if(row.summary)item.append(el('p',row.summary));
      list.append(item);
    }
    status.textContent=matches.length
      ? 'Showing '+list.children.length+' of '+matches.length+' · Feed checked '+dateLabel(checked)
      : 'No matches in these headlines. Try another word.';
    more.hidden=matches.length<=count;
  }
  function resetPreview(){
    request?.abort();request=null;rows=[];filter.value='';count=6;list.replaceChildren();
    status.textContent='';more.hidden=true;$('#globe-search').hidden=true;
    load.disabled=!config;load.textContent='Load Canadian headlines';
  }
  load.disabled=!config;
  load.onclick=async()=>{
    resetPreview();
    const current=request=new AbortController();
    const timer=setTimeout(()=>current.abort(),20000);
    status.textContent='Checking the Canada feed…';load.disabled=true;
    try{
      const reply=await requestFeed($('#globe-source').href,config,{signal:current.signal});
      if(current!==request)return;
      rows=globeHeadlines(reply.data.xml);checked=reply.fetched_at;
      $('#globe-search').hidden=false;load.textContent='Refresh headlines';draw();
    }catch{
      if(current===request)status.textContent='Unable to load the Canada feed. Try the publisher link or check again later.';
    }finally{
      clearTimeout(timer);
      if(current===request){load.disabled=false;request=null;}
    }
  };
  filter.oninput=()=>{count=6;draw();};
  more.onclick=()=>{count+=6;draw();list.children[count-6]?.querySelector('a')?.focus();};
  box.ontoggle=()=>{if(!box.open)resetPreview();};
  window.addEventListener('pagehide',resetPreview);
  if(location.hash==='#globe')box.open=true;
}
