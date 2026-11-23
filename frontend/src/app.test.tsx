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
 it('edits the studio model from the top bar and supports per-card overrides',async()=>{
  let settings={instructions:'Preserve identity',comfyui_url:'http://localhost:8188',openai_model:null as string|null};
  const cards:unknown[]=[];const requests:{url:string;method:string;body:any}[]=[];
  vi.stubGlobal('EventSource',class{close(){} onmessage:any});
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any={})=>{
   const method=opts.method||'GET';const body=opts.body?JSON.parse(opts.body):null;requests.push({url,method,body});
   let data:any={};
   if(url==='/api/presets')data={Pose:'A dynamic pose'};
   else if(url==='/api/workflows')data=[];
   else if(url==='/api/providers')data=[{id:'openai',configured:true,default_model:'env-model'}];
   else if(url==='/api/settings'){if(method==='PUT')settings=body;data=settings;}
   else if(url==='/api/projects')data=[{id:'p',name:'Thalia'}];
   else if(url==='/api/projects/p/cards'){data={...body,id:'c'};cards.push(data);}
   else if(url==='/api/projects/p')data={id:'p',name:'Thalia',instructions:'',cards,assets:[],runs:[]};
   return {ok:true,json:async()=>data};
  }));
  render(<App/>);
  await screen.findByRole('heading',{name:'Thalia'});
  const shortcut=screen.getByRole('combobox',{name:'Default OpenAI model'}) as HTMLSelectElement;
  expect(shortcut.selectedOptions[0].textContent).toContain('env-model');
  fireEvent.change(shortcut,{target:{value:'gpt-image-1.5'}});
  await waitFor(()=>expect(shortcut.value).toBe('gpt-image-1.5'));
  expect(requests.find(r=>r.url==='/api/settings'&&r.method==='PUT')?.body.openai_model).toBe('gpt-image-1.5');
  fireEvent.change(shortcut,{target:{value:''}});
  await waitFor(()=>expect(shortcut.value).toBe(''));
  fireEvent.click(screen.getByRole('button',{name:'Settings'}));
  const model=screen.getByLabelText('Default OpenAI model',{selector:'input'});
  fireEvent.change(model,{target:{value:'discarded-model'}});
  fireEvent.click(screen.getByRole('button',{name:'Close dialog'}));
  expect(shortcut.selectedOptions[0].textContent).toContain('env-model');
  fireEvent.click(screen.getByRole('button',{name:'Settings'}));
  fireEvent.change(screen.getByLabelText('Default OpenAI model',{selector:'input'}),{target:{value:'studio-model'}});
  fireEvent.click(screen.getByRole('button',{name:'Save settings'}));
  await waitFor(()=>expect(shortcut.value).toBe('studio-model'));
  expect(requests.filter(r=>r.url==='/api/settings'&&r.method==='PUT').at(-1)?.body.openai_model).toBe('studio-model');
  fireEvent.click(screen.getByRole('button',{name:/Add a generation card/}));
  fireEvent.change(screen.getByLabelText('OpenAI model override'),{target:{value:'card-model'}});
  fireEvent.click(screen.getByRole('button',{name:'Save card'}));
  await waitFor(()=>expect(requests.find(r=>r.url==='/api/projects/p/cards')?.body.model_override).toBe('card-model'));
 });
 it('offers explained reference image slots and preserves upload behavior and limits',async()=>{
  let assets=[{id:'s',role:'source',name:'source.png',path:'s.png'},{id:'c',role:'character',name:'character.png',path:'c.png'}];
  const requests:{url:string;method:string;body:any}[]=[];
  vi.stubGlobal('EventSource',class{close(){} onmessage:any});
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any={})=>{
   const method=opts.method||'GET';requests.push({url,method,body:opts.body});
   let data:any={};
   if(url==='/api/presets')data={};
   else if(url==='/api/workflows'||url==='/api/providers')data=[];
   else if(url==='/api/settings')data={instructions:'',comfyui_url:'',openai_model:null};
   else if(url==='/api/projects')data=[{id:'p',name:'Thalia'}];
   else if(url.startsWith('/api/assets/')&&url.endsWith('/reference')&&method==='DELETE'){const id=url.split('/')[3];assets=assets.filter(a=>a.id!==id);}
   else if(url==='/api/projects/p/assets'){const role=opts.body.get('role');assets=[...assets,{id:role+'-new',role,name:role+'-new.png',path:'new.png'},...(role==='character'?[{id:'third',role,name:'third.png',path:'third.png'}]:[])];}
   else if(url==='/api/projects/p')data={id:'p',name:'Thalia',instructions:'',cards:[],assets,runs:[]};
   return {ok:true,json:async()=>data};
  }));
  render(<App/>);
  await screen.findByRole('heading',{name:'Thalia'});
  expect(screen.getByRole('button',{name:/Source image: The starting image/}).getAttribute('title')).toBeTruthy();
  expect(screen.getByRole('button',{name:/Character references: Additional images/}).getAttribute('title')).toBeTruthy();
  expect(screen.getByRole('button',{name:/Style reference: An image/}).getAttribute('title')).toBeTruthy();
  expect(screen.queryByLabelText('Replace source image')).toBeNull();
  expect(screen.queryByLabelText('Add source image')).toBeNull();
  expect(screen.queryByText('Keep their identity. Explore the possibilities.')).toBeNull();
  expect(screen.getByLabelText('Add style image')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Add style image'),{target:{files:[new File(['image'],'style.png',{type:'image/png'})]}});
  await waitFor(()=>expect(screen.queryByLabelText('Add style image')).toBeNull());
  expect(screen.queryByLabelText('Replace style image')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Remove style-new.png'}));
  await screen.findByLabelText('Add style image');
  fireEvent.click(screen.getByRole('button',{name:'Remove source.png'}));
  await screen.findByLabelText('Add source image');
  fireEvent.change(screen.getByLabelText('Add source image'),{target:{files:[new File(['image'],'source2.png',{type:'image/png'})]}});
  await waitFor(()=>expect(screen.queryByLabelText('Add source image')).toBeNull());
  expect(requests.filter(r=>r.url==='/api/projects/p/assets').at(-1)?.body.get('role')).toBe('source');
  fireEvent.change(screen.getByLabelText('Add reference'),{target:{files:[new File(['image'],'new.png',{type:'image/png'})]}});
  await waitFor(()=>expect(screen.queryByLabelText('Add reference')).toBeNull());
  expect(requests.filter(r=>r.url==='/api/projects/p/assets').at(-1)?.body.get('role')).toBe('character');
  expect(screen.getByAltText('character-new.png')).toBeTruthy();
 });
 it('keeps the previous model selected when saving fails',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any={})=>{
   if(url==='/api/settings'&&opts.method==='PUT')return {ok:false,json:async()=>({detail:'Could not save model'})};
   const data=url==='/api/settings'?{instructions:'',comfyui_url:'',openai_model:null}:url==='/api/presets'?{}:[];
   return {ok:true,json:async()=>data};
  }));
  render(<App/>);
  const shortcut=await screen.findByRole('combobox',{name:'Default OpenAI model'}) as HTMLSelectElement;
  await waitFor(()=>expect(shortcut.disabled).toBe(false));
  fireEvent.change(shortcut,{target:{value:'gpt-image-1.5'}});
  expect((await screen.findByRole('alert')).textContent).toContain('Could not save model');
  expect(shortcut.value).toBe('');
 });
});
