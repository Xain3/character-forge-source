import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError} from './i18n';

type Card = {id:string;title:string;parent_id:string|null};
type Project = {id:string;cards:Card[]};
type Template = {id:string;name:string;builtin:boolean;card_count:number};
type SavedCard = {id:string;card:{title:string;provider:string};connection_metadata:{parent_card:{title:string}}|null};
type Props = {
 project:Project;
 busy:boolean;
 api:(path:string,method?:string,body?:unknown)=>Promise<any>;
 act:(fn:()=>Promise<unknown>)=>Promise<void>;
 refresh:()=>Promise<void>;
 notify:(message:InterfaceError)=>void;
 showBoard:()=>void;
};

export function LayoutTemplates({project,busy,api,act,refresh,notify,showBoard}:Props){
 const {t}=useTranslation(undefined,{i18n});
 const [templates,setTemplates]=useState<Template[]>([]),[chosen,setChosen]=useState('basic'),[name,setName]=useState('');
 async function load(){const items:Template[]=await api('/card-templates');setTemplates(items);}
 useEffect(()=>{void act(load);},[]);
 return <section className="template-controls">
  <h2>{t('components.layouts.heading')}</h2>
  <p className="muted">{t('components.layouts.explanation')}</p>
  <label>{t('components.layouts.choose')}<select value={chosen} onChange={e=>setChosen(e.target.value)}>{templates.map(template=><option value={template.id} key={template.id}>{t('components.layouts.option',{name:template.builtin&&template.id==='basic'?t('components.layouts.basic'):template.name,count:template.card_count,formattedCount:formatNumber(template.card_count)})}</option>)}</select></label>
  <div className="actions"><button type="button" className="primary" disabled={busy||!templates.some(t=>t.id===chosen)} onClick={()=>void act(async()=>{await api('/projects/'+project.id+'/card-templates/'+chosen,'POST');await refresh();notify(new InterfaceError('components.layouts.added'));showBoard();})}>{t('components.layouts.add')}</button>{templates.some(t=>t.id===chosen&&!t.builtin)&&<button type="button" className="danger" disabled={busy} onClick={()=>{if(window.confirm(t('components.layouts.confirmDelete')))void act(async()=>{await api('/card-templates/'+chosen,'DELETE');await load();setChosen('basic');});}}>{t('components.layouts.delete')}</button>}</div>
  <form onSubmit={e=>{e.preventDefault();void act(async()=>{const saved:Template=await api('/card-templates','POST',{name,project_id:project.id});await load();setChosen(saved.id);setName('');notify(new InterfaceError('components.layouts.saved'));});}}><label>{t('components.layouts.saveCurrent')}<input value={name} onChange={e=>setName(e.target.value)} maxLength={120} required placeholder={t('components.layouts.name')}/></label><button type="submit" disabled={busy||!project.cards.length||!name.trim()}>{t('components.layouts.save')}</button></form>
 </section>;
}

export function SavedCards({project,busy,api,act,refresh,notify,showBoard}:Props){
 const {t}=useTranslation(undefined,{i18n});
 const [saved,setSaved]=useState<SavedCard[]>([]),[loaded,setLoaded]=useState(false),[cardId,setCardId]=useState(''),[connection,setConnection]=useState('');
 const selected=project.cards.find(card=>card.id===cardId);
 const providerLabel=(provider:string)=>provider==='openai'?'OpenAI Images':provider==='comfyui'?'ComfyUI':provider;
 async function load(){const items:SavedCard[]=await api('/saved-cards');setSaved(items);setLoaded(true);}
 useEffect(()=>{void act(load);},[]);
 return <section className="template-controls">
  <h2>{t('components.savedCards.heading')}</h2>
  <p className="muted">{t('components.savedCards.explanation')}</p>
  <form onSubmit={e=>{e.preventDefault();void act(async()=>{await api('/saved-cards','POST',{card_id:cardId,include_connection:connection==='include'});await load();setCardId('');setConnection('');notify(new InterfaceError('components.savedCards.saved'));});}}>
   <label>{t('components.savedCards.chooseCurrent')}<select required value={cardId} onChange={e=>{setCardId(e.target.value);setConnection('');}}><option value="">{t('components.savedCards.choose')}</option>{project.cards.map(card=><option key={card.id} value={card.id}>{card.title}</option>)}</select></label>
   {selected?.parent_id&&<label>{t('cardOptions.saveConnection')}<select required value={connection} onChange={e=>setConnection(e.target.value)}><option value="">{t('cardOptions.chooseSave')}</option><option value="include">{t('cardOptions.connectionMetadata')}</option><option value="omit">{t('cardOptions.withoutConnection')}</option></select></label>}
   <button type="submit" disabled={busy||!selected||(!!selected.parent_id&&!connection)}>{t('components.savedCards.save')}</button>
  </form>
  {loaded&&(saved.length===0?<p className="muted">{t('components.savedCards.empty')}</p>:<div className="saved-card-list">{saved.map(item=><article className="model-manager-row" key={item.id}><h3>{item.card.title}</h3><p className="muted">{item.connection_metadata?t('components.savedCards.connection',{provider:providerLabel(item.card.provider),title:item.connection_metadata.parent_card.title}):providerLabel(item.card.provider)}</p><div className="actions"><button type="button" disabled={busy} onClick={()=>void act(async()=>{await api('/projects/'+project.id+'/saved-cards/'+item.id,'POST');await refresh();notify(new InterfaceError('components.savedCards.added'));showBoard();})}>{t('components.savedCards.add')}</button><button type="button" className="danger" disabled={busy} onClick={()=>{if(window.confirm(t('components.savedCards.confirmDelete')))void act(async()=>{await api('/saved-cards/'+item.id,'DELETE');await load();notify(new InterfaceError('components.savedCards.deleted'));});}}>{t('components.savedCards.delete')}</button></div></article>)}</div>)}
 </section>;
}
