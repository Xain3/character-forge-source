// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {App} from '../../main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('connects the character library and gallery to their own folder scopes', async () => {
  const calls: string[] = [];
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      let data: any = {};
      if (url === '/api/settings')
        data = {instructions: '', comfyui_url: '', openai_model: null, startup_page: 'home'};
      else if (
        url === '/api/workflows' ||
        url === '/api/providers' ||
        url === '/api/primitive-presets?include_archived=true'
      )
        data = [];
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/projects/p/open') data = {id: 'p', name: 'Hero'};
      else if (url === '/api/projects/p')
        data = {
          id: 'p',
          name: 'Hero',
          instructions: '',
          cards: [],
          runs: [],
          assets: [{id: 'i', name: 'Imported', role: 'source', path: 'x'}],
        };
      else if (url === '/api/folders/characters')
        data = [{id: 'characters-folder', name: 'Heroes', item_ids: ['p']}];
      else if (url === '/api/folders/p')
        data = [{id: 'gallery-folder', name: 'Artwork', item_ids: ['i']}];
      else if (url === '/api/image-tags') data = [];
      else if (url === '/api/image-tags/assets?include_trashed=false')
        data = [{id: 'i', name: 'Imported', project_id: 'p', role: 'source'}];
      return {ok: true, json: async () => data};
    }),
  );
  render(<App />);
  await screen.findByRole('button', {name: 'Open Hero'});
  fireEvent.click(screen.getAllByRole('button', {name: 'View all'}).at(-1)!);
  await screen.findByRole('option', {name: 'Heroes'});
  fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'characters-folder'}});
  fireEvent.click(screen.getByRole('button', {name: 'H Hero'}));
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: /Asset gallery/i}));
  await screen.findByRole('option', {name: 'Artwork'});
  fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'gallery-folder'}});
  expect(await screen.findByRole('heading', {name: 'Imported'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'unfiled'}});
  expect(screen.queryByRole('heading', {name: 'Imported'})).toBeNull();
  await waitFor(() => expect(calls).toContain('/api/folders/characters'));
  expect(calls).toContain('/api/folders/p');
});
