import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError} from './i18n';
import './layout-templates.css';

type Card = {id:string;title:string;prompt:string;provider:string;parameters:Record<string,unknown>;workflow_id:string|null;parent_id:string|null;model_override?:string|null;tags?:string[];export_options?:unknown};
type Template = {id:string;name:string;builtin:boolean;card_count:number};
type Detail = Template & {revision:number;cards:Card[];revisions:{revision:number;cards:Card[]}[]};
type DraftCard = Card & {parametersText:string;exportText:string;tagsText:string};
type Draft = {name:string;cards:DraftCard[];sourceId:string|null;baseRevision:number|null;dirty:boolean};
type Props = {
 project:{id:string;cards:{id:string;title:string;parent_id:string|null}[]};
 busy:boolean;api:(path:string,method?:string,body?:unknown)=>Promise<any>;
 act:(fn:()=>Promise<unknown>)=>Promise<void>;refresh:()=>Promise<void>;
 notify:(message:InterfaceError)=>void;showBoard:()=>void;
 workflows?:{id:string;name:string}[];models?:{id:string;label:string;alias?:string}[];
 onDirtyChange?:(dirty:boolean)=>void;openaiDefaults?:(model:string|null)=>Record<string,unknown>;
};
const draftCard=(card:Card):DraftCard=>({...card,parametersText:JSON.stringify(card.parameters||{},null,2),exportText:JSON.stringify(card.export_options??null,null,2),tagsText:(card.tags||[]).join(',')});
const newId=()=>globalThis.crypto.randomUUID();
function isObject(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function possibleParent(cards:DraftCard[],child:string,parent:string){
 let cursor:string|null=parent;
 const seen=new Set<string>();
 while(cursor){if(cursor===child||seen.has(cursor))return false;seen.add(cursor);cursor=cards.find(card=>card.id===cursor)?.parent_id||null;}
 return true;
}

export function LayoutTemplates({project,busy,api,act,refresh,notify,showBoard,workflows=[],models=[],onDirtyChange,openaiDefaults}:Props){
 const {t}=useTranslation(undefined,{i18n});
 const [templates,setTemplates]=useState<Template[]>([]),[chosen,setChosen]=useState('basic'),[detail,setDetail]=useState<Detail|null>(null),[revision,setRevision]=useState<number|null>(null);
 const [draft,setDraft]=useState<Draft|null>(null),[savedCards,setSavedCards]=useState<{id:string;card:Card}[]>([]),[savedId,setSavedId]=useState(''),[name,setName]=useState(''),[validation,setValidation]=useState('');
 const [savingDraft,setSavingDraft]=useState(false);
 useEffect(()=>{onDirtyChange?.(!!draft?.dirty);return ()=>onDirtyChange?.(false);},[draft?.dirty,onDirtyChange]);
 async function load(){const items:Template[]=await api('/card-templates');setTemplates(items);}
 async function loadDetail(id:string){const result:Detail=await api('/card-templates/'+encodeURIComponent(id));return result&&Array.isArray(result.cards)&&Array.isArray(result.revisions)?result:null;}
 useEffect(()=>{void act(async()=>{await load();});},[]);
 useEffect(()=>{
  let active=true;setDetail(null);setRevision(null);
  if(chosen)void act(async()=>{const result=await loadDetail(chosen);if(active){setDetail(result);setRevision(result?.revision??null);}});
  return ()=>{active=false;};
 },[chosen]);
 const selected=templates.find(item=>item.id===chosen);
 const viewed=detail&&(revision===detail.revision?detail.cards:detail.revisions.find(item=>item.revision===revision)?.cards);
 function discard(){return !draft?.dirty||window.confirm(t('components.layouts.discardDraft'));}
 function begin(cards:Card[],draftName:string,sourceId:string|null,baseRevision:number|null=null){if(!discard())return;setValidation('');setDraft({name:draftName,cards:cards.map(draftCard),sourceId,baseRevision,dirty:false});void act(async()=>{const items=await api('/saved-cards');setSavedCards(Array.isArray(items)?items:[]);});}
 function update(fn:(draft:Draft)=>Draft){setDraft(current=>current?{...fn(current),dirty:true}:current);setValidation('');}
 function changeCard(id:string,patch:Partial<DraftCard>){update(current=>({...current,cards:current.cards.map(card=>card.id===id?{...card,...patch}:card)}));}
 async function save(asNew:boolean){
  if(!draft||savingDraft)return;
  const pendingDraft=draft;
  let cards:Card[];
  try{
   cards=pendingDraft.cards.map(({parametersText,exportText,tagsText,...card})=>{
    const parameters:unknown=JSON.parse(parametersText),export_options:unknown=JSON.parse(exportText);
    if(!isObject(parameters)||(export_options!==null&&!isObject(export_options)))throw new Error();
    return {id:card.id,title:card.title,prompt:card.prompt,provider:card.provider,parameters,workflow_id:card.workflow_id,parent_id:card.parent_id,model_override:card.model_override??null,tags:tagsText.split(',').map(tag=>tag.trim()).filter(Boolean),export_options};
   });
  }catch{setValidation(t('components.layouts.invalidJson'));return;}
  if(!pendingDraft.name.trim()||cards.some(card=>!card.title.trim())){setValidation(t('components.layouts.requiredFields'));return;}
  setSavingDraft(true);
  try{
   await act(async()=>{
    const result=await api(asNew?'/card-templates/drafts':'/card-templates/'+encodeURIComponent(pendingDraft.sourceId!),asNew?'POST':'PUT',asNew?{name:pendingDraft.name.trim(),cards}:{name:pendingDraft.name.trim(),cards,base_revision:pendingDraft.baseRevision});
    const id=asNew?result.id:pendingDraft.sourceId!;
    await load();setDraft(current=>current===pendingDraft?null:current);setChosen(id);
    if(id===chosen){const next=await loadDetail(id);setDetail(next);setRevision(next?.revision??null);}
    notify(new InterfaceError('components.layouts.saved'));
   });
  }finally{setSavingDraft(false);}
 }
 const draftDisabled=busy||savingDraft;
 return <section className="template-controls layout-manager">
  <h2>{t('components.layouts.heading')}</h2>
  <p className="muted">{t('components.layouts.explanation')}</p>
  <div className="layout-browser"><nav className="layout-template-list" aria-label={t('components.layouts.list')}>
   <h3>{t('components.layouts.list')}</h3>
   <label>{t('components.layouts.choose')}<select value={chosen} onChange={e=>{if(discard()){setDraft(null);setChosen(e.target.value);}}}>{templates.map(template=><option value={template.id} key={template.id}>{t('components.layouts.option',{name:template.builtin&&template.id==='basic'?t('components.layouts.basic'):template.name,count:template.card_count,formattedCount:formatNumber(template.card_count)})}</option>)}</select></label>
   {templates.map(template=><button type="button" className={chosen===template.id?'selected':''} aria-current={chosen===template.id?'true':undefined} key={template.id} onClick={()=>{if(chosen!==template.id&&discard()){setDraft(null);setChosen(template.id);}}}>{t('components.layouts.option',{name:template.builtin&&template.id==='basic'?t('components.layouts.basic'):template.name,count:template.card_count,formattedCount:formatNumber(template.card_count)})}</button>)}
  </nav><div className="layout-detail">
  <div className="actions">
   <button type="button" className="primary" disabled={busy||!selected} onClick={()=>{if(discard())void act(async()=>{await api('/projects/'+project.id+'/card-templates/'+encodeURIComponent(chosen),'POST');await refresh();notify(new InterfaceError('components.layouts.added'));showBoard();});}}>{t('components.layouts.add')}</button>
   <button type="button" disabled={busy} onClick={()=>begin([],'',null)}>{t('components.layouts.blank')}</button>
   {selected&&!selected.builtin&&<button type="button" className="danger" disabled={busy} onClick={()=>{if(discard()&&window.confirm(t('components.layouts.confirmDelete')))void act(async()=>{await api('/card-templates/'+encodeURIComponent(chosen),'DELETE');await load();setDraft(null);setChosen('basic');});}}>{t('components.layouts.delete')}</button>}
  </div>
  <p className="muted">{t('components.layouts.applyExplanation')}</p>
  {detail&&<section className="layout-inspect" aria-label={t('components.layouts.inspect')}>
   <h3>{t('components.layouts.inspect')}</h3>
   <label>{t('components.layouts.revision')}<select value={revision??''} onChange={e=>setRevision(Number(e.target.value))}>{[...new Set([detail.revision,...detail.revisions.map(item=>item.revision)])].sort((a,b)=>b-a).map(value=><option key={value} value={value}>{t('components.layouts.revisionNumber',{number:formatNumber(value)})}</option>)}</select></label>
   <ol className="layout-list">{viewed?.map(card=><li key={card.id}><strong>{card.title}</strong><p>{card.prompt}</p><p className="muted">{t('components.layouts.cardSummary',{provider:card.provider,model:card.model_override||t('components.layouts.defaultModel'),workflow:card.workflow_id||t('components.layouts.none')})}</p><p className="muted">{card.parent_id?t('components.layouts.connectedTo',{title:viewed.find(parent=>parent.id===card.parent_id)?.title||card.parent_id}):t('components.layouts.noConnection')}</p><details><summary>{t('components.layouts.configuration')}</summary><pre>{JSON.stringify({parameters:card.parameters,tags:card.tags||[],export_options:card.export_options??null},null,2)}</pre></details></li>)}</ol>
   {!viewed?.length&&<p className="muted">{t('components.layouts.empty')}</p>}
   <div className="actions"><button type="button" disabled={busy||!viewed} onClick={()=>begin(viewed||[],detail.name,detail.builtin?null:detail.id,detail.builtin?null:detail.revision)}>{t(detail.builtin?'components.layouts.copyBasic':'components.layouts.editDraft')}</button>
   {!detail.builtin&&revision!==detail.revision&&<button type="button" disabled={busy} onClick={()=>{if(discard()&&window.confirm(t('components.layouts.confirmRestore')))void act(async()=>{await api('/card-templates/'+encodeURIComponent(chosen)+'/revisions/'+revision+'/restore','POST');const next=await loadDetail(chosen);setDetail(next);setRevision(next?.revision??null);setDraft(null);await load();notify(new InterfaceError('components.layouts.restored'));});}}>{t('components.layouts.restore')}</button>}</div>
  </section>}
  </div></div>
  {draft&&<section className="layout-editor" aria-label={t('components.layouts.editor')}>
   <h3>{t('components.layouts.editor')}</h3><p className="muted">{t('components.layouts.draftExplanation')}</p>
   <fieldset disabled={draftDisabled}>
   <label>{t('components.layouts.draftName')}<input maxLength={120} value={draft.name} onChange={e=>update(d=>({...d,name:e.target.value}))}/></label>
   <div className="layout-draft-grid">{draft.cards.map((card,index)=><article className="model-manager-row layout-draft-card" key={card.id}>
    <h3>{t('components.layouts.cardNumber',{number:formatNumber(index+1),title:card.title})}</h3>
    <label>{t('components.layouts.cardTitle')}<input maxLength={120} value={card.title} onChange={e=>changeCard(card.id,{title:e.target.value})}/></label>
    <label>{t('components.layouts.prompt')}<textarea rows={3} value={card.prompt} onChange={e=>changeCard(card.id,{prompt:e.target.value})}/></label>
    <label>{t('components.layouts.provider')}<select value={card.provider} onChange={e=>{const provider=e.target.value,parameters=provider==='comfyui'?{}:openaiDefaults?.(card.model_override||null)||{};changeCard(card.id,{provider,parameters,parametersText:JSON.stringify(parameters,null,2)});}}><option value="openai">OpenAI Images</option><option value="comfyui">ComfyUI</option></select></label>
    {card.provider==='openai'?<label>{t('components.layouts.model')}<select value={card.model_override||''} onChange={e=>{const model_override=e.target.value||null,parameters=openaiDefaults?.(model_override)||{};changeCard(card.id,{model_override,parameters,parametersText:JSON.stringify(parameters,null,2)});}}><option value="">{t('components.layouts.defaultModel')}</option>{card.model_override&&!models.some(model=>model.id===card.model_override)&&<option value={card.model_override}>{card.model_override}</option>}{models.map(model=><option key={model.id} value={model.id}>{model.alias||model.label}</option>)}</select></label>:<label>{t('components.layouts.workflow')}<select value={card.workflow_id||''} onChange={e=>changeCard(card.id,{workflow_id:e.target.value||null})}><option value="">{t('components.layouts.none')}</option>{card.workflow_id&&!workflows.some(workflow=>workflow.id===card.workflow_id)&&<option value={card.workflow_id}>{card.workflow_id}</option>}{workflows.map(workflow=><option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select></label>}
    <label>{t('components.layouts.parent')}<select value={card.parent_id||''} onChange={e=>changeCard(card.id,{parent_id:e.target.value||null})}><option value="">{t('components.layouts.noConnection')}</option>{draft.cards.filter(parent=>possibleParent(draft.cards,card.id,parent.id)).map(parent=><option value={parent.id} key={parent.id}>{parent.title}</option>)}</select></label>
    <label>{t('components.layouts.tags')}<input value={card.tagsText} onChange={e=>changeCard(card.id,{tagsText:e.target.value})}/></label>
    <label>{t('components.layouts.parameters')}<textarea className="code" rows={4} value={card.parametersText} onChange={e=>changeCard(card.id,{parametersText:e.target.value})}/></label>
    <label>{t('components.layouts.exportOptions')}<textarea className="code" rows={3} value={card.exportText} onChange={e=>changeCard(card.id,{exportText:e.target.value})}/></label>
    <div className="actions"><button type="button" disabled={index===0} aria-label={t('components.layouts.moveUpFor',{title:card.title})} onClick={()=>update(d=>{const cards=[...d.cards];[cards[index-1],cards[index]]=[cards[index],cards[index-1]];return {...d,cards};})}>{t('components.layouts.moveUp')}</button><button type="button" disabled={index===draft.cards.length-1} aria-label={t('components.layouts.moveDownFor',{title:card.title})} onClick={()=>update(d=>{const cards=[...d.cards];[cards[index+1],cards[index]]=[cards[index],cards[index+1]];return {...d,cards};})}>{t('components.layouts.moveDown')}</button><button type="button" aria-label={t('components.layouts.removeFor',{title:card.title})} onClick={()=>update(d=>({...d,cards:d.cards.filter(item=>item.id!==card.id).map(item=>item.parent_id===card.id?{...item,parent_id:null}:item)}))}>{t('components.layouts.remove')}</button></div>
   </article>)}</div>
   <div className="actions"><button type="button" onClick={()=>update(d=>({...d,cards:[...d.cards,draftCard({id:newId(),title:t('components.layouts.newCard'),prompt:'',provider:'openai',parameters:openaiDefaults?.(null)||{},workflow_id:null,parent_id:null,model_override:null,tags:[],export_options:null})]}))}>{t('components.layouts.addBlankCard')}</button></div>
   <label>{t('components.layouts.savedCard')}<select value={savedId} onChange={e=>setSavedId(e.target.value)}><option value="">{t('components.layouts.chooseSaved')}</option>{savedCards.map(item=><option key={item.id} value={item.id}>{item.card.title}</option>)}</select></label>
   <button type="button" disabled={!savedCards.some(item=>item.id===savedId)} onClick={()=>{const item=savedCards.find(item=>item.id===savedId);if(item){update(d=>({...d,cards:[...d.cards,draftCard({...item.card,id:newId(),parent_id:null})]}));setSavedId('');}}}>{t('components.layouts.addSaved')}</button>
   <p className="muted">{t('components.layouts.savedConnection')}</p>
   {validation&&<p role="alert">{validation}</p>}
   <div className="actions"><button type="button" className="primary" disabled={busy} onClick={()=>void save(true)}>{t('components.layouts.saveAsNew')}</button>{draft.sourceId&&<button type="button" disabled={busy} onClick={()=>void save(false)}>{t('components.layouts.saveRevision')}</button>}<button type="button" onClick={()=>{if(discard())setDraft(null);}}>{t('components.layouts.closeDraft')}</button></div>
   </fieldset>
  </section>}
  <form onSubmit={e=>{e.preventDefault();if(!discard())return;void act(async()=>{const saved:Template=await api('/card-templates','POST',{name,project_id:project.id});await load();setDraft(null);setChosen(saved.id);setName('');notify(new InterfaceError('components.layouts.saved'));});}}><label>{t('components.layouts.saveCurrent')}<input value={name} onChange={e=>setName(e.target.value)} maxLength={120} required placeholder={t('components.layouts.name')}/></label><button type="submit" disabled={busy||!project.cards.length||!name.trim()}>{t('components.layouts.save')}</button></form>
 </section>;
}
