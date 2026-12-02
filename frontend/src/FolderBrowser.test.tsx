// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import './i18n';
import {FolderBrowser, type Folder} from './FolderBrowser';

afterEach(()=>cleanup());

function setup(){
 const stores:Record<string,Folder[]>={characters:[{id:'one',name:'First',item_ids:['a','b','missing']},{id:'two',name:'Second',item_ids:['b','missing']}],hero:[{id:'gallery',name:'Gallery folder',item_ids:['image']}]};
 const calls:{path:string;method:string;body:any}[]=[];
 let blocked=false;
 const request=vi.fn(async(path:string,method='GET',body?:any)=>{
  calls.push({path,method,body});const parts=path.split('/'),scope=parts[2],folders=stores[scope];
  if(method==='GET')return structuredClone(folders);
  if(method==='POST'&&parts.length===3){if(folders.some(f=>f.name.toLowerCase()===body.name.toLowerCase()))throw new Error('Name already exists');folders.push({id:'new',name:body.name,item_ids:[]});}
  else if(method==='PATCH'){folders.find(f=>f.id===parts[3])!.name=body.name;}
  else if(method==='PUT'){for(const folder of folders){folder.item_ids=folder.item_ids.filter(id=>id!==parts[4]);if(body.folder_ids.includes(folder.id))folder.item_ids.push(parts[4]);}}
  else if(method==='POST'&&parts[4]==='delete'){
   const target=folders.find(f=>f.id===parts[3])!;
   const shared=target.item_ids.filter(id=>folders.some(f=>f.id!==target.id&&f.item_ids.includes(id)));
   if(JSON.stringify(body.expected_members)!==JSON.stringify(target.item_ids)||JSON.stringify(body.expected_shared)!==JSON.stringify(shared))throw new Error('The folder contents changed. Review your choices again.');
   if(blocked)throw new Error('Image is referenced');stores[scope]=folders.filter(f=>f.id!==parts[3]);
  }
  else if(method==='DELETE')stores[scope]=folders.filter(f=>f.id!==parts[3]);
  return {ok:true};
 });
 const changed=vi.fn(async()=>{});
 const renderBrowser=(scope='characters',items=scope==='characters'?[{id:'a',name:'Alpha'},{id:'b',name:'Beta'},{id:'c',name:'Gamma'}]:[{id:'image',name:'Image'}])=><FolderBrowser scope={scope} items={items} request={request} onContentsChanged={changed}>{(items,membership)=><div>{items.map(item=><div key={item.id}><span>{item.name}</span>{membership(item)}</div>)}</div>}</FolderBrowser>;
 return {calls,stores,changed,renderBrowser,block:()=>{blocked=true;},unblock:()=>{blocked=false;}};
}

