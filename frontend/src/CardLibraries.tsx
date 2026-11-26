import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError} from './i18n';
import {SavedCardEditor} from './SavedCardEditor';
import type {SavedCopy, SavedDetail} from './savedCards';
export {LayoutTemplates} from './LayoutTemplates';

type Card = {id:string;title:string;parent_id:string|null};
type Project = {id:string;cards:Card[]};
type SavedCard = SavedDetail;
type Props = {
 project:Project;
 busy:boolean;
 api:(path:string,method?:string,body?:unknown)=>Promise<any>;
 act:(fn:()=>Promise<unknown>)=>Promise<void>;
 refresh:()=>Promise<void>;
 notify:(message:InterfaceError)=>void;
 showBoard:()=>void;
};

export function SavedCards({project,busy,api,act,refresh,notify,showBoard}:Props){
 const {t}=useTranslation(undefined,{i18n});
 const [saved,setSaved]=useState<SavedCard[]>([]),[loaded,setLoaded]=useState(false),[cardId,setCardId]=useState(''),[connection,setConnection]=useState('');
 const [includeArchived,setIncludeArchived]=useState(false),[filter,setFilter]=useState(''),[editing,setEditing]=useState<SavedCopy|null>(null),[revisions,setRevisions]=useState<Record<string,number>>({});
 const selected=project.cards.find(card=>card.id===cardId);
 const providerLabel=(provider:string)=>provider==='openai'?'OpenAI Images':provider==='comfyui'?'ComfyUI':provider;
 async function load(){const items:SavedCard[]=await api(includeArchived?'/saved-cards?include_archived=true':'/saved-cards');setSaved(items);setLoaded(true);}
 useEffect(()=>{void act(load);},[includeArchived]);
 return <section className="template-controls">
  <h2>{t('components.savedCards.heading')}</h2>
  <p className="muted">{t('components.savedCards.explanation')}</p>
  <form onSubmit={e=>{e.preventDefault();void act(async()=>{await api('/saved-cards','POST',{card_id:cardId,include_connection:connection==='include'});await load();await refresh();setCardId('');setConnection('');notify(new InterfaceError('components.savedCards.saved'));});}}>
   <label>{t('components.savedCards.chooseCurrent')}<select required value={cardId} onChange={e=>{setCardId(e.target.value);setConnection('');}}><option value="">{t('components.savedCards.choose')}</option>{project.cards.map(card=><option key={card.id} value={card.id}>{card.title}</option>)}</select></label>
   {selected?.parent_id&&<label>{t('cardOptions.saveConnection')}<select required value={connection} onChange={e=>setConnection(e.target.value)}><option value="">{t('cardOptions.chooseSave')}</option><option value="include">{t('cardOptions.connectionMetadata')}</option><option value="omit">{t('cardOptions.withoutConnection')}</option></select></label>}
   <button type="submit" disabled={busy||!selected||(!!selected.parent_id&&!connection)}>{t('components.savedCards.save')}</button>
  </form>
  <div className="saved-library-filter"><input type="search" aria-label={t('components.savedHistory.filter')} placeholder={t('components.savedHistory.filter')} value={filter} onChange={e=>setFilter(e.target.value)}/><label><input type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/>{t('components.savedHistory.includeArchived')}</label></div>
  {loaded&&(saved.length===0?<p className="muted">{t('components.savedCards.empty')}</p>:<div className="saved-card-list">{saved.filter(item=>item.card.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase())).map(item=><article className="model-manager-row saved-library-card" key={item.id}>
   <div className="saved-library-heading"><h3>{item.card.title}</h3><span className="saved-library-status">{item.archived?t('components.savedHistory.archivedLabel'):t('components.layouts.revisionNumber',{number:formatNumber(item.revision||1)})}</span></div>
   <p className="muted">{item.connection_metadata?t('components.savedCards.connection',{provider:providerLabel(item.card.provider),title:item.connection_metadata.parent_card.title}):providerLabel(item.card.provider)}</p>
   <p>{item.card.prompt}</p><p className="muted">{t('components.savedHistory.historyHelp')}</p>
   <label>{t('components.savedHistory.revision')}<select value={revisions[item.id]||item.revision||1} onChange={e=>setRevisions(values=>({...values,[item.id]:Number(e.target.value)}))}>{[...(item.revisions||[{revision:1}])].reverse().map(rev=><option key={rev.revision} value={rev.revision}>{t(rev.revision===(item.revision||1)?'components.savedHistory.latestRevision':'components.layouts.revisionNumber',{number:formatNumber(rev.revision)})}</option>)}</select></label>
   <div className="actions"><button type="button" disabled={busy||item.archived} onClick={()=>void act(async()=>{const number=revisions[item.id]||item.revision||1;await api('/projects/'+project.id+'/saved-cards/'+item.id,'POST',number===(item.revision||1)?undefined:{revision:number});await refresh();notify(new InterfaceError('components.savedCards.added'));showBoard();})}>{t('components.savedCards.add')}</button>
   <button type="button" disabled={busy} onClick={()=>{const rev=revisions[item.id]||item.revision||1;const selected=item.revisions?.find(version=>version.revision===rev)?.card||item.card;setEditing({...selected,id:item.id,parent_id:null,saved_source:{saved_card_id:item.id,revision:rev}});}}>{t('components.savedHistory.inspect')}</button>
   {item.archived?<button type="button" disabled={busy} onClick={()=>void act(async()=>{await api('/saved-cards/'+item.id+'/restore','POST');await load();await refresh();})}>{t('components.savedHistory.restoreSource')}</button>:<button type="button" className="danger" disabled={busy} onClick={()=>{if(window.confirm(t('components.savedCards.confirmDelete')))void act(async()=>{await api('/saved-cards/'+item.id,'DELETE');await load();await refresh();notify(new InterfaceError('components.savedCards.deleted'));});}}>{t('components.savedCards.delete')}</button>}</div>
  </article>)}</div>)}
  {editing&&<SavedCardEditor key={editing.id} card={editing} api={api} libraryMode onClose={()=>setEditing(null)} onSaved={async()=>{await load();await refresh();notify(new InterfaceError('components.savedHistory.saved'));}}/>}
 </section>;
}
