// @vitest-environment jsdom
import React from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {PrimitivePresets, type PrimitivePreset} from './PrimitivePresets';

afterEach(()=>{cleanup();vi.restoreAllMocks();});

function fixture(){
 const builtin:PrimitivePreset={id:'builtin:Pose',builtin:true,archived:false,revision:1,preset:{title:'Pose',prompt:'Pose prompt'},revisions:[{revision:1,preset:{title:'Pose',prompt:'Pose prompt'}}]};
 const custom:PrimitivePreset={id:'one',builtin:false,archived:false,revision:2,preset:{title:'Character',prompt:'New prompt',provider:'comfyui',workflow_id:'missing-workflow',parameters:{steps:20}},revisions:[{revision:1,preset:{title:'Character',prompt:'Old prompt'}},{revision:2,preset:{title:'Character',prompt:'New prompt',provider:'comfyui',workflow_id:'missing-workflow',parameters:{steps:20}}}]};
 let items=[builtin,custom];
 const api=vi.fn(async(path:string,method='GET',body?:unknown)=>{
  if(method==='GET')return structuredClone(items);
  if(path==='/primitive-presets'&&method==='POST'){const preset=body as PrimitivePreset['preset'];items=[...items,{id:'two',builtin:false,archived:false,revision:1,preset,revisions:[{revision:1,preset}]}];return {};}
  if(path==='/primitive-presets/one'&&method==='PUT'){const {base_revision,...preset}=body as PrimitivePreset['preset']&{base_revision:number};if(base_revision!==2)throw new Error('conflict');items=items.map(item=>item.id==='one'?{...item,preset,revision:3,revisions:[...item.revisions,{revision:3,preset}]}:item);return {};}
  if(path.endsWith('/archive')||path.endsWith('/restore')){items=items.map(item=>item.id==='one'?{...item,archived:path.endsWith('/archive')}:item);return {};}
  throw new Error('Unexpected request');
 });
 return {api,onChanged:vi.fn(async()=>{}),onDirtyChange:vi.fn(),onBack:vi.fn()};
}

describe('primitive preset management',()=>{
 it('inspects built-ins, duplicates an older revision and creates an editable custom preset',async()=>{
  const props=fixture();render(<PrimitivePresets {...props}/>);
  const builtIn=(await screen.findByText('Pose prompt')).closest('article')!;
  expect(within(builtIn).getByText('Built-in · read-only')).toBeInTheDocument();
  expect(within(builtIn).queryByRole('button',{name:'Archive'})).not.toBeInTheDocument();
  const custom=screen.getByText('New prompt').closest('article')!;
  fireEvent.change(within(custom).getByLabelText('Inspect revision'),{target:{value:'1'}});
  expect(within(custom).getByText('Old prompt')).toBeInTheDocument();
  fireEvent.click(within(custom).getByRole('button',{name:'Duplicate'}));
  expect(screen.getByLabelText('Preset prompt')).toHaveValue('Old prompt');
  fireEvent.change(screen.getByLabelText('Preset title'),{target:{value:'Copy'}});
  fireEvent.click(screen.getByRole('button',{name:'Create preset'}));
  await waitFor(()=>expect(props.api).toHaveBeenCalledWith('/primitive-presets','POST',{title:'Copy',prompt:'Old prompt'}));
  expect(await screen.findByRole('heading',{name:'Copy'})).toBeInTheDocument();
 });

 it('validates parameters and preserves draft on conflict, retaining unavailable dependencies',async()=>{
  const props=fixture();render(<PrimitivePresets {...props}/>);
  const custom=(await screen.findByText('New prompt')).closest('article')!;
  fireEvent.click(within(custom).getByRole('button',{name:'Edit latest'}));
  fireEvent.change(screen.getByLabelText('Parameters (JSON object, optional)'),{target:{value:'[]'}});
  fireEvent.click(screen.getByRole('button',{name:'Save new revision'}));
  expect(screen.getByRole('alert')).toHaveTextContent('Parameters must be a JSON object');
  fireEvent.change(screen.getByLabelText('Parameters (JSON object, optional)'),{target:{value:'{"steps":30}'}});
  props.api.mockRejectedValueOnce(new Error('Preset changed. Reload before saving; your draft has been kept.'));
  fireEvent.click(screen.getByRole('button',{name:'Save new revision'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Preset changed');
  expect(screen.getByLabelText('Imported workflow (optional)')).toHaveValue('missing-workflow');
  expect(screen.getByRole('option',{name:'Unavailable workflow: missing-workflow'})).toBeInTheDocument();
  expect(screen.getByLabelText('Parameters (JSON object, optional)')).toHaveValue('{"steps":30}');
  fireEvent.click(screen.getByRole('button',{name:'Save new revision'}));
  await waitFor(()=>expect(props.api).toHaveBeenCalledWith('/primitive-presets/one','PUT',expect.objectContaining({base_revision:2,workflow_id:'missing-workflow',parameters:{steps:30}})));
  expect(await screen.findByText('Revision 3')).toBeInTheDocument();
 });

 it('confirms archive, filters archived presets and restores them',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);const props=fixture();render(<PrimitivePresets {...props}/>);
  const custom=(await screen.findByText('New prompt')).closest('article')!;
  fireEvent.click(within(custom).getByRole('button',{name:'Archive'}));
  await waitFor(()=>expect(screen.queryByText('New prompt')).not.toBeInTheDocument());
  expect(confirm).toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Show archived presets'));
  const archived=screen.getByText('New prompt').closest('article')!;
  expect(within(archived).getByText('Archived')).toBeInTheDocument();
  fireEvent.click(within(archived).getByRole('button',{name:'Restore'}));
  await waitFor(()=>expect(within(archived).queryByText('Archived')).not.toBeInTheDocument());
 });

 it('asks before discarding an edited preset draft',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);const props=fixture();render(<PrimitivePresets {...props}/>);
  const custom=(await screen.findByText('New prompt')).closest('article')!;
  fireEvent.click(within(custom).getByRole('button',{name:'Edit latest'}));
  fireEvent.change(screen.getByLabelText('Preset prompt'),{target:{value:'Unfinished work'}});
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByLabelText('Preset prompt')).toHaveValue('Unfinished work');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
  expect(screen.queryByLabelText('Preset prompt')).not.toBeInTheDocument();
 });
});
