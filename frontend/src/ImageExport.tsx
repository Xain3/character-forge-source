import React,{useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import i18n,{InterfaceError,interfaceError} from './i18n';
import {downloadImageExport,type ImageExportOptions} from './imageExport';
import './image-export.css';

export function ImageExport({id}:{id:string}){
 const {t}=useTranslation(undefined,{i18n});
 const [open,setOpen]=useState(false);
 return <><button type="button" onClick={()=>setOpen(true)}>{t('imageExport.options')}</button>{open&&<ExportDialog id={id} onClose={()=>setOpen(false)}/>}</>;
}

function ExportDialog({id,onClose}:{id:string;onClose:()=>void}){
 const {t}=useTranslation(undefined,{i18n});
 const labelId=useId(),helpId=useId();
 const dialog=useRef<HTMLElement>(null),request=useRef<AbortController|null>(null);
 const [format,setFormat]=useState<ImageExportOptions['format']>('png');
 const [width,setWidth]=useState(''),[height,setHeight]=useState('');
 const [quality,setQuality]=useState(90),[lossless,setLossless]=useState(false),[background,setBackground]=useState('#ffffff');
 const [pending,setPending]=useState(false),[error,setError]=useState<unknown>(null);
 useEffect(()=>{
  const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const backgroundElements=Array.from(document.body.children).filter((element):element is HTMLElement=>element instanceof HTMLElement&&element!==dialog.current?.parentElement);
  const inertStates=backgroundElements.map(element=>element.inert);
  backgroundElements.forEach(element=>{element.inert=true;});
  dialog.current?.querySelector<HTMLSelectElement>('select')?.focus();
  return ()=>{
   request.current?.abort();
   backgroundElements.forEach((element,index)=>{element.inert=inertStates[index];});
   previous?.focus();
  };
 },[]);
 function close(){request.current?.abort();onClose();}
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(request.current)return;
  setError(null);
  const bound=(value:string)=>value===''?null:Number(value);
  const max_width=bound(width),max_height=bound(height);
  if([max_width,max_height].some(value=>value!==null&&(!Number.isInteger(value)||value<1||value>8192))){
   setError(new InterfaceError('imageExport.invalidDimensions'));return;
  }
  const controller=new AbortController();request.current=controller;setPending(true);
  try{
   await downloadImageExport(id,{format,max_width,max_height,quality,lossless:(format==='webp'||format==='original')&&lossless,background},controller.signal);
   if(!controller.signal.aborted)onClose();
  }catch(e){if(!controller.signal.aborted)setError(e);}
  finally{if(!controller.signal.aborted){request.current=null;setPending(false);}}
 }
 return createPortal(<div className="overlay image-export-overlay" onKeyDown={e=>{
  e.stopPropagation();
  if(e.key==='Escape'){e.preventDefault();close();}
  if(e.key==='Tab'){
   const controls=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)')||[]);
   const first=controls[0],last=controls[controls.length-1];
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
   else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
 }}>
  <section className="modal image-export" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={labelId} aria-describedby={helpId}>
   <h2 id={labelId}>{t('imageExport.options')}</h2>
   <p id={helpId} className="muted">{t('imageExport.dimensionsHelp')}</p>
   <form onSubmit={e=>void submit(e)}>
    <fieldset disabled={pending}>
     <label>{t('imageExport.format')}<select value={format} onChange={e=>setFormat(e.target.value as ImageExportOptions['format'])}>
      <option value="original">{t('imageExport.original')}</option><option value="png">{t('imageExport.png')}</option><option value="jpeg">{t('imageExport.jpeg')}</option><option value="webp">{t('imageExport.webp')}</option>
     </select></label>
     <div className="two-col">
      <label>{t('imageExport.width')}<input type="number" min="1" max="8192" step="1" value={width} onChange={e=>setWidth(e.target.value)}/></label>
      <label>{t('imageExport.height')}<input type="number" min="1" max="8192" step="1" value={height} onChange={e=>setHeight(e.target.value)}/></label>
     </div>
     {format!=='png'&&<label>{t('imageExport.quality',{quality})}<input type="range" min="1" max="100" step="1" disabled={format==='webp'&&lossless} value={quality} onChange={e=>setQuality(Number(e.target.value))}/></label>}
     {(format==='webp'||format==='original')&&<label className="inline"><input type="checkbox" checked={lossless} onChange={e=>setLossless(e.target.checked)}/>{t('imageExport.lossless')}</label>}
     {(format==='jpeg'||format==='original')&&<label>{t('imageExport.background')}<input type="color" value={background} onChange={e=>setBackground(e.target.value)}/></label>}
    </fieldset>
    <p className="muted">{t('imageExport.processingHelp')}</p>
    {error!==null&&<div role="alert" className="alert">{interfaceError(error,'imageExport.failed')}</div>}
    {pending&&<p role="status">{t('imageExport.pending')}</p>}
    <div className="modal-actions"><button type="button" onClick={close}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={pending}>{t('imageExport.download')}</button></div>
   </form>
  </section>
 </div>,document.body);
}
