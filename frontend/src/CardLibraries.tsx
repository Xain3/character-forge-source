import React, {useEffect, useState} from 'react';

type Card = {id:string;title:string;parent_id:string|null};
type Project = {id:string;cards:Card[]};
type Template = {id:string;name:string;builtin:boolean;card_count:number};
type SavedCard = {id:string;card:{title:string;provider:string};connection_metadata:{parent_card:{title:string}}|null};
type Props = {
 project:Project;
 busy:boolean;
 api:(path:string,method?:string,body?:unknown)=>Promise<any>;
 act:(fn:()=>Promise<unknown>)=>Promise<void>;
 refresh:()=>Promise<void>;
 notify:(message:string)=>void;
 showBoard:()=>void;
};

export function LayoutTemplates({project,busy,api,act,refresh,notify,showBoard}:Props){
 const [templates,setTemplates]=useState<Template[]>([]),[chosen,setChosen]=useState('basic'),[name,setName]=useState('');
 async function load(){const items:Template[]=await api('/card-templates');setTemplates(items);}
 useEffect(()=>{void act(load);},[]);
 return <section className="template-controls">
  <h2>Layout templates</h2>
  <p className="muted">Add a template's cards to this character, or save all current cards as a reusable layout. Pipeline connections are preserved.</p>
  <label>Choose template<select value={chosen} onChange={e=>setChosen(e.target.value)}>{templates.map(t=><option value={t.id} key={t.id}>{t.name} ({t.card_count} cards)</option>)}</select></label>
  <div className="actions"><button type="button" className="primary" disabled={busy||!templates.some(t=>t.id===chosen)} onClick={()=>void act(async()=>{await api('/projects/'+project.id+'/card-templates/'+chosen,'POST');await refresh();notify('Layout template cards added');showBoard();})}>Add template cards</button>{templates.some(t=>t.id===chosen&&!t.builtin)&&<button type="button" className="danger" disabled={busy} onClick={()=>{if(window.confirm('Delete this saved layout template?'))void act(async()=>{await api('/card-templates/'+chosen,'DELETE');await load();setChosen('basic');});}}>Delete template</button>}</div>
  <form onSubmit={e=>{e.preventDefault();void act(async()=>{const saved:Template=await api('/card-templates','POST',{name,project_id:project.id});await load();setChosen(saved.id);setName('');notify('Layout template saved');});}}><label>Save current cards as a layout template<input value={name} onChange={e=>setName(e.target.value)} maxLength={120} required placeholder="Template name"/></label><button type="submit" disabled={busy||!project.cards.length||!name.trim()}>Save template</button></form>
 </section>;
}

export function SavedCards({project,busy,api,act,refresh,notify,showBoard}:Props){
 const [saved,setSaved]=useState<SavedCard[]>([]),[loaded,setLoaded]=useState(false),[cardId,setCardId]=useState(''),[connection,setConnection]=useState('');
 const selected=project.cards.find(card=>card.id===cardId);
 async function load(){const items:SavedCard[]=await api('/saved-cards');setSaved(items);setLoaded(true);}
 useEffect(()=>{void act(load);},[]);
 return <section className="template-controls">
  <h2>Saved cards</h2>
  <p className="muted">Save individual cards for reuse in any character. Saved connection metadata is informational only: connections are not restored when adding a card.</p>
  <form onSubmit={e=>{e.preventDefault();void act(async()=>{await api('/saved-cards','POST',{card_id:cardId,include_connection:connection==='include'});await load();setCardId('');setConnection('');notify('Card saved');});}}>
   <label>Choose a current card<select required value={cardId} onChange={e=>{setCardId(e.target.value);setConnection('');}}><option value="">Choose a card</option>{project.cards.map(card=><option key={card.id} value={card.id}>{card.title}</option>)}</select></label>
   {selected?.parent_id&&<label>Save connection<select required value={connection} onChange={e=>setConnection(e.target.value)}><option value="">Choose how to save</option><option value="include">Save connection as metadata only (not functional)</option><option value="omit">Save without connection</option></select></label>}
   <button type="submit" disabled={busy||!selected||(!!selected.parent_id&&!connection)}>Save to library</button>
  </form>
  {loaded&&(saved.length===0?<p className="muted">No saved cards yet.</p>:<div className="saved-card-list">{saved.map(item=><article className="model-manager-row" key={item.id}><h3>{item.card.title}</h3><p className="muted">{item.card.provider==='openai'?'OpenAI Images':'ComfyUI'}{item.connection_metadata&&<> · Connection to {item.connection_metadata.parent_card.title} saved as metadata only; not restored.</>}</p><div className="actions"><button type="button" disabled={busy} onClick={()=>void act(async()=>{await api('/projects/'+project.id+'/saved-cards/'+item.id,'POST');await refresh();notify('Saved card added without a connection');showBoard();})}>Add card</button><button type="button" className="danger" disabled={busy} onClick={()=>{if(window.confirm('Delete this saved card?'))void act(async()=>{await api('/saved-cards/'+item.id,'DELETE');await load();notify('Saved card deleted');});}}>Delete saved card</button></div></article>)}</div>)}
 </section>;
}
