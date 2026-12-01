import React, {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError, InterfaceError} from './i18n';
import type {LibraryApi} from './savedCards';
import './primitive-presets.css';

export type PrimitivePresetContent={title:string;prompt:string;provider?:'openai'|'comfyui'|null;model_override?:string|null;workflow_id?:string|null;parameters?:Record<string,unknown>|null};
export type PrimitivePreset={id:string;builtin:boolean;archived:boolean;revision:number;preset:PrimitivePresetContent;revisions:{revision:number;preset:PrimitivePresetContent}[]};
type Draft={id?:string;baseRevision?:number;content:PrimitivePresetContent;parameters:string;original:string};
const snapshot=(content:PrimitivePresetContent,parameters:string)=>JSON.stringify({content,parameters});

export function PrimitivePresets({api,onDirtyChange,onChanged,onBack,workflows=[]}:{api:LibraryApi;onDirtyChange:(dirty:boolean)=>void;onChanged:()=>Promise<void>;onBack:()=>void;workflows?:{id:string;name:string}[]}){
 const {t}=useTranslation();
 const [items,setItems]=useState<PrimitivePreset[]>([]),[loaded,setLoaded]=useState(false),[includeArchived,setIncludeArchived]=useState(false);
 const [draft,setDraft]=useState<Draft|null>(null),[revisions,setRevisions]=useState<Record<string,number>>({}),[error,setError]=useState<unknown>(null),[pending,setPending]=useState(false);
 const dirty=!!draft&&snapshot(draft.content,draft.parameters)!==draft.original;
 useEffect(()=>{onDirtyChange(dirty);return()=>onDirtyChange(false);},[dirty,onDirtyChange]);
 useEffect(()=>{if(!dirty)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 async function load(){const result:PrimitivePreset[]=await api('/primitive-presets?include_archived=true');setItems(result);setLoaded(true);}
 useEffect(()=>{let active=true;api('/primitive-presets?include_archived=true').then((result:PrimitivePreset[])=>{if(active){setItems(result);setLoaded(true);}}).catch((e:unknown)=>{if(active)setError(e);});return()=>{active=false;};},[api]);
 function begin(content:PrimitivePresetContent,id?:string,baseRevision?:number){const copy=structuredClone(content),parameters=copy.parameters==null?'':JSON.stringify(copy.parameters,null,2);setDraft({id,baseRevision,content:copy,parameters,original:snapshot(copy,parameters)});setError(null);}
 function cancel(){if(dirty&&!window.confirm(t('components.primitivePresets.discard')))return;setDraft(null);setError(null);}
 function setOptional(key:'provider'|'model_override'|'workflow_id',value:string){setDraft(current=>{if(!current)return current;const content={...current.content};if(value)Object.assign(content,{[key]:value});else delete content[key];return {...current,content};});}
 async function save(){
  if(!draft)return;
  if(!draft.content.title.trim()||!draft.content.prompt.trim()){setError(new InterfaceError('components.primitivePresets.required'));return;}
  const content={...draft.content};
  try{
   if(draft.parameters.trim()){
    const parsed:unknown=JSON.parse(draft.parameters);
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error();
    content.parameters=parsed as Record<string,unknown>;
   }else if(draft.parameters!==JSON.parse(draft.original).parameters)delete content.parameters;
  }catch{setError(new InterfaceError('components.primitivePresets.invalidParameters'));return;}
  setPending(true);setError(null);
  try{
   await api(draft.id?'/primitive-presets/'+encodeURIComponent(draft.id):'/primitive-presets',draft.id?'PUT':'POST',draft.id?{...content,base_revision:draft.baseRevision}:content);
   setDraft(null);
   await Promise.all([load(),onChanged()]);
  }catch(e){setError(e);}finally{setPending(false);}
 }
 async function archive(item:PrimitivePreset){
  if(!item.archived&&!window.confirm(t('components.primitivePresets.confirmArchive',{title:item.preset.title})))return;
  setPending(true);setError(null);
  try{await api('/primitive-presets/'+encodeURIComponent(item.id)+(item.archived?'/restore':'/archive'),'POST');await Promise.all([load(),onChanged()]);}catch(e){setError(e);}finally{setPending(false);}
 }
 return <div className="primitive-presets">
  <p className="muted">{t('components.primitivePresets.explanation')}</p>
  {!!error&&<div role="alert" className="alert">{interfaceError(error)}</div>}
  {draft?<form onSubmit={e=>{e.preventDefault();void save();}}>
   <h3>{t(draft.id?'components.primitivePresets.editHeading':'components.primitivePresets.createHeading')}</h3>
   <label>{t('components.primitivePresets.title')}<input required maxLength={120} value={draft.content.title} onChange={e=>setDraft({...draft,content:{...draft.content,title:e.target.value}})}/></label>
   <label>{t('components.primitivePresets.prompt')}<textarea required maxLength={20000} rows={5} value={draft.content.prompt} onChange={e=>setDraft({...draft,content:{...draft.content,prompt:e.target.value}})}/></label>
   <p className="muted">{t('components.primitivePresets.defaultsHelp')}</p>
   <label>{t('components.primitivePresets.provider')}<select value={draft.content.provider||''} onChange={e=>setOptional('provider',e.target.value)}><option value="">{t('components.primitivePresets.inherit')}</option><option value="openai">OpenAI</option><option value="comfyui">ComfyUI</option></select></label>
   <label>{t('components.primitivePresets.model')}<input maxLength={120} value={draft.content.model_override||''} onChange={e=>setOptional('model_override',e.target.value)}/></label>
   <label>{t('components.primitivePresets.workflow')}<select value={draft.content.workflow_id||''} onChange={e=>setOptional('workflow_id',e.target.value)}><option value="">{t('components.primitivePresets.inherit')}</option>{draft.content.workflow_id&&!workflows.some(workflow=>workflow.id===draft.content.workflow_id)&&<option value={draft.content.workflow_id}>{t('components.primitivePresets.missingWorkflow',{id:draft.content.workflow_id})}</option>}{workflows.map(workflow=><option key={workflow.id} value={workflow.id}>{workflow.name}</option>)}</select></label>
   <label>{t('components.primitivePresets.parameters')}<textarea className="code" rows={5} value={draft.parameters} onChange={e=>setDraft({...draft,parameters:e.target.value})}/></label>
   <div className="actions"><button type="button" disabled={pending} onClick={cancel}>{t('common.cancel')}</button><button className="primary" disabled={pending}>{t(draft.id?'components.primitivePresets.saveRevision':'components.primitivePresets.create')}</button></div>
  </form>:<>
   <div className="actions"><button type="button" disabled={pending} onClick={()=>begin({title:'',prompt:''})}>{t('components.primitivePresets.create')}</button><button type="button" disabled={pending} onClick={onBack}>{t('components.primitivePresets.back')}</button></div>
   <label className="primitive-archived"><input type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/>{t('components.primitivePresets.showArchived')}</label>
   {loaded&&<div className="primitive-list">{items.filter(item=>includeArchived||!item.archived).map(item=>{const revision=revisions[item.id]||item.revision;const selected=item.revisions.find(v=>v.revision===revision)||item.revisions[item.revisions.length-1];return <article className="settings-info" key={item.id}>
    <div className="primitive-heading"><h3>{item.preset.title}</h3><span>{t(item.builtin?'components.primitivePresets.builtin':item.archived?'components.primitivePresets.archived':'components.primitivePresets.custom')}</span></div>
    <label>{t('components.primitivePresets.revision')}<select value={revision} onChange={e=>setRevisions(current=>({...current,[item.id]:Number(e.target.value)}))}>{[...item.revisions].reverse().map(v=><option key={v.revision} value={v.revision}>{t('components.primitivePresets.revisionNumber',{number:formatNumber(v.revision)})}</option>)}</select></label>
    <p className="primitive-prompt">{selected.preset.prompt}</p><details><summary>{t('components.primitivePresets.configuration')}</summary><pre>{JSON.stringify(selected.preset,null,2)}</pre></details>
    <div className="actions"><button type="button" disabled={pending} onClick={()=>begin(selected.preset)}>{t('components.primitivePresets.duplicate')}</button>{!item.builtin&&!item.archived&&<button type="button" disabled={pending} onClick={()=>begin(item.preset,item.id,item.revision)}>{t('components.primitivePresets.edit')}</button>}{!item.builtin&&<button type="button" disabled={pending} onClick={()=>void archive(item)}>{t(item.archived?'components.primitivePresets.restore':'components.primitivePresets.archive')}</button>}</div>
   </article>;})}</div>}
  </>}
 </div>;
}
