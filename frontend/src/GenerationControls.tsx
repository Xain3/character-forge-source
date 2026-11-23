import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {History, Pencil, Play, X} from 'lucide-react';
import {generationSeries, generationVersions} from './versions';
import {GenerationDetails} from './GenerationDetails';
import './generation-controls.css';

type Run = {id:string;card_id:string;status:string;outputs:string[];series_id?:string|null;message:string;created?:string;snapshot?:unknown};
type Asset = {id:string;role:string;run_id?:string};
type Props = {
 cardId:string;
 title:string;
 runs:Run[];
 assets:Asset[];
 imageId?:string;
 busy:boolean;
 onMainImage:(id:string)=>Promise<void>;
 onGenerate:()=>Promise<void>;
 onEdit:(runId:string,assetId:string,feedback:string)=>Promise<void>;
};

function Thumbnail({id,title,onMissing}:{id:string;title:string;onMissing:()=>void}){
 return <img src={'/api/assets/'+id+'/file'} alt={title} onError={onMissing}/>;
}

function RunTimestamp({created}:{created?:string}){
 if(!created)return <span className="run-timestamp muted">Date unavailable</span>;
 const timestamp=/(?:Z|[+-]\d{2}:\d{2})$/i.test(created)?created:created+'Z';
 const date=new Date(timestamp);
 if(Number.isNaN(date.getTime()))return <span className="run-timestamp muted">Date unavailable</span>;
 return <time className="run-timestamp muted" dateTime={date.toISOString()} title={date.toLocaleString(undefined,{timeZoneName:'short'})}>{date.toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>;
}

export function VersionHistory({cardId,title,runs,assets,imageId,mainImageId=imageId,busy,onMainImage}:Pick<Props,'cardId'|'title'|'runs'|'assets'|'imageId'|'busy'|'onMainImage'>&{mainImageId?:string|null}){
 const [open,setOpen]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState('');
 const [missing,setMissing]=useState<string[]>([]);
 const trigger=useRef<HTMLButtonElement>(null),heading=useId();
 const versions=generationVersions(assets,runs),series=generationSeries(runs);
 const cardRuns=runs.filter(run=>run.card_id===cardId).slice().reverse();
 const hiddenStatuses=new Set(['failed','cancelled']);
 const attempts=cardRuns.filter(run=>hiddenStatuses.has(run.status));
 const visibleRuns=cardRuns.filter(run=>!hiddenStatuses.has(run.status));
 const displayed=runs.find(run=>run.outputs.includes(imageId||''));
 async function choose(id:string){
  setError('');setPending(true);
  try{await onMainImage(id);}catch(e){setError(e instanceof Error?e.message:'Could not select the main image.');}
  finally{setPending(false);}
 }
 function close(){setOpen(false);trigger.current?.focus();}
 function renderRun(run:Run){
  const images=assets.filter(asset=>asset.run_id===run.id&&['output','archived','deleted'].includes(asset.role));
  const version=versions.get(run.id);
  return <section className="version-history-run" key={run.id}><div className="version-history-heading"><h3>Series {series.get(run.id)||1}{version?' · v'+version:''} <span className="status">{run.status}</span></h3><GenerationDetails title={'Series '+(series.get(run.id)||1)+(version?' · v'+version:'')+' · '+run.status} run={run}/></div>
   <RunTimestamp created={run.created}/>
   {!images.length&&<p className="muted">{run.message||'No images available.'}</p>}
   <div className="version-thumbnails">{images.map(asset=>{
    const available=asset.role==='output'&&run.outputs.includes(asset.id)&&!missing.includes(asset.id);
    return <article key={asset.id}>{available?<Thumbnail id={asset.id} title={'Series '+series.get(run.id)+' v'+version} onMissing={()=>setMissing(ids=>[...ids,asset.id])}/>:<span className="missing-thumbnail">Image unavailable</span>}<button type="button" disabled={busy||pending||!available||asset.id===mainImageId} onClick={()=>void choose(asset.id)}>{asset.id===mainImageId?'Main image':'Use as main image'}</button></article>;
   })}</div>
  </section>;
 }
 return <>
  <button ref={trigger} type="button" className="generation-version" aria-label={'Version history for '+title} title="Version history" onClick={()=>setOpen(true)}><History size={12}/>{displayed?((series.get(displayed.id)||1)>1?'S'+series.get(displayed.id)+' · ':'')+'v'+(versions.get(displayed.id)||1):'History'}</button>
  {open&&createPortal(<div className="overlay generation-dialog-overlay"><section className="modal wide version-history" role="dialog" aria-modal="true" aria-labelledby={heading} onKeyDown={e=>{if(e.key==='Escape'&&!pending)close();}}>
   <div className="modal-heading"><h2 id={heading}>Version history: {title}</h2><button autoFocus type="button" className="icon" aria-label="Close version history" disabled={pending} onClick={close}><X/></button></div>
   <p className="muted">Choosing a main image only changes this card's preview. Saved images, prompts, and pipeline result selections are unchanged.</p>
   {error&&<div role="alert" className="alert">{error}</div>}
   <div className="version-history-list">{visibleRuns.map(renderRun)}
    {attempts.length>0&&<details className="version-history-attempts"><summary>Failed and cancelled attempts ({attempts.length})</summary><div className="version-history-attempt-list">{attempts.map(renderRun)}</div></details>}
   </div>
  </section></div>,document.body)}
 </>;
}

export function GenerationControls({title,runs,imageId,busy,onGenerate,onEdit}:Pick<Props,'title'|'runs'|'imageId'|'busy'|'onEdit'>&{onGenerate?:Props['onGenerate']}){
 const [dialog,setDialog]=useState<'generate'|'edit'|null>(null),[feedback,setFeedback]=useState(''),[pending,setPending]=useState(false),[error,setError]=useState('');
 const heading=useId(),dialogTrigger=useRef<HTMLElement|null>(null);
 function close(){setDialog(null);dialogTrigger.current?.focus();}
 const source=runs.find(run=>run.outputs.includes(imageId||''));
 const generateLabel=imageId?'Regenerate':'Generate';
 async function submit(){
  setError('');setPending(true);
  try{
   if(dialog==='generate'&&onGenerate)await onGenerate();
   else if(source&&imageId)await onEdit(source.id,imageId,feedback.trim());
   close();setFeedback('');
  }catch(e){setError(e instanceof Error?e.message:'Could not start generation.');}
  finally{setPending(false);}
 }
 function open(next:'generate'|'edit'){dialogTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setError('');setFeedback('');setDialog(next);}
 return <>
  <div className="generation-actions">{onGenerate&&<button type="button" disabled={busy} onClick={()=>open('generate')}><Play size={14}/>{generateLabel}</button>}<button type="button" disabled={busy||!source} onClick={()=>open('edit')}><Pencil size={14}/>Edit image</button></div>
  {dialog&&createPortal(<div className="overlay generation-dialog-overlay"><section className="modal" role="dialog" aria-modal="true" aria-labelledby={heading} onKeyDown={e=>{if(e.key==='Escape'&&!pending)close();}}>
   <div className="modal-heading"><h2 id={heading}>{dialog==='generate'?generateLabel+': ':'Edit image: '}{title}</h2><button type="button" className="icon" aria-label="Close generation dialog" disabled={pending} onClick={close}><X/></button></div>
   {dialog==='generate'?<p>Clear the card preview and generate using the current card prompt and project references. A new series starts at v1. Previous series and images stay in history and the gallery.</p>:<><img className="edit-source" src={'/api/assets/'+imageId+'/file'} alt={'Image to edit: '+title}/><p>Only your edit instructions and this image will be sent, using its saved generation settings. The card prompt and other images will not be changed or reapplied.</p></>}
   {error&&<div role="alert" className="alert">{error}</div>}
   <form onSubmit={e=>{e.preventDefault();void submit();}}>
    {dialog==='edit'&&<label>Edit instructions<textarea autoFocus required rows={4} value={feedback} onChange={e=>setFeedback(e.target.value)} placeholder="E.g. Change only the cloak to blue; keep everything else unchanged."/></label>}
    <div className="modal-actions"><button type="button" autoFocus={dialog==='generate'} disabled={pending} onClick={close}>Cancel</button><button className="primary" disabled={pending||busy||(dialog==='edit'&&(!source||!feedback.trim()))}>{dialog==='generate'?'Start new series':'Apply edit'}</button></div>
   </form>
  </section></div>,document.body)}
 </>;
}

export function PromptPreview({prompt}:{prompt:string}){
 const [expanded,setExpanded]=useState(false);
 const [position,setPosition]=useState({left:0,top:0});
 const trigger=useRef<HTMLButtonElement>(null),tooltip=useRef<HTMLDivElement>(null);
 const id=useId();
 useLayoutEffect(()=>{
  if(!expanded)return;
  function place(){
   if(!trigger.current||!tooltip.current)return;
   const anchor=trigger.current.getBoundingClientRect(),popup=tooltip.current.getBoundingClientRect();
   const left=Math.max(8,Math.min(anchor.left,window.innerWidth-popup.width-8));
   const top=anchor.bottom+popup.height<=window.innerHeight-8?anchor.bottom:Math.max(8,anchor.top-popup.height);
   setPosition({left,top});
  }
  place();
  window.addEventListener('resize',place);
  window.addEventListener('scroll',place,true);
  return ()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
 },[expanded,prompt]);
 return <div className="prompt-disclosure" onMouseEnter={()=>setExpanded(true)} onMouseLeave={()=>setExpanded(false)} onFocus={()=>setExpanded(true)} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)&&!tooltip.current?.contains(e.relatedTarget))setExpanded(false);}} onKeyDown={e=>{if(e.key==='Escape')setExpanded(false);}}>
  <button ref={trigger} type="button" className="prompt-preview" aria-label="Read full prompt" aria-expanded={expanded} aria-controls={expanded?id:undefined} aria-describedby={expanded?id:undefined} onClick={()=>setExpanded(true)}>{prompt||'Add a prompt to shape this variation.'}</button>
  {expanded&&createPortal(<div ref={tooltip} id={id} className="prompt-full" role="tooltip" tabIndex={0} style={position}>{prompt||'Add a prompt to shape this variation.'}</div>,document.body)}
 </div>;
}