describe('folder browser',()=>{
 it('filters unfiled and folder views, persists multiple memberships and isolates scopes',async()=>{
  const state=setup(),result=render(state.renderBrowser());
  await screen.findByRole('option',{name:'First'});
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'unfiled'}});
  expect(screen.getByText('Gamma')).toBeTruthy();expect(screen.queryByText('Alpha')).toBeNull();
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'one'}});
  expect(screen.getByText('Alpha')).toBeTruthy();expect(screen.queryByText('Gamma')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Manage folders for Alpha'}));
  fireEvent.click(screen.getByText('Add to another folder or remove memberships'));
  fireEvent.click(screen.getByLabelText('Second'));
  fireEvent.click(screen.getByRole('button',{name:'Save'}));
  await waitFor(()=>expect(state.calls).toContainEqual({path:'/folders/characters/items/a',method:'PUT',body:{folder_ids:['one','two']}}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  result.unmount();render(state.renderBrowser());await screen.findByRole('option',{name:'Second'});
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'two'}});expect(screen.getByText('Alpha')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Manage folders for Alpha'}));
  fireEvent.change(screen.getByLabelText('Move to folder'),{target:{value:'one'}});fireEvent.click(screen.getByRole('button',{name:'Save'}));
  await waitFor(()=>expect(state.calls).toContainEqual({path:'/folders/characters/items/a',method:'PUT',body:{folder_ids:['one']}}));
  await waitFor(()=>expect(screen.queryByText('Alpha')).toBeNull());
  result.unmount();cleanup();render(state.renderBrowser('hero'));await screen.findByRole('option',{name:'Gallery folder'});expect(screen.queryByRole('option',{name:'First'})).toBeNull();
 });
 it('restores focus when a dialog is dismissed with Escape',async()=>{
  const state=setup();render(state.renderBrowser());await screen.findByRole('option',{name:'First'});
  const trigger=screen.getByRole('button',{name:'New folder'});trigger.focus();fireEvent.click(trigger);
  expect(document.activeElement).toBe(screen.getByLabelText('Folder name'));
  fireEvent.keyDown(document,{key:'Escape'});expect(screen.queryByRole('dialog')).toBeNull();expect(document.activeElement).toBe(trigger);
 });
 it('creates and renames folders, reports name conflicts, and keeps contents by default',async()=>{
  const state=setup();render(state.renderBrowser());await screen.findByRole('option',{name:'First'});
  fireEvent.click(screen.getByRole('button',{name:'New folder'}));fireEvent.change(screen.getByLabelText('Folder name'),{target:{value:' FIRST '}});fireEvent.click(screen.getByRole('button',{name:'Save'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Name already exists');
  fireEvent.change(screen.getByLabelText('Folder name'),{target:{value:' New '}});fireEvent.click(screen.getByRole('button',{name:'Save'}));await screen.findByRole('option',{name:'New'});
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'new'}});fireEvent.click(screen.getByRole('button',{name:'Rename folder'}));fireEvent.change(screen.getByLabelText('Folder name'),{target:{value:'Renamed'}});fireEvent.click(screen.getByRole('button',{name:'Save'}));await screen.findByRole('option',{name:'Renamed'});
  fireEvent.click(screen.getByRole('button',{name:'Delete folder'}));const dialog=await screen.findByRole('dialog');fireEvent.click(within(dialog).getByRole('button',{name:'Delete folder'}));
  await waitFor(()=>expect(state.calls).toContainEqual({path:'/folders/characters/new',method:'DELETE',body:undefined}));
 });
 it('requires an explicit choice for each shared item, retains unavailable members, and keeps review open on a blocker',async()=>{
  const state=setup();state.block();render(state.renderBrowser());await screen.findByRole('option',{name:'First'});
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'one'}});fireEvent.click(screen.getByRole('button',{name:'Delete folder'}));
  const dialog=await screen.findByRole('dialog');fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
  const beta=within(dialog).getByRole('group',{name:/Beta/}),missing=within(dialog).getByRole('group',{name:/Unavailable item: missing/});
  expect(within(dialog).getByLabelText('Alpha')).toBeChecked();expect(within(beta).getByLabelText('Retain in other folders')).not.toBeChecked();expect(within(beta).getByLabelText('Delete this item')).not.toBeChecked();expect(within(missing).getByLabelText('Retain in other folders')).not.toBeChecked();expect(within(missing).getByLabelText('Delete this item')).toBeDisabled();
  expect(within(dialog).getByRole('button',{name:'Delete folder'})).toBeDisabled();
  fireEvent.submit(within(dialog).getByRole('button',{name:'Delete folder'}).closest('form')!);expect(state.calls.filter(call=>call.method==='POST')).toHaveLength(0);
  fireEvent.click(within(beta).getByLabelText('Delete this item'));expect(within(dialog).getByRole('button',{name:'Delete folder'})).toBeDisabled();
  fireEvent.click(within(missing).getByLabelText('Retain in other folders'));fireEvent.click(within(dialog).getByRole('button',{name:'Delete folder'}));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Image is referenced');
  const expected={expected_members:['a','b','missing'],expected_shared:['b','missing'],delete_item_ids:['a','b'],retain_item_ids:['missing']};
  expect(state.calls).toContainEqual({path:'/folders/characters/one/delete',method:'POST',body:expected});expect(state.stores.characters).toHaveLength(2);expect(state.changed).not.toHaveBeenCalled();
  fireEvent.click(within(beta).getByLabelText('Retain in other folders'));state.unblock();fireEvent.click(within(dialog).getByRole('button',{name:'Delete folder'}));
  await waitFor(()=>expect(state.calls.at(-2)?.body).toEqual({...expected,delete_item_ids:['a'],retain_item_ids:['b','missing']}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());expect(state.changed).toHaveBeenCalled();
 });
 it('requires a new retain choice if a selected shared item becomes unavailable',async()=>{
  const state=setup(),result=render(state.renderBrowser());await screen.findByRole('option',{name:'First'});
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'one'}});fireEvent.click(screen.getByRole('button',{name:'Delete folder'}));
  const dialog=await screen.findByRole('dialog');fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
  fireEvent.click(within(within(dialog).getByRole('group',{name:/Beta/})).getByLabelText('Delete this item'));
  fireEvent.click(within(within(dialog).getByRole('group',{name:/Unavailable item: missing/})).getByLabelText('Retain in other folders'));
  expect(within(dialog).getByRole('button',{name:'Delete folder'})).toBeEnabled();
  result.rerender(state.renderBrowser('characters',[{id:'a',name:'Alpha'},{id:'c',name:'Gamma'}]));
  const unavailable=within(dialog).getByRole('group',{name:/Unavailable item: b/});
  expect(within(unavailable).getByLabelText('Delete this item')).toBeDisabled();expect(within(unavailable).getByLabelText('Retain in other folders')).not.toBeChecked();expect(within(dialog).getByRole('button',{name:'Delete folder'})).toBeDisabled();
  fireEvent.click(within(unavailable).getByLabelText('Retain in other folders'));fireEvent.click(within(dialog).getByRole('button',{name:'Delete folder'}));
  await waitFor(()=>expect(state.calls).toContainEqual({path:'/folders/characters/one/delete',method:'POST',body:{expected_members:['a','b','missing'],expected_shared:['b','missing'],delete_item_ids:['a'],retain_item_ids:['b','missing']}}));
 });
 it('reloads a stale review and requires choices for the refreshed membership',async()=>{
  const state=setup();render(state.renderBrowser());await screen.findByRole('option',{name:'First'});
  fireEvent.change(screen.getByLabelText('Folder view'),{target:{value:'one'}});fireEvent.click(screen.getByRole('button',{name:'Delete folder'}));
  const dialog=await screen.findByRole('dialog');fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
  fireEvent.click(within(within(dialog).getByRole('group',{name:/Beta/})).getByLabelText('Delete this item'));
  fireEvent.click(within(within(dialog).getByRole('group',{name:/Unavailable item: missing/})).getByLabelText('Retain in other folders'));
  state.stores.characters[0].item_ids.push('c');state.stores.characters[1].item_ids.push('c');
  fireEvent.click(within(dialog).getByRole('button',{name:'Delete folder'}));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('folder contents changed');expect(state.stores.characters).toHaveLength(2);
  fireEvent.click(within(dialog).getByRole('button',{name:'Reload review'}));
  await waitFor(()=>expect(within(dialog).queryByRole('alert')).toBeNull());
  expect(within(dialog).getByLabelText('Delete selected contents as well')).not.toBeChecked();
  fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
  const beta=within(dialog).getByRole('group',{name:/Beta/}),gamma=within(dialog).getByRole('group',{name:/Gamma/}),missing=within(dialog).getByRole('group',{name:/Unavailable item: missing/});
  expect(within(beta).getByLabelText('Delete this item')).not.toBeChecked();expect(within(dialog).getByRole('button',{name:'Delete folder'})).toBeDisabled();
  fireEvent.click(within(beta).getByLabelText('Retain in other folders'));fireEvent.click(within(missing).getByLabelText('Retain in other folders'));fireEvent.click(within(gamma).getByLabelText('Delete this item'));
  fireEvent.click(within(dialog).getByRole('button',{name:'Delete folder'}));
  await waitFor(()=>expect(state.calls).toContainEqual({path:'/folders/characters/one/delete',method:'POST',body:{expected_members:['a','b','missing','c'],expected_shared:['b','missing','c'],delete_item_ids:['a','c'],retain_item_ids:['b','missing']}}));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
 });
});
