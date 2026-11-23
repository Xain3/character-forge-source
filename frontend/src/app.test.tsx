// @vitest-environment jsdom
import React from 'react';
import {describe,it,expect,vi,afterEach} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {App} from './main';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('character workspace',()=>{
 it('creates a character and a generation card, then submits a pipeline',async()=>{
  let exists=false;const cards:unknown[]=[];const requests:{url:string;method:string;body:any}[]=[];
  vi.stubGlobal('EventSource',class{close(){} onmessage:any});
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any={})=>{
   const method=opts.method||'GET';const body=opts.body?JSON.parse(opts.body):null;requests.push({url,method,body});
   let data:any={};
   if(url==='/api/presets')data={Pose:'A dynamic pose'};
   else if(url==='/api/workflows')data=[];
   else if(url==='/api/providers')data=[{id:'openai',configured:false}];
   else if(url==='/api/settings')data={instructions:'Preserve identity',comfyui_url:'http://localhost:8188'};
   else if(url==='/api/projects'&&method==='POST'){exists=true;data={id:'p',name:body.name};}
   else if(url==='/api/projects')data=exists?[{id:'p',name:'Thalia'}]:[];
   else if(url==='/api/projects/p/cards'){data={...body,id:'c'};cards.push(data);}
   else if(url==='/api/projects/p')data={id:'p',name:'Thalia',instructions:'',cards,assets:[],runs:[]};
   else if(url==='/api/projects/p/runs')data=[];
   return {ok:true,json:async()=>data};
  }));
  render(<App/>);
  fireEvent.click(await screen.findByRole('button',{name:'Create your first character'}));
  fireEvent.change(screen.getByLabelText('Character name'),{target:{value:'Thalia'}});
  fireEvent.click(screen.getByRole('button',{name:'Create character'}));
  await screen.findByRole('heading',{name:'Thalia'});
  fireEvent.click(screen.getByRole('button',{name:/Add a generation card/}));
  fireEvent.click(screen.getByRole('button',{name:'Save card'}));
  await screen.findByRole('heading',{name:'Pose'});
  fireEvent.click(screen.getByRole('button',{name:'Run pipeline'}));
  await waitFor(()=>expect(requests.some(r=>r.url.endsWith('/runs')&&r.body.pipeline&&r.body.card_ids[0]==='c')).toBe(true));
 });
 it('shows a failed initial request as an actionable error',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:false,json:async()=>({detail:'Backend unavailable'})})));
  render(<App/>);
  expect((await screen.findByRole('alert')).textContent).toContain('Backend unavailable');
 });
});
