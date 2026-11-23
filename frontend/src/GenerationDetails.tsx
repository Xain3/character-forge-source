import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FileText, Info, MoreHorizontal, X} from 'lucide-react';
import './generation-details.css';

type Run = {id:string;snapshot?:unknown};
type Asset = {id:string;run_id?:string;source_id?:string};

export function assetGenerationRun<T extends Run>(asset:Asset,assets:Asset[],runs:T[]):T|undefined{
 const visited=new Set<string>();
 let current:Asset|undefined=asset;
 while(current&&!visited.has(current.id)){
  visited.add(current.id);
  const run=runs.find(run=>run.id===current?.run_id);
  if(run)return run;
  const sourceId:string|undefined=current.source_id;
  current=sourceId?assets.find(asset=>asset.id===sourceId):undefined;
 }
 return undefined;
}

function isRecord(value:unknown):value is Record<string,unknown>{
 return value!==null&&typeof value==='object'&&!Array.isArray(value);
}

export function GenerationDetails({title,run,asset}:{title:string;run?:Run;asset?:Asset}){
 const [menu,setMenu]=useState(false),[dialog,setDialog]=useState<'prompt'|'metadata'|null>(null);
 const [position,setPosition]=useState({left:0,top:0});
 const trigger=useRef<HTMLButtonElement>(null),menuRef=useRef<HTMLDivElement>(null),dialogRef=useRef<HTMLElement>(null);
 const heading=useId();
 const snapshot=isRecord(run?.snapshot)?run.snapshot:{},card=isRecord(snapshot.card)?snapshot.card:{};
 const prompts=[['Request prompt',snapshot.prompt],['Card prompt',card.prompt],['Edit instructions',snapshot.feedback]]
  .filter((entry):entry is [string,string]=>typeof entry[1]==='string'&&entry[1].length>0);
 useEffect(()=>{
  if(!menu)return;
  menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  function dismiss(event:MouseEvent){
   if(!menuRef.current?.contains(event.target as Node)&&!trigger.current?.contains(event.target as Node))setMenu(false);
  }
  function reposition(){setMenu(false);}
  document.addEventListener('mousedown',dismiss);
  window.addEventListener('resize',reposition);
  window.addEventListener('scroll',reposition,true);
  return ()=>{
   document.removeEventListener('mousedown',dismiss);
   window.removeEventListener('resize',reposition);
   window.removeEventListener('scroll',reposition,true);
  };
 },[menu]);
 useEffect(()=>{
  if(!dialog)return;
  dialogRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
 },[dialog]);
 function close(){setDialog(null);trigger.current?.focus();}
 function show(next:'prompt'|'metadata'){setMenu(false);setDialog(next);}
 return <>
  <button ref={trigger} type="button" className="icon generation-details-trigger" aria-label={'Generation details for '+title} aria-haspopup="menu" aria-expanded={menu} onClick={()=>{
   const bounds=trigger.current?.getBoundingClientRect();
   if(bounds)setPosition({left:Math.max(8,Math.min(bounds.right-180,window.innerWidth-188)),top:Math.max(8,Math.min(bounds.bottom+4,window.innerHeight-100))});
   setMenu(!menu);
  }}><MoreHorizontal size={18}/></button>
  {menu&&createPortal(<div ref={menuRef} className="generation-details-menu" role="menu" aria-label={'Generation details for '+title} style={position} onKeyDown={e=>{
   if(e.key==='Escape'){e.stopPropagation();setMenu(false);trigger.current?.focus();}
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();
    const buttons=Array.from(menuRef.current?.querySelectorAll('button')||[]);
    const index=buttons.findIndex(button=>button===document.activeElement);
    buttons[(index+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length]?.focus();
   }
  }}>
   <button type="button" role="menuitem" onClick={()=>show('prompt')}><FileText size={15}/>View prompt</button>
   <button type="button" role="menuitem" onClick={()=>show('metadata')}><Info size={15}/>View Metadata</button>
  </div>,document.body)}
  {dialog&&createPortal(<div className="overlay generation-details-overlay"><section ref={dialogRef} className="modal wide generation-details" role="dialog" aria-modal="true" aria-labelledby={heading} onKeyDown={e=>{
   if(e.key==='Escape'){e.stopPropagation();close();}
   if(e.key==='Tab'){
    const targets=Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button, [tabindex="0"]')||[]);
    if(e.shiftKey&&document.activeElement===targets[0]){e.preventDefault();targets[targets.length-1]?.focus();}
    else if(!e.shiftKey&&document.activeElement===targets[targets.length-1]){e.preventDefault();targets[0]?.focus();}
   }
  }}>
   <div className="modal-heading"><h2 id={heading}>{dialog==='prompt'?'Prompt: ':'Metadata: '}{title}</h2><button type="button" className="icon" aria-label="Close generation details" onClick={close}><X/></button></div>
   <div className="generation-details-content" tabIndex={0}>
    {dialog==='prompt'?prompts.length?<><p className="muted">Saved at the time of this run, not the card's current prompt. Request prompt is the effective prompt recorded for the request.</p>{prompts.map(([label,text])=><section key={label}><h3>{label}</h3><pre>{text}</pre></section>)}</>:<p className="muted">No saved prompt is available for this {run?'run':'asset'}.</p>:<><p className="muted">Read-only metadata stored in the application database, including the saved request snapshot when available.</p>{!run&&<p className="muted">No generation run is associated with this asset.</p>}<pre>{JSON.stringify({...(asset?{asset}:{}),...(run?{run}:{})},null,2)}</pre></>}
   </div>
  </section></div>,document.body)}
 </>;
}
