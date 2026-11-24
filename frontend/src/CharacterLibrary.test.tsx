// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {App} from './main';

afterEach(()=>{cleanup();vi.unstubAllGlobals();localStorage.clear();});

function setup(){
 let characters=[{id:'a',name:'Alpha'},{id:'b',name:'Beta'}];
 let trash:{id:string;name:string}[]=[];
 let instructions='original';
 const requests:{url:string;method:string;body:any}[]=[];
 let releaseSave:(()=>void)|null=null;
 let holdSave=false;
 vi.stubGlobal('EventSource',class{onmessage:any;close(){}});
 vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any={})=>{
  const method=opts.method||'GET',body=opts.body?JSON.parse(opts.body):null;
  requests.push({url,method,body});
  let data:any={};
  if(url==='/api/settings')data={instructions:'',comfyui_url:'',openai_model:null,startup_page:'last_opened'};
  else if(url==='/api/presets')data={};
  else if(url==='/api/workflows'||url==='/api/providers')data=[];
  else if(url==='/api/projects/trash')data=[...trash];
  else if(url==='/api/projects')data=[...characters];
  else if(url.endsWith('/name')){const item=characters.find(item=>url.includes('/'+item.id+'/'));if(item)item.name=body.name;}
  else if(url.endsWith('/duplicate')){data={id:'copy',name:body.name};characters.push(data);}
  else if(url.endsWith('/restore')){const item=trash.find(item=>url.includes('/'+item.id+'/'));if(item){characters.push(item);trash=trash.filter(c=>c!==item);}}
  else if(url.startsWith('/api/projects/')){
   const id=url.split('/')[3],item=characters.find(c=>c.id===id);
   if(method==='DELETE'&&item){trash.push(item);characters=characters.filter(c=>c!==item);}
   else if(method==='PUT'){if(holdSave)await new Promise<void>(resolve=>{releaseSave=resolve;});instructions=body.instructions;if(item)item.name=body.name;}
   else data={...item,instructions,cards:[],assets:[],runs:[]};
  }
  return {ok:true,json:async()=>data};
 }));
 return {requests,hold:()=>{holdSave=true;},release:()=>releaseSave?.(),remoteTrash:(id:string)=>{const item=characters.find(c=>c.id===id);if(item){trash.push(item);characters=characters.filter(c=>c!==item);}}};
}

describe('character library actions',()=>{
 it('supports keyboard menus and preserves unsaved instructions during a pending save and rename',async()=>{
  const state=setup();render(<App/>);
  await screen.findByRole('heading',{name:'Alpha'});
  const input=screen.getByLabelText('Character instructions');
  fireEvent.change(input,{target:{value:'my draft'}});
  state.hold();fireEvent.blur(input);
  const trigger=screen.getByRole('button',{name:'Actions for Alpha'});
  fireEvent.keyDown(trigger,{key:'ArrowDown'});
  expect(screen.getByRole('menuitem',{name:'Rename'})).toBe(document.activeElement);
  fireEvent.keyDown(screen.getByRole('menu'),{key:'Escape'});
  expect(trigger).toBe(document.activeElement);
  fireEvent.click(trigger);fireEvent.click(screen.getByRole('menuitem',{name:'Rename'}));
  fireEvent.change(screen.getByLabelText('Character name'),{target:{value:'Renamed'}});
  state.release();
  await waitFor(()=>expect((screen.getByRole('button',{name:'Rename'}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'Rename'}));
  await screen.findByRole('heading',{name:'Renamed'});
  expect((screen.getByLabelText('Character instructions') as HTMLTextAreaElement).value).toBe('my draft');
  expect(state.requests.find(r=>r.method==='PATCH')?.body).toEqual({name:'Renamed'});
  expect(state.requests.find(r=>r.method==='PUT')?.body.instructions).toBe('my draft');
 });
 it.each([['Duplicate',true],['Create from',false]])('sends %s with the right reference policy',async(action,include_references)=>{
  const state=setup();render(<App/>);
  await screen.findByRole('heading',{name:'Alpha'});
  fireEvent.click(screen.getByRole('button',{name:'Actions for Beta'}));
  expect((screen.getByRole('menuitem',{name:'Create variant'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('menuitem',{name:action}));
  fireEvent.change(screen.getByLabelText('Character name'),{target:{value:'New character'}});
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:action}));
  await screen.findByRole('heading',{name:'New character'});
  expect(state.requests.find(r=>r.url==='/api/projects/b/duplicate')?.body).toEqual({name:'New character',include_references});
 });
 it('trashes the active character, clears its remembered id, and restores it without reopening',async()=>{
  setup();render(<App/>);await screen.findByRole('heading',{name:'Alpha'});
  await waitFor(()=>expect(localStorage.getItem('character-forge:last-character')).toBe('a'));
  fireEvent.click(screen.getByRole('button',{name:'Actions for Alpha'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Move to trash'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Move to trash'}));
  await screen.findByRole('heading',{name:/One character/});
  expect(localStorage.getItem('character-forge:last-character')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Trash'}));
  fireEvent.click(await screen.findByRole('button',{name:'Restore Alpha'}));
  await screen.findByRole('button',{name:'A Alpha'});
  expect(localStorage.getItem('character-forge:last-character')).toBeNull();
  expect(screen.getByRole('heading',{name:/One character/})).toBeTruthy();
 });
 it('reconciles an active character trashed in another browser on focus',async()=>{
  const state=setup();render(<App/>);await screen.findByRole('heading',{name:'Alpha'});
  await waitFor(()=>expect(localStorage.getItem('character-forge:last-character')).toBe('a'));
  state.remoteTrash('a');
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  await screen.findByRole('heading',{name:/One character/});
  expect(localStorage.getItem('character-forge:last-character')).toBeNull();
 });
});
