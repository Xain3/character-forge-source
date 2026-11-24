import React,{useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown,Download,X} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import i18n,{InterfaceError,interfaceError} from './i18n';
import {downloadImageExport,type ImageExportOptions} from './imageExport';
import './image-export.css';

export function ImageExport({id,downloadLabel,onConfigureExport}:{id:string;downloadLabel?:string;onConfigureExport?:()=>void}){
 const {t}=useTranslation(undefined,{i18n});
 const [open,setOpen]=useState(false),[menuOpen,setMenuOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null),firstMenuItem=useRef<HTMLButtonElement>(null);
 const label=downloadLabel||t('imageViewer.download');
 useEffect(()=>{if(menuOpen)firstMenuItem.current?.focus();},[menuOpen]);
 function showDownloadAs(){setMenuOpen(false);trigger.current?.focus();setOpen(true);}
 return <><div className="image-download" onKeyDown={e=>{
  if(!menuOpen)return;
  const items=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setMenuOpen(false);trigger.current?.focus();}
  else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   const current=items.indexOf(document.activeElement as HTMLButtonElement);
   const direction=e.key==='ArrowDown'?1:-1;
   const next=current<0?(direction>0?0:items.length-1):(current+direction+items.length)%items.length;
   items[next]?.focus();
  }else if(e.key==='Home'||e.key==='End'){e.preventDefault();items[e.key==='Home'?0:items.length-1]?.focus();}
 }} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setMenuOpen(false);}}>
  <a className="button image-download-primary" href={'/api/assets/'+id+'/file?download=true'} aria-label={label}><Download size={16}/>{label}</a>
  <button ref={trigger} type="button" className="image-download-options" aria-label={t('imageExport.options')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={()=>setMenuOpen(!menuOpen)}><ChevronDown size={16}/></button>
  {menuOpen&&<div className="image-download-menu" role="menu">
   <button ref={firstMenuItem} type="button" role="menuitem" onClick={showDownloadAs}>{t('imageExport.downloadAs')}</button>
   {onConfigureExport&&<button type="button" role="menuitem" onClick={()=>{setMenuOpen(false);trigger.current?.focus();onConfigureExport();}}>{t('imageExport.options')}</button>}
  </div>}
 </div>{open&&<ExportDialog id={id} onClose={()=>setOpen(false)}/>}</>;
}

const defaultOptions:ImageExportOptions={format:'png',max_width:null,max_height:null,quality:90,lossless:false,background:'#ffffff'};

export function CardExportOptionsDialog({title,options,onSave,onClose}:{title:string;options:ImageExportOptions;onSave:(options:ImageExportOptions)=>Promise<void>;onClose:()=>void}){
 return <ExportDialog mode="card" title={title} options={options} onSave={onSave} onClose={onClose}/>;
}

function ExportDialog({id,mode='download',title,options=defaultOptions,onSave,onClose}:{id?:string;mode?:'download'|'card';title?:string;options?:ImageExportOptions;onSave?:(options:ImageExportOptions)=>Promise<void>;onClose:()=>void}){
 const {t}=useTranslation(undefined,{i18n});
 const labelId=useId(),helpId=useId();
 const dialog=useRef<HTMLElement>(null),request=useRef<AbortController|null>(null);
 const [format,setFormat]=useState<ImageExportOptions['format']>(options.format);
 const [width,setWidth]=useState(options.max_width===null?'':String(options.max_width)),[height,setHeight]=useState(options.max_height===null?'':String(options.max_height));
 const [quality,setQuality]=useState(options.quality),[lossless,setLossless]=useState(options.lossless),[background,setBackground]=useState(options.background);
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
 function close(){if(mode==='card'&&pending)return;request.current?.abort();onClose();}
 function reset(){
  setFormat('png');setWidth('');setHeight('');setQuality(90);setLossless(false);setBackground('#ffffff');setError(null);
 }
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
   const exportOptions={format,max_width,max_height,quality,lossless:mode==='download'?(format==='webp'||format==='original')&&lossless:lossless,background};
   if(mode==='download'){
    if(!id)throw new Error('Missing asset for image export.');
    await downloadImageExport(id,exportOptions,controller.signal);
   }else{
    if(!onSave)throw new Error('Missing card export settings handler.');
    await onSave(exportOptions);
   }
   if(!controller.signal.aborted)onClose();
  }catch(e){if(!controller.signal.aborted)setError(e);}
  finally{if(!controller.signal.aborted){request.current=null;setPending(false);}}
 }
 return createPortal(<div className="overlay image-export-overlay" onKeyDown={e=>{
  e.stopPropagation();
  if(e.key==='Escape'){e.preventDefault();if(mode==='download'||!pending)close();}
  if(e.key==='Tab'){
   const controls=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)')||[]);
   const first=controls[0],last=controls[controls.length-1];
   if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
   else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }
 }}>
  <section className="modal image-export" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={labelId} aria-describedby={helpId}>
   <div className="modal-heading"><h2 id={labelId}>{mode==='download'?t('imageExport.downloadAs'):t('workspace.exportOptionsForCard',{title})}</h2><button type="button" className="icon" aria-label={t('common.closeDialog')} disabled={pending&&mode==='card'} onClick={close}><X size={20}/></button></div>
   <p id={helpId} className="muted">{t(mode==='download'?'imageExport.dimensionsHelp':'workspace.cardExportOptionsHelp')}</p>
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
    {mode==='download'&&<p className="muted">{t('imageExport.processingHelp')}</p>}
    {error!==null&&<div role="alert" className="alert">{interfaceError(error,mode==='download'?'imageExport.failed':'workspace.exportOptionsSaveFailed')}</div>}
    {pending&&<p role="status">{t(mode==='download'?'imageExport.pending':'workspace.savingExportOptions')}</p>}
    <div className="modal-actions">{mode==='download'&&<button type="button" className="image-export-reset" disabled={pending} onClick={reset}>{t('imageExport.reset')}</button>}<button type="button" disabled={pending&&mode==='card'} onClick={close}>{t('common.cancel')}</button><button type="submit" className="primary" disabled={pending}>{t(mode==='download'?'imageExport.download':'workspace.saveExportOptions')}</button></div>
   </form>
  </section>
 </div>,document.body);
}
