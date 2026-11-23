import React, {useState} from 'react';

type ManagedModel = {
 id:string;
 label:string;
 alias?:string;
 status?:'current'|'retiring'|'deprecated';
 active?:boolean;
 capabilities:Record<string,unknown>;
 parameters:Record<string,{values?:unknown[]}>;
};
export type ModelPreference = {provider:string;model_id:string;active:boolean;alias:string};

export function ModelManager({models,busy,onSave,onBack}:{models:ManagedModel[];busy:boolean;onSave:(models:ModelPreference[])=>void;onBack:()=>void}){
 const [draft,setDraft]=useState(models.map(model=>({...model,active:model.active!==false,alias:model.alias||''})));
 const [query,setQuery]=useState('');
 const [capability,setCapability]=useState('all');
 const search=query.trim().toLowerCase();
 const filtered=draft.filter(model=>{
  const matches=[model.id,model.label,model.alias,'OpenAI','OpenAI Images'].some(value=>value.toLowerCase().includes(search));
  if(!matches)return false;
  if(capability==='text_to_image'||capability==='image_editing')return model.capabilities[capability]===true;
  if(capability==='transparency')return model.capabilities.transparent_background===true||model.parameters.background?.values?.includes('transparent')===true;
  return true;
 });
 function update(id:string,patch:Partial<ManagedModel>){setDraft(current=>current.map(model=>model.id===id?{...model,...patch}:model));}
 function move(id:string,direction:number){const visibleIndex=filtered.findIndex(model=>model.id===id),neighbor=filtered[visibleIndex+direction];if(!neighbor)return;setDraft(current=>{const index=current.findIndex(model=>model.id===id),target=current.findIndex(model=>model.id===neighbor.id);const result=[...current];[result[index],result[target]]=[result[target],result[index]];return result;});}
 return <form onSubmit={event=>{event.preventDefault();onSave(draft.map(model=>({provider:'openai',model_id:model.id,active:model.active,alias:model.alias})));}}>
  <p className="muted">Manage catalogued OpenAI models. Changes apply when saved; existing run snapshots are unchanged.</p>
  <div className="two-col"><label>Search models<input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Name, alias, model ID, or maker"/></label><label>Filter by capability<select value={capability} onChange={event=>setCapability(event.target.value)}><option value="all">All capabilities</option><option value="text_to_image">Text to image</option><option value="image_editing">Image editing</option><option value="transparency">Transparent background</option></select></label></div>
  {!filtered.length&&<p className="muted">No models match your search.</p>}
  <div className="model-manager-list">{filtered.map((model,index)=>{return <section className="model-manager-row" key={model.id}>
   <div className="model-manager-heading"><div><strong>{model.alias||model.label}</strong> <span className="model-status">{model.status||'unknown'}</span><p className="muted">{model.id} · OpenAI</p></div><div className="actions"><button type="button" aria-label={'Move '+model.label+' up'} disabled={busy||index===0} onClick={()=>move(model.id,-1)}>↑</button><button type="button" aria-label={'Move '+model.label+' down'} disabled={busy||index===filtered.length-1} onClick={()=>move(model.id,1)}>↓</button></div></div>
   <label>Friendly alias for {model.label}<input value={model.alias} maxLength={120} placeholder={model.label} onChange={event=>update(model.id,{alias:event.target.value})}/></label>
   <label className="model-active"><input type="checkbox" checked={model.active} onChange={event=>update(model.id,{active:event.target.checked})}/> Active in model picker</label>
  </section>;})}</div>
  <div className="modal-actions"><button type="button" className="secondary" disabled={busy} onClick={onBack}>Back to settings</button><button className="primary" disabled={busy}>Save models</button></div>
 </form>;
}
