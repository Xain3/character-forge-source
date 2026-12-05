// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import './i18n';
import {ImageTags} from './ImageTags';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('filters nested Boolean rules and confirms batch updates', async () => {
  const tags = [
    {id: 'p', name: 'portrait', count: 1},
    {id: 'f', name: 'favorite', count: 1},
  ];
  const assets = [
    {id: 'one', name: 'One', project_id: 'x', role: 'output', image_tag_ids: ['p', 'f']},
    {id: 'two', name: 'Two', project_id: 'x', role: 'output', image_tag_ids: ['p']},
  ];
  const request = vi.fn(async (path: string, method?: string) =>
    path === '/image-tags'
      ? tags
      : path.startsWith('/image-tags/assets')
        ? assets
        : method === 'POST'
          ? {}
          : null,
  );
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<ImageTags request={request} projectId="x" />);
  await screen.findByText('One');
  fireEvent.click(screen.getByLabelText('Advanced Boolean search'));
  const group = screen.getAllByRole('group', {name: 'Search rule'})[0];
  fireEvent.change(within(group).getAllByLabelText('Tag')[0], {target: {value: 'p'}});
  fireEvent.click(within(group).getByRole('button', {name: 'Add rule'}));
  const groups = screen.getAllByRole('group', {name: 'Search rule'});
  fireEvent.change(within(groups[2]).getByLabelText('Operation'), {target: {value: 'not'}});
  const nested = screen.getAllByRole('group', {name: 'Search rule'}).at(-1)!;
  fireEvent.change(within(nested).getByLabelText('Tag'), {target: {value: 'f'}});
  expect(screen.queryByText('One')).toBeNull();
  fireEvent.click(screen.getByLabelText('Two'));
  const batch = screen.getByRole('group', {name: 'Tag selected images'});
  fireEvent.change(within(batch).getByLabelText('Tag'), {target: {value: 'f'}});
  fireEvent.click(within(batch).getByRole('button', {name: 'Add'}));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/image-tags/batch', 'POST', {
      asset_ids: ['two'],
      tag_id: 'f',
      action: 'add',
    }),
  );
  expect(window.confirm).toHaveBeenCalled();
});
it('opens and closes the global search without a second modal covering it', async () => {
  const {App} = await import('./main');
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      let data: unknown = [];
      if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/projects/p')
        data = {id: 'p', name: 'Hero', instructions: '', cards: [], assets: [], runs: []};
      return {ok: true, json: async () => data};
    }),
  );
  render(<App />);
  fireEvent.click(await screen.findByRole('button', {name: 'Search all images'}));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', {name: 'Close image search'}));
  expect(screen.queryByRole('dialog')).toBeNull();
  vi.unstubAllGlobals();
});
it('filters and selects the existing gallery cards without rendering a second grid', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'p', name: 'portrait', count: 1}]
      : [
          {id: 'one', name: 'Portrait', project_id: 'x', role: 'output', image_tag_ids: ['p']},
          {id: 'two', name: 'Landscape', project_id: 'x', role: 'source', image_tag_ids: []},
        ],
  );
  render(
    <ImageTags request={request} projectId="x">
      {(ids, select) => (
        <div>
          {['one', 'two']
            .filter((id) => ids.has(id))
            .map((id) => (
              <article key={id}>
                {select(id, id)}
                <span>Gallery {id}</span>
              </article>
            ))}
        </div>
      )}
    </ImageTags>,
  );
  await screen.findByText('Gallery one');
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.change(screen.getByLabelText('Search images by name'), {target: {value: 'portrait'}});
  expect(screen.queryByText('Gallery two')).toBeNull();
  fireEvent.click(screen.getByLabelText('Select one'));
  expect(screen.getByLabelText('1 image selected')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Clear selection'}));
  expect(screen.queryByLabelText('1 image selected')).toBeNull();
});
it('combines workspace name search and tag filters without a duplicate search field', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'p', name: 'portrait', count: 2}]
      : [
          {id: 'one', name: 'Portrait one', project_id: 'x', role: 'output', image_tag_ids: ['p']},
          {id: 'two', name: 'Portrait two', project_id: 'x', role: 'output', image_tag_ids: []},
          {id: 'three', name: 'Landscape', project_id: 'x', role: 'output', image_tag_ids: ['p']},
        ],
  );
  const gallery = (ids: Set<string>) => (
    <div>
      {Array.from(ids).map((id) => (
        <span key={id}>{id}</span>
      ))}
    </div>
  );
  const {rerender} = render(
    <ImageTags request={request} projectId="x" searchQuery="portrait">
      {gallery}
    </ImageTags>,
  );
  await screen.findByText('one');
  expect(screen.getByText('two')).toBeTruthy();
  expect(screen.queryByText('three')).toBeNull();
  expect(screen.queryByLabelText('Search images by name')).toBeNull();
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByLabelText('portrait'));
  expect(screen.getByText('one')).toBeTruthy();
  expect(screen.queryByText('two')).toBeNull();
  rerender(
    <ImageTags request={request} projectId="x" searchQuery="landscape">
      {gallery}
    </ImageTags>,
  );
  expect(screen.queryByText('one')).toBeNull();
  expect(screen.getByText('three')).toBeTruthy();
});
it('keeps project gallery assets visible if the tag catalog cannot be loaded', async () => {
  const request = vi.fn(async () => {
    throw new Error('unavailable');
  });
  render(
    <ImageTags
      request={request}
      projectId="x"
      projectAssets={[{id: 'one', name: 'Portrait', role: 'source'}]}
      searchQuery="portrait"
    >
      {(ids) => ids.has('one') && <span>Gallery portrait</span>}
    </ImageTags>,
  );
  expect(screen.getByText('Gallery portrait')).toBeTruthy();
  await screen.findByRole('alert');
  expect(screen.getByText('Gallery portrait')).toBeTruthy();
});
