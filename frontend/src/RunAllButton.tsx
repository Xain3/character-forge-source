import React, {useState} from 'react';
import {Download, WandSparkles, X} from 'lucide-react';
import './run-all.css';

type Props = {
 projectId:string;
 cardIds:string[];
 runs:{card_id:string;outputs:string[]}[];
 busy:boolean;
 onRun:(missingOnly:boolean)=>Promise<void>;
 onError:(message:string)=>void;
};

export function RunAllButton({projectId,cardIds,runs,busy,onRun,onError}:Props){
 const [open,setOpen]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState('');
 const withResults=new Set(runs.filter(run=>run.outputs.length).map(run=>run.card_id));
 const existingCount=cardIds.filter(id=>withResults.has(id)).length;
 async function start(missingOnly:boolean,exportFirst=false){
  setError('');setPending(true);
  try{
   if(exportFirst){
    const response=await fetch('/api/projects/'+projectId+'/export');
    if(!response.ok)throw new Error('Could not export images. No generation was started.');
    const blob=await response.blob();
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download='character-assets.zip';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
   }
   await onRun(missingOnly);
   setOpen(false);
  }catch(e){
   const message=e instanceof Error?e.message:'Could not start generation.';
   if(open)setError(message);else onError(message);
  }finally{setPending(false);}
 }
 return <>
  <button className="primary" disabled={busy||pending||!cardIds.length} onClick={()=>existingCount?setOpen(true):void start(false)}><WandSparkles size={16}/>Run all</button>
  {open&&<div className="overlay"><section className="modal run-all-dialog" role="dialog" aria-modal="true" aria-labelledby="run-all-title">
   <div className="modal-heading"><h2 id="run-all-title">Existing images found</h2><button className="icon" aria-label="Close dialog" disabled={pending} onClick={()=>setOpen(false)}><X/></button></div>
   <p>{existingCount} of {cardIds.length} cards already have generated images. What would you like to do?</p>
   <p className="muted">Running all replaces card previews; previous images remain in the gallery and run history.</p>
   {error&&<div role="alert" className="alert">{error}</div>}
   <div className="run-all-options">
    <button className="primary" autoFocus disabled={pending||busy} onClick={()=>void start(true)}>Run missing only <span>Recommended</span></button>
    <button disabled={pending||busy} onClick={()=>void start(false,true)}><Download size={16}/>Export assets and run all</button>
    <button disabled={pending||busy} onClick={()=>void start(false)}>Run all without export</button>
   </div>
   <p className="muted">Export downloads a ZIP of all generated and finished images for this character.</p>
  </section></div>}
 </>;
}
