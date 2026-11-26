// @vitest-environment jsdom
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {SavedCardEditor, SavedIndicators} from './SavedCardEditor';
import {cardContent, type SavedCopy, type SavedDetail} from './savedCards';
import i18n from './i18n';

const original:SavedCopy={id:'copy',title:'Portrait',prompt:'Original portrait',provider:'openai',parameters:{n:1},workflow_id:null,parent_id:'parent',tags:[],model_override:null,export_options:null,saved_source:{saved_card_id:'saved',revision:1},edit_version:'original-version'};
const latest={...original,parent_id:null,prompt:'Latest portrait'};
const source:SavedDetail={id:'saved',card:latest,revision:2,archived:false,revisions:[{revision:1,card:{...original,parent_id:null}},{revision:2,card:latest}]};
const setup=(overrides:Partial<React.ComponentProps<typeof SavedCardEditor>>={})=>{
 const props={card:original,api:vi.fn(async()=>source),onApply:vi.fn(async()=>{}),onSaved:vi.fn(async()=>{}),onClose:vi.fn(),...overrides};
 render(<SavedCardEditor {...props}/>);return props;
};
beforeEach(async()=>{await i18n.changeLanguage('en');vi.spyOn(window,'confirm').mockReturnValue(true);});
afterEach(()=>{cleanup();vi.restoreAllMocks();});

describe('saved card editing',()=>{
 it('loads the latest revision into a draft and applies only on Save, keeping the parent',async()=>{
  const props=setup();await screen.findByText('Using revision 1 · Latest revision 2');
  fireEvent.change(screen.getByLabelText('Saved revision'),{target:{value:'2'}});
  fireEvent.click(screen.getByRole('button',{name:'Load revision into draft'}));
  expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toBe('Latest portrait');
  expect(props.onApply).not.toHaveBeenCalled();expect(props.api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Apply to card'}));
  await waitFor(()=>expect(props.onApply).toHaveBeenCalledWith(expect.objectContaining({parent_id:'parent',prompt:'Latest portrait',saved_source:{saved_card_id:'saved',revision:2}})));
  expect(props.onClose).toHaveBeenCalled();
 });
 it('warns on promoting an older copy and sends both source and card concurrency tokens',async()=>{
  const api=vi.fn(async(_path:string,method?:string)=>method==='PUT'?{...source,revision:3}:source);
  const props=setup({api,boardCardId:'copy'});await screen.findByText('Using revision 1 · Latest revision 2');
  fireEvent.change(screen.getByLabelText('Save connection'),{target:{value:'omit'}});
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  fireEvent.click(screen.getByRole('button',{name:'Save as new revision'}));
  expect(api).toHaveBeenCalledTimes(1);expect(props.onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Save as new revision'}));
  await waitFor(()=>expect(api).toHaveBeenCalledWith('/saved-cards/saved','PUT',{card:cardContent(original),card_id:'copy',base_card_version:'original-version',include_connection:false,base_revision:2,source_revision:1,allow_stale:true}));
  expect(props.onSaved).toHaveBeenCalledWith(expect.objectContaining({saved_source:{saved_card_id:'saved',revision:3}}));
 });
 it('keeps edits after a conflict and refreshes history without replacing the draft',async()=>{
  let reads=0;
  const api=vi.fn(async(_path:string,method?:string)=>{if(method==='PUT')throw new Error('Saved card has changed.');return ++reads===1?source:{...source,revision:3,revisions:[...source.revisions,{revision:3,card:latest}]};});
  const props=setup({api,card:{...original,parent_id:null}});await screen.findByText('Using revision 1 · Latest revision 2');
  fireEvent.change(screen.getByLabelText('Prompt'),{target:{value:'Keep my unsaved prompt'}});
  fireEvent.click(screen.getByRole('button',{name:'Save as new revision'}));
  await screen.findByRole('alert');expect(props.onClose).not.toHaveBeenCalled();
  expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toBe('Keep my unsaved prompt');
  fireEvent.click(screen.getByRole('button',{name:'Refresh saved history'}));await screen.findByText('Using revision 1 · Latest revision 3');
  expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toBe('Keep my unsaved prompt');
 });
 it('disables revision saves for archived sources but permits history and separate saves',async()=>{
  const props=setup({api:vi.fn(async()=>({...source,archived:true})),card:{...original,parent_id:null}});
  await screen.findByText(/This source is archived/);
  expect((screen.getByRole('button',{name:'Save as new revision'}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button',{name:'Load revision into draft'}) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Save as new card'}));
  await waitFor(()=>expect(props.api).toHaveBeenCalledWith('/saved-cards/drafts','POST',expect.objectContaining({card:expect.objectContaining({parent_id:null})})));
 });
 it('disables unchanged latest revision saves, including connection-only differences',async()=>{
  setup({card:{...latest,parent_id:'different-parent',saved_source:{saved_card_id:'saved',revision:2}}});
  await screen.findByText('Using revision 2 · Latest revision 2');
  expect((screen.getByRole('button',{name:'Save as new revision'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Prompt'),{target:{value:'Override'}});
  fireEvent.change(screen.getByLabelText('Save connection'),{target:{value:'omit'}});
  expect((screen.getByRole('button',{name:'Save as new revision'}) as HTMLButtonElement).disabled).toBe(false);
 });
 it('restores library history by creating a revision, with no implicit copy updates',async()=>{
  const props=setup({card:{...original,parent_id:null},libraryMode:true,onApply:undefined});
  await screen.findByText('Using revision 1 · Latest revision 2');
  fireEvent.click(screen.getByRole('button',{name:'Restore as latest revision'}));
  await waitFor(()=>expect(props.api).toHaveBeenCalledWith('/saved-cards/saved/revisions/1/restore','POST',{base_revision:2}));
  expect(props.onSaved).toHaveBeenCalled();
 });
 it('explains immediate writes from template drafts and guards unsaved closing',async()=>{
  const props=setup({card:{...original,parent_id:null},templateDraft:true});await screen.findByText(/even if you later discard this layout draft/);
  fireEvent.change(screen.getByLabelText('Prompt'),{target:{value:'Unsaved'}});
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  fireEvent.click(screen.getByRole('button',{name:'Close dialog'}));expect(props.onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Close dialog'}));expect(props.onClose).toHaveBeenCalled();
 });
 it('exposes distinct accessible override and stale indicators',()=>{
  render(<SavedIndicators status={{overridden:true,outdated:true,archived:false}}/>);
  expect(screen.getByRole('img',{name:'Card overrides its saved revision'})).toBeTruthy();
  expect(screen.getByRole('img',{name:'Card uses an older saved revision'})).toBeTruthy();
 });
});
