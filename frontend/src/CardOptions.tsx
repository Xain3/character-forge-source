import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Bookmark, MoreHorizontal, Trash2, X} from 'lucide-react';
import './card-options.css';

type Props = {
 title:string;
 hasParent:boolean;
 busy:boolean;
 onDelete:()=>Promise<void>;
 onSave:(includeConnection:boolean)=>Promise<void>;
};

export function CardOptions({title,hasParent,busy,onDelete,onSave}:Props){
 const [open,setOpen]=useState(false),[dialog,setDialog]=useState<'delete'|'save'|null>(null);
 const [connection,setConnection]=useState<''|'include'|'omit'>(''),[pending,setPending]=useState(false),[error,setError]=useState('');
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
 function show(next:'delete'|'save'){setOpen(false);setConnection('');setError('');setDialog(next);}
 function close(){setDialog(null);trigger.current?.focus();}
 async function submit(){
  setError('');setPending(true);
  try{
   if(dialog==='delete')await onDelete();
   else if(dialog==='save')await onSave(connection==='include');
   setDialog(null);
  }catch(e){setError(e instanceof Error?e.message:'Could not update this card.');}
  finally{setPending(false);}
 }
 return <>
  <div className="card-options" ref={container}>
   <button ref={trigger} type="button" className="icon" aria-label={'Options for '+title} aria-haspopup="menu" aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)}><MoreHorizontal size={18}/></button>
   {open&&<div className="card-options-menu" role="menu">
    <button type="button" role="menuitem" onClick={()=>show('save')}><Bookmark size={15}/>Save card</button>
    <button type="button" role="menuitem" onClick={()=>show('delete')}><Trash2 size={15}/>Delete card</button>
   </div>}
  </div>
  {dialog&&createPortal(<div className="overlay"><section className="modal" role="dialog" aria-modal="true" aria-labelledby={dialogTitle} onKeyDown={e=>{if(e.key==='Escape'&&!pending)close();}}>
   <div className="modal-heading"><h2 id={dialogTitle}>{dialog==='delete'?'Delete card?':'Save card'}</h2><button type="button" className="icon" aria-label="Close dialog" disabled={pending} onClick={close}><X/></button></div>
   <p>{dialog==='delete'?`Delete ${title}? Generated images and run history will remain.`:`Save ${title} to Saved cards.`}</p>
   {error&&<div role="alert" className="alert">{error}</div>}
   <form onSubmit={e=>{e.preventDefault();void submit();}}>
    {dialog==='save'&&hasParent&&<label>Save connection<select autoFocus required value={connection} onChange={e=>setConnection(e.target.value as ''|'include'|'omit')}><option value="">Choose how to save</option><option value="include">Save connection as metadata only (not functional)</option><option value="omit">Save without connection</option></select><span className="muted">Adding a saved card never restores its connection.</span></label>}
    <div className="modal-actions"><button type="button" autoFocus={dialog==='delete'||!hasParent} disabled={pending} onClick={close}>Cancel</button><button className={dialog==='delete'?'danger':'primary'} disabled={pending||busy||(dialog==='save'&&hasParent&&!connection)}>{dialog==='delete'?'Delete card':'Save card'}</button></div>
   </form>
  </section></div>,document.body)}
 </>;
}
