import React, {useEffect, useRef, useState} from 'react';
import {Download, Eraser, Grid2X2, Trash2, X} from 'lucide-react';
import './image-viewer.css';

type Props = {
 id:string;
 title:string;
 titleAccessory?:React.ReactNode;
 toolbarActions?:React.ReactNode;
 onClose:()=>void;
 onClear:()=>Promise<void>;
 onDelete:()=>Promise<void>;
};

export function ImageViewer({id,title,titleAccessory,toolbarActions,onClose,onClear,onDelete}:Props){
 const [confirm,setConfirm]=useState<'clear'|'delete'|null>(null);
 const [checkered,setCheckered]=useState(false);
 const [pending,setPending]=useState(false),[error,setError]=useState('');
 const dialog=useRef<HTMLElement>(null);
 useEffect(()=>{
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
  return ()=>previous?.focus();
 },[]);
 async function submit(){
  setError('');setPending(true);
  try{if(confirm==='clear')await onClear();else if(confirm==='delete')await onDelete();onClose();}
  catch(e){setError(e instanceof Error?e.message:'Could not update the image.');}
  finally{setPending(false);}
 }
 return <div className="overlay image-viewer-overlay"><section ref={dialog} className="modal image-viewer" role="dialog" aria-modal="true" aria-label={'Image: '+title} onKeyDown={e=>{
  if(!dialog.current?.contains(e.target as Node))return;
  if(e.key==='Escape'&&!pending){e.stopPropagation();if(confirm){setConfirm(null);setError('');}else onClose();}
  if(e.key==='Tab'){
   const buttons=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')||[]);
   if(!buttons.length)return;
   if(e.shiftKey&&document.activeElement===buttons[0]){e.preventDefault();buttons[buttons.length-1].focus();}
   else if(!e.shiftKey&&document.activeElement===buttons[buttons.length-1]){e.preventDefault();buttons[0].focus();}
  }
 }}>
  <div className="image-viewer-toolbar">
   <div className="image-viewer-title"><h2>{title}</h2>{titleAccessory}</div>
   <div className="actions">
    <button type="button" aria-label="Change background" aria-pressed={checkered} title={checkered?'Switch to dark background':'Show transparency on a checkered background'} onClick={()=>setCheckered(!checkered)}><Grid2X2 size={16}/>Change background</button>
    {toolbarActions}
    <a className="button" href={'/api/assets/'+id+'/file?download=true'}><Download size={16}/>Download</a>
    <button type="button" disabled={pending} onClick={()=>{setError('');setConfirm('clear');}}><Eraser size={16}/>Clear</button>
    <button type="button" className="danger" disabled={pending} onClick={()=>{setError('');setConfirm('delete');}}><Trash2 size={16}/>Delete</button>
    <button type="button" className="icon" aria-label="Close image" disabled={pending} onClick={onClose}><X/></button>
   </div>
  </div>
  {confirm&&<div className="image-viewer-confirm" role="group" aria-label={confirm==='clear'?'Confirm clear':'Confirm delete'}>
   <p>{confirm==='clear'?'Clear this card’s preview? Its images will remain in the gallery.':'Permanently delete this image? This cannot be undone.'}</p>
   {error&&<div role="alert" className="alert">{error}</div>}
   <div className="actions"><button type="button" disabled={pending} onClick={()=>{setConfirm(null);setError('');}}>Cancel</button><button type="button" className="danger" disabled={pending} onClick={()=>void submit()}>{confirm==='clear'?'Clear preview':'Delete image'}</button></div>
  </div>}
  <div className={'image-viewer-image'+(checkered?' checkered':'')}><img src={'/api/assets/'+id+'/file'} alt={title}/></div>
 </section></div>;
}
