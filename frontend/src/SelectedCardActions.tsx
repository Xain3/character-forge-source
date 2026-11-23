import React, {useEffect, useRef, useState} from 'react';
import {Bookmark, ChevronDown, Layers, Tag, Trash2, X} from 'lucide-react';
import './selected-card-actions.css';

type Props = {
 selected:string[];
 cards:{id:string;title:string;parent_id:string|null}[];
 busy:boolean;
 onTag:(tag:string)=>Promise<void>;
 onDelete:()=>Promise<void>;
 onSaveCards:(includeConnection:boolean)=>Promise<void>;
 onSaveTemplate:(name:string,parentPolicy:'include'|'disconnect'|'require_selected')=>Promise<void>;
};

type Dialog = 'tag'|'delete'|'save'|'template';
export function SelectedCardActions({selected,cards,busy,onTag,onDelete,onSaveCards,onSaveTemplate}:Props){
 const [open,setOpen]=useState(false),[dialog,setDialog]=useState<Dialog|null>(null);
 const [tag,setTag]=useState(''),[name,setName]=useState(''),[parentPolicy,setParentPolicy]=useState<''|'include'|'disconnect'>(''),[connection,setConnection]=useState<'include'|'omit'|''>(''),[pending,setPending]=useState(false),[error,setError]=useState('');
 const menu=useRef<HTMLDivElement>(null);
 const selectedCards=cards.filter(card=>selected.includes(card.id));
 const externalParents=selectedCards.filter(card=>card.parent_id&&!selected.includes(card.parent_id));
 const hasConnections=selectedCards.some(card=>card.parent_id);
 useEffect(()=>{
  if(!open)return;
  function dismiss(event:MouseEvent){if(!menu.current?.contains(event.target as Node))setOpen(false);}
  function escape(event:KeyboardEvent){if(event.key==='Escape'){setOpen(false);menu.current?.querySelector('button')?.focus();}}
  document.addEventListener('mousedown',dismiss);document.addEventListener('keydown',escape);
  return ()=>{document.removeEventListener('mousedown',dismiss);document.removeEventListener('keydown',escape);};
 },[open]);
 useEffect(()=>{if(!selected.length)setOpen(false);},[selected.length]);
 async function submit(){
  setError('');setPending(true);
  try{
   if(dialog==='tag')await onTag(tag.trim());
   else if(dialog==='delete')await onDelete();
   else if(dialog==='save')await onSaveCards(connection==='include');
   else if(dialog==='template')await onSaveTemplate(name.trim(),externalParents.length?(parentPolicy||'require_selected'):'require_selected');
   setDialog(null);setTag('');setName('');
  }catch(e){setError(e instanceof Error?e.message:'Could not update selected cards.');}
  finally{setPending(false);}
 }
 function showDialog(next:Dialog){setOpen(false);setError('');setName('');setParentPolicy('');setConnection('');setDialog(next);}
 const title=dialog==='tag'?'Add tag to selected cards':dialog==='delete'?'Delete selected cards?':dialog==='save'?'Save cards':'Save cards as new template';
 const submitLabel=dialog==='tag'?'Add tag':dialog==='delete'?'Delete cards':dialog==='save'?'Save cards':'Save template';
 const invalid=dialog==='tag'&&!tag.trim()||dialog==='template'&&(!name.trim()||!!externalParents.length&&!parentPolicy)||dialog==='save'&&hasConnections&&!connection;
 return <>
  <div className="selected-actions" ref={menu}>
   <button type="button" className="secondary selected-actions-trigger" aria-label="Selected card actions" aria-expanded={open} aria-haspopup="menu" disabled={busy||!selected.length} onClick={()=>setOpen(!open)}><ChevronDown size={16}/></button>
   {open&&<div className="selected-actions-menu" role="menu">
    <button type="button" role="menuitem" onClick={()=>showDialog('tag')}><Tag size={15}/>Add tag</button>
    <button type="button" role="menuitem" onClick={()=>showDialog('template')}><Layers size={15}/>Save cards as new template</button>
    <button type="button" role="menuitem" onClick={()=>showDialog('save')}><Bookmark size={15}/>Save cards</button>
    <button type="button" role="menuitem" onClick={()=>showDialog('delete')}><Trash2 size={15}/>Delete selected</button>
   </div>}
  </div>
  {dialog&&<div className="overlay"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="selected-actions-title" onKeyDown={e=>{if(e.key==='Escape'&&!pending)setDialog(null);}}>
   <div className="modal-heading"><h2 id="selected-actions-title">{title}</h2><button type="button" className="icon" aria-label="Close dialog" disabled={pending} onClick={()=>setDialog(null)}><X/></button></div>
   <p>{dialog==='tag'?`Add a tag to ${selected.length} selected ${selected.length===1?'card':'cards'}.`:dialog==='delete'?`Delete ${selected.length} selected ${selected.length===1?'card':'cards'}? Generated images and run history will remain.`:dialog==='save'?`Save ${selected.length} selected ${selected.length===1?'card':'cards'} to Saved cards.`:'Save the selected cards as a template and add them to Saved cards. Connections within the template are preserved.'}</p>
   {error&&<div role="alert" className="alert">{error}</div>}
   <form onSubmit={e=>{e.preventDefault();void submit();}}>
    {dialog==='tag'&&<label>Tag<input autoFocus required maxLength={40} value={tag} onChange={e=>setTag(e.target.value)} placeholder="E.g. favorites"/></label>}
    {dialog==='template'&&<><label>Template name<input autoFocus required maxLength={120} value={name} onChange={e=>setName(e.target.value)} placeholder="Template name"/></label>{externalParents.length>0&&<label>Unselected parent cards<select required value={parentPolicy} onChange={e=>setParentPolicy(e.target.value as ''|'include'|'disconnect')}><option value="">Choose how to handle parents</option><option value="include">Include and save parents and their ancestors</option><option value="disconnect">Disconnect unselected parents in the template</option></select><span className="muted">Unselected parents of: {externalParents.map(card=>card.title).join(', ')}.</span></label>}</>}
    {dialog==='save'&&hasConnections&&<label>Save connections<select required value={connection} onChange={e=>setConnection(e.target.value as ''|'include'|'omit')}><option value="">Choose how to save</option><option value="include">Save connections as metadata only (not functional)</option><option value="omit">Save without connections</option></select><span className="muted">Adding a saved card never restores its connection.</span></label>}
    <div className="modal-actions"><button type="button" disabled={pending} onClick={()=>setDialog(null)}>Cancel</button><button className={dialog==='delete'?'danger':'primary'} disabled={pending||busy||invalid}>{submitLabel}</button></div>
   </form>
  </section></div>}
 </>;
}
