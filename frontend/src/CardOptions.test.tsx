// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {App} from './main';
import {CardOptions} from './CardOptions';

afterEach(()=>{cleanup();vi.unstubAllGlobals();window.localStorage.clear();});

describe('card options',()=>{
 it('opens and dismisses the menu, confirms deletion, and surfaces dependency errors',async()=>{
  const onDelete=vi.fn().mockRejectedValue(new Error('Disconnect dependent cards first.'));
  render(<CardOptions title="Parent" hasParent={false} busy={false} onDelete={onDelete} onSave={vi.fn()}/>);
  const trigger=screen.getByRole('button',{name:'Options for Parent'});
  fireEvent.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(document,{key:'Escape'});
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem',{name:'Delete card'}));
  expect(onDelete).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog').textContent).toContain('Generated images and run history will remain');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Cancel'}));
  expect(onDelete).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem',{name:'Delete card'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Delete card'}));
  expect((await screen.findByRole('alert')).textContent).toContain('Disconnect dependent cards first.');
  expect(onDelete).toHaveBeenCalledTimes(1);
 });
 it('asks how to save a connected card',async()=>{
  const onSave=vi.fn().mockResolvedValue(undefined);
  render(<CardOptions title="Child" hasParent busy={false} onDelete={vi.fn()} onSave={onSave}/>);
  fireEvent.click(screen.getByRole('button',{name:'Options for Child'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Save card'}));
  expect((screen.getByRole('button',{name:'Save card'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Save connection/),{target:{value:'include'}});
  fireEvent.click(screen.getByRole('button',{name:'Save card'}));
  await waitFor(()=>expect(onSave).toHaveBeenCalledWith(true));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
 });
 it('uses the single-card endpoints and clears a deleted card from the selection',async()=>{
  let cards=[{id:'a',title:'Pose',prompt:'',provider:'openai',parameters:{},workflow_id:null,parent_id:null}];
  const requests:{url:string;method:string;body:unknown}[]=[];
  vi.stubGlobal('EventSource',class{close(){} onmessage:any});
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any={})=>{
   const method=opts.method||'GET';
   let data:unknown={};
   if(url==='/api/presets')data={};
   else if(url==='/api/workflows'||url==='/api/providers')data=[];
   else if(url==='/api/settings')data={instructions:'',comfyui_url:'',openai_model:null};
   else if(url==='/api/projects')data=[{id:'p',name:'Hero'}];
   else if(url==='/api/projects/p')data={id:'p',name:'Hero',instructions:'',cards:structuredClone(cards),assets:[],runs:[]};
   else if(url==='/api/saved-cards'){requests.push({url,method,body:JSON.parse(opts.body)});}
   else if(url==='/api/cards/a'&&method==='DELETE'){requests.push({url,method,body:null});cards=[];}
   return {ok:true,json:async()=>data};
  }));
  render(<App/>);
  await screen.findByRole('heading',{name:'Hero'});
  fireEvent.click(screen.getByLabelText('Select Pose'));
  fireEvent.click(screen.getByRole('button',{name:'Options for Pose'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Save as new card'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Save as new card'}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button',{name:'Options for Pose'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Delete card'}));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Delete card'}));
  await waitFor(()=>expect(screen.queryByLabelText('Select Pose')).toBeNull());
  await waitFor(()=>expect((screen.getByRole('button',{name:'Run selected (0)'}) as HTMLButtonElement).disabled).toBe(true));
  expect(requests).toEqual([{url:'/api/saved-cards',method:'POST',body:{card_id:'a',include_connection:false}},{url:'/api/cards/a',method:'DELETE',body:null}]);
 });
});
