import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Bookmark, MoreHorizontal, Trash2, X} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import i18n, {interfaceError} from './i18n';
import './card-options.css';

type Props = {
 title:string;
 hasParent:boolean;
 busy:boolean;
 onDelete:()=>Promise<void>;
 onSave:(includeConnection:boolean)=>Promise<void>;
};

export function CardOptions({title,hasParent,busy,onDelete,onSave}:Props){
 const {t}=useTranslation(undefined,{i18n});
 const [open,setOpen]=useState(false),[dialog,setDialog]=useState<'delete'|'save'|null>(null);
 const [connection,setConnection]=useState<''|'include'|'omit'>(''),[pending,setPending]=useState(false),[error,setError]=useState<{value:unknown}|null>(null);
 const container=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const dialogTitle=useId();
 useEffect(()=>{
  if(!open)return;
  function dismiss(event:MouseEvent){if(!container.current?.contains(event.target as Node))setOpen(false);}
  function escape(event:KeyboardEvent){if(event.key==='Escape'){setOpen(false);trigger.current?.focus();}}
  document.addEventListener('mousedown',dismiss);
  document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('mousedown',dismiss);document.removeEventListener('keydown',escape);};
 },[open]);
 function show(next:'delete'|'save'){setOpen(false);setConnection('');setError(null);setDialog(next);}
 function close(){setDialog(null);trigger.current?.focus();}
 async function submit(){
  setError(null);setPending(true);
  try{
   if(dialog==='delete')await onDelete();
   else if(dialog==='save')await onSave(connection==='include');
   setDialog(null);
  }catch(e){setError({value:e});}
  finally{setPending(false);}
 }
 return <>
  <div className="card-options" ref={container}>
   <button ref={trigger} type="button" className="icon" aria-label={t('cardOptions.optionsFor',{title})} aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}><MoreHorizontal size={18}/></button>
   {open&&<div className="card-options-menu" role="menu">
    <button type="button" role="menuitem" onClick={()=>show('save')}><Bookmark size={15}/>{t('cardOptions.save')}</button>
    <button type="button" role="menuitem" onClick={()=>show('delete')}><Trash2 size={15}/>{t('cardOptions.delete')}</button>
   </div>}
  </div>
  {dialog&&createPortal(<div className="overlay"><section className="modal" role="dialog" aria-modal="true" aria-labelledby={dialogTitle} onKeyDown={e=>{if(e.key==='Escape'&&!pending)close();}}>
   <div className="modal-heading"><h2 id={dialogTitle}>{dialog==='delete'?t('cardOptions.deleteTitle'):t('cardOptions.save')}</h2><button type="button" className="icon" aria-label={t('common.closeDialog')} disabled={pending} onClick={close}><X/></button></div>
   <p>{t(dialog==='delete'?'cardOptions.deleteDescription':'cardOptions.saveDescription',{title})}</p>
   {error&&<div role="alert" className="alert">{interfaceError(error.value,'cardOptions.updateFailed')}</div>}
   <form onSubmit={e=>{e.preventDefault();void submit();}}>
    {dialog==='save'&&hasParent&&<label>{t('cardOptions.saveConnection')}<select autoFocus required value={connection} onChange={e=>setConnection(e.target.value as ''|'include'|'omit')}><option value="">{t('cardOptions.chooseSave')}</option><option value="include">{t('cardOptions.connectionMetadata')}</option><option value="omit">{t('cardOptions.withoutConnection')}</option></select><span className="muted">{t('cardOptions.connectionExplanation')}</span></label>}
    <div className="modal-actions"><button type="button" autoFocus={dialog==='delete'||!hasParent} disabled={pending} onClick={close}>{t('common.cancel')}</button><button className={dialog==='delete'?'danger':'primary'} disabled={pending||busy||(dialog==='save'&&hasParent&&!connection)}>{t(dialog==='delete'?'cardOptions.delete':'cardOptions.save')}</button></div>
   </form>
  </section></div>,document.body)}
 </>;
}
