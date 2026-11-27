import React, {useEffect, useRef, useState} from 'react';
import {MoreHorizontal, X} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {interfaceError} from './i18n';
import {SavedIndicators} from './SavedCardEditor';
import './character-library.css';

export type CharacterSummary = {id:string;name:string;created?:string;last_edited_at?:string;saved_card_changes?:number};
type Action = 'rename'|'duplicate'|'createFrom'|'delete';
type Props = {
 characters:CharacterSummary[]; activeId?:string; busy:boolean;
 onOpen:(id:string)=>void;
 onAction:(action:Action, character:CharacterSummary, name:string)=>Promise<void>;
 loadTrash:()=>Promise<CharacterSummary[]>;
 onRestore:(id:string)=>Promise<void>;
};

export function CharacterLibrary({characters,activeId,busy,onOpen,onAction,loadTrash,onRestore}:Props){
 const {t}=useTranslation();
 const [menu,setMenu]=useState<string|null>(null);
 const [dialog,setDialog]=useState<{action:Action;character:CharacterSummary}|null>(null);
 const [trashOpen,setTrashOpen]=useState(false),[trash,setTrash]=useState<CharacterSummary[]>([]);
 const [name,setName]=useState(''),[pending,setPending]=useState(false);
 const [error,setError]=useState<unknown>(null);
 const menuRef=useRef<HTMLDivElement>(null), triggerRef=useRef<HTMLButtonElement|null>(null);
 const dialogRef=useRef<HTMLElement>(null), returnFocus=useRef<HTMLElement|null>(null);
 const isDialogOpen=!!dialog||trashOpen;

 useEffect(()=>{
  if(!menu)return;
  menuRef.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
  const outside=(event:PointerEvent)=>{if(!menuRef.current?.contains(event.target as Node))setMenu(null);};
  document.addEventListener('pointerdown',outside);
  return()=>document.removeEventListener('pointerdown',outside);
 },[menu]);
 useEffect(()=>{
  if(!isDialogOpen)return;
  const node=dialogRef.current;
  (node?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)')||node)?.focus();
  const keydown=(event:KeyboardEvent)=>{
   if(event.key==='Escape'&&!pending){event.preventDefault();setDialog(null);setTrashOpen(false);}
   if(event.key==='Tab'&&node){
    const items=Array.from(node.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [href]'));
    if(!items.length){event.preventDefault();return;}
    const first=items[0],last=items[items.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
   }
  };
  document.addEventListener('keydown',keydown);
  return()=>document.removeEventListener('keydown',keydown);
 },[isDialogOpen,pending]);
 useEffect(()=>{if(!isDialogOpen&&returnFocus.current){if(returnFocus.current.isConnected)returnFocus.current.focus();else document.querySelector<HTMLElement>('.trash-link')?.focus();returnFocus.current=null;}},[isDialogOpen]);
 function showAction(action:Action,character:CharacterSummary){
  returnFocus.current=triggerRef.current;
  setError(null);
  setMenu(null);setName(action==='rename'?character.name:t('workspace.characterCopyName',{name:character.name}));
  setDialog({action,character});
 }
 async function openTrash(){
  returnFocus.current=document.activeElement as HTMLElement;
  setError(null);
  setTrashOpen(true);setPending(true);
  try{setTrash(await loadTrash());}catch(error){setError(error);}finally{setPending(false);}
 }
 async function submit(){
  if(!dialog)return;
  setError(null);
  setPending(true);
  try{await onAction(dialog.action,dialog.character,name.trim());setDialog(null);}catch(error){setError(error);}finally{setPending(false);}
 }
 const title=dialog?t(`workspace.characterActions.${dialog.action}`):t('workspace.trash');
 return <>
  <div className="project-list">{characters.map(character=><div className="project-row" key={character.id}>
   <button className={'project '+(activeId===character.id?'active':'')} onClick={()=>onOpen(character.id)}><span className="avatar">{character.name.charAt(0).toUpperCase()}</span>{' '}<span className="project-name">{character.name}<SavedIndicators count={character.saved_card_changes}/></span></button>
   <div className="character-menu" ref={menu===character.id?menuRef:undefined}>
    <button className="icon character-menu-trigger" aria-label={t('workspace.characterMenu',{name:character.name})} aria-haspopup="menu" aria-expanded={menu===character.id} onClick={event=>{triggerRef.current=event.currentTarget;setMenu(menu===character.id?null:character.id);}} onKeyDown={event=>{if(event.key==='ArrowDown'){event.preventDefault();triggerRef.current=event.currentTarget;setMenu(character.id);}}}><MoreHorizontal size={18}/></button>
    {menu===character.id&&<div className="character-menu-popup" role="menu" onKeyDown={event=>{const items=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)'));const index=items.indexOf(document.activeElement as HTMLButtonElement);if(event.key==='Escape'){event.preventDefault();setMenu(null);triggerRef.current?.focus();}else if(event.key==='Tab'){setMenu(null);}else if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Home'||event.key==='End'){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?items.length-1:event.key==='ArrowDown'?(index+1)%items.length:(index<=0?items.length-1:index-1);items[next]?.focus();}}}>
     {(['rename','duplicate','createFrom','delete'] as const).map(action=><button type="button" role="menuitem" key={action} onClick={()=>showAction(action,character)}>{t(`workspace.characterActions.${action}`)}</button>)}
     <button type="button" role="menuitem" disabled title={t('workspace.characterVariantUnavailable')}>{t('workspace.characterActions.variant')}</button>
    </div>}
   </div>
  </div>)}</div>
  <button className="trash-link" onClick={()=>void openTrash()}><span>{t('workspace.trash')}</span></button>
  {isDialogOpen&&<div className="overlay" onPointerDown={event=>{if(event.target===event.currentTarget&&!pending){setDialog(null);setTrashOpen(false);}}}><section ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
   <div className="modal-heading"><h2>{title}</h2><button className="icon" aria-label={t('workspace.closeDialog')} disabled={pending} onClick={()=>{setDialog(null);setTrashOpen(false);}}><X/></button></div>
   {!!error&&<div className="character-dialog-error" role="alert">{interfaceError(error)}</div>}
   {dialog?<form onSubmit={event=>{event.preventDefault();void submit();}}>
    <p>{t(`workspace.characterActionHelp.${dialog.action}`,{name:dialog.character.name})}</p>
    {dialog.action!=='delete'&&<label>{t('workspace.characterName')}<input autoFocus required value={name} onChange={event=>setName(event.target.value)} /></label>}
    <div className="form-actions"><button type="button" disabled={pending} onClick={()=>setDialog(null)}>{t('workspace.cancel')}</button><button className="primary" disabled={pending||busy||(dialog.action!=='delete'&&!name.trim())}>{title}</button></div>
   </form>:<><p>{t('workspace.trashHelp')}</p>{!trash.length&&!pending&&!error&&<p>{t('workspace.trashEmpty')}</p>}<ul className="trash-list">{trash.map(character=><li key={character.id}><span>{character.name}</span><button disabled={pending} onClick={()=>{setError(null);setPending(true);void onRestore(character.id).then(()=>setTrash(items=>items.filter(item=>item.id!==character.id))).catch(setError).finally(()=>setPending(false));}}>{t('workspace.restoreCharacter',{name:character.name})}</button></li>)}</ul></>}
  </section></div>}
 </>;
}
