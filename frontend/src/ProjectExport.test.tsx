// @vitest-environment jsdom
import React from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {ProjectExport} from './ProjectExport';
import {defaultExportOptions,downloadProjectExport} from './imageExport';

vi.mock('./imageExport',async importOriginal=>{
 const original=await importOriginal<typeof import('./imageExport')>();
 return {...original,downloadProjectExport:vi.fn().mockResolvedValue(undefined)};
});

afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('project asset export',()=>{
 it.each(['original','webp','jpeg'] as const)('inherits %s Studio defaults while preserving card overrides and one-time edits',async format=>{
  const defaults={...defaultExportOptions,format,max_height:768,quality:75,lossless:true,background:'#abcdef'};
  const override={...defaultExportOptions,format:'png' as const,max_width:512};
  const cards=[{id:'pose',title:'Pose'},{id:'portrait',title:'Portrait',export_options:null},{id:'token',title:'Token',export_options:override}];
  render(<ProjectExport projectId="p" cards={cards} assets={[]} runs={[]} defaultOptions={defaults}/>);
  function open(){
   fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
   fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));
  }
  open();
  expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(format);
  expect((screen.getByLabelText('Portrait export format') as HTMLSelectElement).value).toBe(format);
  expect((screen.getByLabelText('Token export format') as HTMLSelectElement).value).toBe('png');
  expect((screen.getByLabelText('Maximum height for Pose (px)') as HTMLInputElement).value).toBe('768');
  fireEvent.change(screen.getByLabelText('Pose export format'),{target:{value:'jpeg'}});
  fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
  open();
  expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(format);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Export assets'}));
  await waitFor(()=>expect(downloadProjectExport).toHaveBeenCalledOnce());
  expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({pose:defaults,portrait:defaults,token:override});
  expect(cards[0]).toEqual({id:'pose',title:'Pose'});
  expect(defaults.format).toBe(format);
 });
 it('uses Original format when no Studio defaults or card override are supplied',()=>{
  render(<ProjectExport projectId="p" cards={[{id:'pose',title:'Pose'}]} assets={[]} runs={[]}/>);
  fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));
  expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe('original');
 });
 it('excludes unchecked cards for one export and restores their settings when rechecked',async()=>{
  const cards=[{id:'pose',title:'Pose'},{id:'portrait',title:'Portrait'}];
  render(<ProjectExport projectId="p" cards={cards} assets={[]} runs={[]}/>);
  fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));
  const pose=screen.getByRole('checkbox',{name:'Include Pose in export'}) as HTMLInputElement;
  expect(pose.checked).toBe(true);
  fireEvent.change(screen.getByLabelText('Maximum width for Pose (px)'),{target:{value:'300'}});
  fireEvent.click(pose);
  expect((screen.getByLabelText('Maximum width for Pose (px)') as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(pose);
  expect((screen.getByLabelText('Maximum width for Pose (px)') as HTMLInputElement).value).toBe('300');
  fireEvent.change(screen.getByLabelText('Maximum width for Pose (px)'),{target:{value:'0'}});
  fireEvent.click(pose);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Export assets'}));
  await waitFor(()=>expect(downloadProjectExport).toHaveBeenCalledOnce());
  expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({portrait:defaultExportOptions});
  expect(vi.mocked(downloadProjectExport).mock.calls[0][3]).toEqual(['pose']);
  fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));
  expect((screen.getByRole('checkbox',{name:'Include Pose in export'}) as HTMLInputElement).checked).toBe(true);
 });
 it('keeps the original archive as the default and batches one-time settings per card',async()=>{
  const cards=[
   {id:'pose',title:'Pose',export_options:{format:'png' as const,max_width:null,max_height:null,quality:90,lossless:false,background:'#ffffff'}},
   {id:'portrait',title:'Portrait',export_options:{format:'jpeg' as const,max_width:512,max_height:null,quality:80,lossless:false,background:'#112233'}},
  ];
  const assets=[
   {id:'pose-output',role:'output',run_id:'pose-run'},
   {id:'pose-finished',role:'finished',source_id:'pose-output'},
  ];
  const runs=[{id:'pose-run',card_id:'pose'}];
  render(<ProjectExport projectId="p" cards={cards} assets={assets} runs={runs}/>);

  const original=screen.getByRole('link',{name:'Export assets'});
  expect(original.getAttribute('href')).toBe('/api/projects/p/export');
  fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));

  const dialog=screen.getByRole('dialog',{name:'Export assets as…'});
  expect(within(dialog).getByText('2 images')).toBeTruthy();
  expect((within(dialog).getByLabelText('Pose export format') as HTMLSelectElement).value).toBe('png');
  expect((within(dialog).getByLabelText('Portrait export format') as HTMLSelectElement).value).toBe('jpeg');
  expect((within(dialog).getByLabelText('Maximum width for Portrait (px)') as HTMLInputElement).value).toBe('512');

  const poseRow=within(dialog).getByRole('row',{name:/Pose/});
  fireEvent.change(within(poseRow).getByLabelText('Pose export format'),{target:{value:'webp'}});
  fireEvent.change(within(poseRow).getByLabelText('Maximum width for Pose (px)'),{target:{value:'300'}});
  fireEvent.click(within(poseRow).getByText('More'));
  fireEvent.click(within(poseRow).getByLabelText('Lossless WebP (WebP only; ignores quality)'));
  fireEvent.click(within(dialog).getByRole('button',{name:'Export assets'}));

  await waitFor(()=>expect(downloadProjectExport).toHaveBeenCalledOnce());
  expect(vi.mocked(downloadProjectExport).mock.calls[0][0]).toBe('p');
  expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({
   pose:{format:'webp',max_width:300,max_height:null,quality:90,lossless:true,background:'#ffffff'},
   portrait:{format:'jpeg',max_width:512,max_height:null,quality:80,lossless:false,background:'#112233'},
  });
  expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('selects individual images and switches between latest and shown versions',async()=>{
  const cards=[{id:'pose',title:'Pose',main_image_id:'old-1'},{id:'empty',title:'Empty'}];
  const runs=[
   {id:'r1',card_id:'pose',outputs:['old-1','old-2']},
   {id:'r2',card_id:'pose',outputs:['new-1'],series_id:'r2'},
  ];
  const assets=[
   {id:'old-1',name:'Old one',role:'output',run_id:'r1'},
   {id:'old-2',name:'Old two',role:'output',run_id:'r1'},
   {id:'old-f',name:'Old token',role:'finished',source_id:'old-1'},
   {id:'new-1',name:'New one',role:'output',run_id:'r2'},
  ];
  render(<ProjectExport projectId="p" cards={cards} assets={assets} runs={runs}/>);
  fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));
  fireEvent.click(screen.getByText('Versions (4 / 4)'));
  const old=screen.getByRole('checkbox',{name:/v1 · Old one.*Shown on card/}) as HTMLInputElement;
  const newest=screen.getByRole('checkbox',{name:/S2 · v1 · New one.*Latest/}) as HTMLInputElement;
  expect(within(old.closest('label')!).getByText('Shown on card').tagName).toBe('STRONG');
  expect(within(newest.closest('label')!).getByText('Latest').tagName).toBe('STRONG');
  fireEvent.click(screen.getByRole('button',{name:'Only latest versions'}));
  expect(old.checked).toBe(false);expect(newest.checked).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Only currently shown'}));
  expect(old.checked).toBe(true);expect(newest.checked).toBe(false);
  fireEvent.click(newest);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Export assets'}));
  await waitFor(()=>expect(downloadProjectExport).toHaveBeenCalledOnce());
  expect(vi.mocked(downloadProjectExport).mock.calls[0][4]).toEqual(['old-1','new-1']);
 });
 it('treats a finished image as the latest version even when its generated source was deleted',()=>{
  const cards=[{id:'pose',title:'Pose'}];
  const runs=[{id:'r1',card_id:'pose',outputs:['old']},{id:'r2',card_id:'pose',outputs:[]}];
  const assets=[{id:'old',role:'output',run_id:'r1'},{id:'deleted',role:'deleted',run_id:'r2'},{id:'token',name:'Token',role:'finished',source_id:'deleted'}];
  render(<ProjectExport projectId="p" cards={cards} assets={assets} runs={runs}/>);
  fireEvent.click(screen.getByRole('button',{name:'More export actions'}));
  fireEvent.click(screen.getByRole('menuitem',{name:'Export assets as…'}));
  fireEvent.click(screen.getByText('Versions (2 / 2)'));
  fireEvent.click(screen.getByRole('button',{name:'Only latest versions'}));
  expect((screen.getByRole('checkbox',{name:/Token.*Latest/}) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole('checkbox',{name:/old/}) as HTMLInputElement).checked).toBe(false);
 });
});
