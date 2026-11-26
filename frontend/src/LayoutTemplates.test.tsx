// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {LayoutTemplates} from './LayoutTemplates';

afterEach(()=>{cleanup();vi.restoreAllMocks();});
const card=(id:string,title:string,parent_id:string|null=null)=>({id,title,prompt:title+' prompt',provider:'openai',parameters:{n:1},workflow_id:null,parent_id,model_override:null,tags:[],export_options:null});
const props={project:{id:'p',cards:[]},busy:false,act:async(fn:()=>Promise<unknown>)=>{await fn();},refresh:vi.fn(),notify:vi.fn(),showBoard:vi.fn(),models:[{id:'model',label:'Model'}],workflows:[{id:'workflow',name:'Workflow'}]};

describe('layout template manager',()=>{
 it('filters template names while keeping Basic pinned and selection intact',async()=>{
  const templates=[{id:'custom',name:'Custom Layout',builtin:false,card_count:2},{id:'basic',name:'Basic',builtin:true,card_count:8},{id:'other',name:'Other',builtin:false,card_count:1}];
  const api=vi.fn(async(path:string)=>path==='/card-templates'?templates:{});
  render(<LayoutTemplates {...props} api={api}/>);
  const list=await screen.findByRole('navigation',{name:'Available templates'});
  await within(list).findByRole('button',{name:'Custom Layout (2 cards)'});
  expect(within(list).getAllByRole('button')[0]).toHaveAccessibleName('Basic (8 cards)');
  fireEvent.click(within(list).getByRole('button',{name:'Custom Layout (2 cards)'}));
  fireEvent.change(within(list).getByRole('searchbox',{name:'Filter templates'}),{target:{value:'  OTHER  '}});
  expect(within(list).getByRole('button',{name:'Basic (8 cards)'})).toBeInTheDocument();
  expect(within(list).getByRole('button',{name:'Other (1 card)'})).toBeInTheDocument();
  expect(within(list).queryByRole('button',{name:'Custom Layout (2 cards)'})).not.toBeInTheDocument();
  fireEvent.change(within(list).getByRole('searchbox',{name:'Filter templates'}),{target:{value:'nothing'}});
  expect(within(list).getAllByRole('button')).toHaveLength(1);
  fireEvent.change(within(list).getByRole('searchbox',{name:'Filter templates'}),{target:{value:''}});
  expect(within(list).getByRole('button',{name:'Custom Layout (2 cards)'})).toHaveAttribute('aria-current','true');
 });
 it('inspects revisions, edits a separate copy with connections, and saves a revision',async()=>{
  const first=card('a','First'),second=card('b','Second','a');
  let detail={id:'custom',name:'Custom',builtin:false,card_count:2,revision:2,cards:[first,second],revisions:[{revision:1,cards:[first]},{revision:2,cards:[first,second]}]};
  const requests:{path:string;method?:string;body?:any}[]=[];
  const api=vi.fn(async(path:string,method?:string,body?:any)=>{
   requests.push({path,method,body});
   if(path==='/card-templates')return [{id:'custom',name:'Custom',builtin:false,card_count:2}];
   if(path==='/saved-cards')return [{id:'s',card:card('source','Saved')}];
   if(path==='/card-templates/custom'&&method==='PUT'){detail={...detail,name:body.name,cards:body.cards,revision:3};return detail;}
   if(path==='/card-templates/custom')return detail;
   return {};
  });
  render(<LayoutTemplates {...props} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Custom (2 cards)'}));
  expect(await screen.findByText('Uses output from First')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Inspect revision'),{target:{value:'1'}});
  expect(screen.queryByText('Uses output from First')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Inspect revision'),{target:{value:'2'}});
  fireEvent.click(screen.getByRole('button',{name:'Edit layout'}));
  await screen.findByRole('option',{name:'Saved'});
  const editor=screen.getByRole('region',{name:'Layout draft editor'});
  fireEvent.change(within(editor).getByLabelText('Draft name'),{target:{value:'Revised'}});
  fireEvent.change(within(editor).getByLabelText('Saved card'),{target:{value:'s'}});
  fireEvent.click(within(editor).getByRole('button',{name:'Add saved card to draft'}));
  const savedPosition=within(editor).getByLabelText('Position for Saved');
  fireEvent.change(savedPosition,{target:{value:'2'}});
  fireEvent.blur(savedPosition);
  const savedArticle=within(editor).getByLabelText('Position for Saved').closest('article')!;
  fireEvent.change(within(savedArticle).getByLabelText('Parent card'),{target:{value:'a'}});
  fireEvent.change(within(savedArticle).getByLabelText('Provider'),{target:{value:'comfyui'}});
  fireEvent.change(within(savedArticle).getByLabelText('ComfyUI workflow'),{target:{value:'workflow'}});
  fireEvent.click(within(editor).getByRole('button',{name:'Save new revision'}));
  await waitFor(()=>expect(requests.some(r=>r.path==='/card-templates/custom'&&r.method==='PUT')).toBe(true));
  const body=requests.find(r=>r.method==='PUT')!.body;
  expect(body.name).toBe('Revised');
  expect(body.base_revision).toBe(2);
  expect(body.cards.map((c:any)=>c.title)).toEqual(['First','Saved','Second']);
  expect(body.cards[1]).toMatchObject({parent_id:'a',provider:'comfyui',workflow_id:'workflow'});
  expect(body.cards[2].parent_id).toBe('a');
  expect(requests.some(r=>r.path.startsWith('/projects/'))).toBe(false);
 });
 it('copies Basic as new, protects dirty drafts when applying, and validates JSON',async()=>{
  const basic={id:'basic',name:'Basic',builtin:true,card_count:1,revision:1,cards:[card('a','Basic card')],revisions:[{revision:1,cards:[card('a','Basic card')]}]};
  const api=vi.fn(async(path:string,method?:string)=>path==='/card-templates'?[basic]:path==='/saved-cards'?[]:path==='/card-templates/basic'?basic:method==='POST'?{id:'new'}:{});
  const showBoard=vi.fn();
  render(<LayoutTemplates {...props} showBoard={showBoard} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Copy Basic to draft'}));
  fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'My copy'}});
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button',{name:'Add template cards'}));
  expect(confirm).toHaveBeenCalledWith('Discard unsaved draft changes?');
  expect(showBoard).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Parameters (JSON object)'),{target:{value:'[]'}});
  fireEvent.click(screen.getByRole('button',{name:'Save as new template'}));
  expect(screen.getByRole('alert')).toHaveTextContent('Parameters must be a JSON object');
  fireEvent.change(screen.getByLabelText('Parameters (JSON object)'),{target:{value:'{"n":2}'}});
  fireEvent.click(screen.getByRole('button',{name:'Save as new template'}));
  await waitFor(()=>expect(api).toHaveBeenCalledWith('/card-templates/drafts','POST',expect.objectContaining({name:'My copy',cards:[expect.objectContaining({id:'a',parameters:{n:2}})]})));
 });
 it('restores a historical revision without applying it to the character',async()=>{
  let detail={id:'custom',name:'Custom',builtin:false,card_count:1,revision:2,cards:[card('b','Current')],revisions:[{revision:1,cards:[card('a','Earlier')]},{revision:2,cards:[card('b','Current')]}]};
  const api=vi.fn(async(path:string,method?:string)=>{
   if(path==='/card-templates')return [detail];
   if(path.endsWith('/restore')&&method==='POST'){detail={...detail,revision:3,cards:detail.revisions[0].cards};return detail;}
   if(path==='/card-templates/custom')return detail;
   return {};
  });
  vi.spyOn(window,'confirm').mockReturnValue(true);
  render(<LayoutTemplates {...props} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Custom (1 card)'}));
  await screen.findByLabelText('Inspect revision');
  fireEvent.change(screen.getByLabelText('Inspect revision'),{target:{value:'1'}});
  fireEvent.click(screen.getByRole('button',{name:'Restore this revision'}));
  await waitFor(()=>expect(api).toHaveBeenCalledWith('/card-templates/custom/revisions/1/restore','POST'));
  expect(await screen.findByText('Earlier')).toBeInTheDocument();
  expect(screen.getByLabelText('Inspect revision')).toHaveValue('3');
 });
 it('uses the current base revision when editing history and retains a stale draft',async()=>{
  const detail={id:'custom',name:'Custom',builtin:false,card_count:1,revision:2,cards:[card('b','Current')],revisions:[{revision:1,cards:[card('a','Earlier')]},{revision:2,cards:[card('b','Current')]}]};
  const api=vi.fn(async(path:string,method?:string)=>{
   if(path==='/card-templates')return [detail];
   if(path==='/saved-cards')return [];
   if(path==='/card-templates/custom'&&method==='PUT')throw new Error('Revision conflict');
   if(path==='/card-templates/custom')return detail;
   return {};
  });
  const act=async(fn:()=>Promise<unknown>)=>{try{await fn();}catch{}};
  render(<LayoutTemplates {...props} act={act} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Custom (1 card)'}));
  await screen.findByLabelText('Inspect revision');
  fireEvent.change(screen.getByLabelText('Inspect revision'),{target:{value:'1'}});
  fireEvent.click(screen.getByRole('button',{name:'Edit layout'}));
  fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'Unsaved'}});
  fireEvent.click(screen.getByRole('button',{name:'Save new revision'}));
  await waitFor(()=>expect(api).toHaveBeenCalledWith('/card-templates/custom','PUT',expect.objectContaining({base_revision:2,cards:[expect.objectContaining({title:'Earlier'})]})));
  expect(screen.getByLabelText('Draft name')).toHaveValue('Unsaved');
 });
 it('disables draft controls while a save is in flight',async()=>{
  const detail={id:'custom',name:'Custom',builtin:false,card_count:1,revision:1,cards:[card('a','First')],revisions:[{revision:1,cards:[card('a','First')]}]};
  let release:()=>void=()=>{};
  const savePending=new Promise<void>(resolve=>{release=resolve;});
  const api=vi.fn(async(path:string,method?:string)=>{
   if(path==='/card-templates')return [detail];
   if(path==='/saved-cards')return [];
   if(path==='/card-templates/custom'&&method==='PUT'){await savePending;return {...detail,revision:2};}
   if(path==='/card-templates/custom')return detail;
   return {};
  });
  render(<LayoutTemplates {...props} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Custom (1 card)'}));
  await screen.findByLabelText('Inspect revision');
  fireEvent.click(screen.getByRole('button',{name:'Edit layout'}));
  fireEvent.change(screen.getByLabelText('Draft name'),{target:{value:'Pending save'}});
  fireEvent.click(screen.getByRole('button',{name:'Save new revision'}));
  await waitFor(()=>expect(api).toHaveBeenCalledWith('/card-templates/custom','PUT',expect.anything()));
  expect(screen.getByLabelText('Draft name')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Add blank card'})).toBeDisabled();
  release();
  await waitFor(()=>expect(screen.queryByRole('region',{name:'Layout draft editor'})).toBeNull());
 });
 it('does not inject extra spaces while editing tags',async()=>{
  const tagged={...card('a','First'),tags:['First','Second'] as string[]};
  const detail={id:'custom',name:'Custom',builtin:false,card_count:1,revision:1,cards:[tagged],revisions:[{revision:1,cards:[tagged]}]};
  const api=vi.fn(async(path:string)=>path==='/card-templates'?[detail]:path==='/saved-cards'?[]:path==='/card-templates/custom'?detail:{});
  render(<LayoutTemplates {...props} api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Custom (1 card)'}));
  await screen.findByLabelText('Inspect revision');
  fireEvent.click(screen.getByRole('button',{name:'Edit layout'}));
  const tags=screen.getByLabelText('Tags (comma separated)') as HTMLInputElement;
  expect(tags.value).toBe('First,Second');
  fireEvent.change(tags,{target:{value:'First, Secon'}});
  expect(tags.value).toBe('First, Secon');
 });
});
