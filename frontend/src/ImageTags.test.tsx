// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import './i18n';
import {ImageTags} from './ImageTags';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('ignores an older load after the trash scope changes', async () => {
  let release!: (value: unknown) => void;
  const delayed = new Promise((resolve) => {
    release = resolve;
  });
  const request = vi.fn(async (path: string) => {
    if (path === '/image-tags') return [];
    if (path.endsWith('true')) return delayed;
    return [{id: 'one', name: 'Current', project_id: 'p', role: 'output', image_tag_ids: []}];
  });
  render(<ImageTags request={request} />);
  await screen.findByText('Current');
  const toggle = screen.getByLabelText('Include trashed characters');
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(request.mock.calls.filter(([path]) => path.endsWith('false'))).toHaveLength(2),
  );
  await act(async () => {
    release([{id: 'old', name: 'Trashed', project_id: 'q', role: 'output', image_tag_ids: []}]);
  });
  expect(screen.queryByText('Trashed')).toBeNull();
  expect(screen.getByText('Current')).toBeTruthy();
});

it('remaps merged filters, batch tag and nested rules, then clears deleted tags', async () => {
  let tags = [
    {id: 'a', name: 'alpha', count: 1},
    {id: 'b', name: 'beta', count: 0},
  ];
  let ids = ['a'];
  const request = vi.fn(async (path: string, method?: string) => {
    if (method === 'PATCH') {
      tags = [tags[1]];
      ids = ['b'];
      return {};
    }
    if (method === 'DELETE') {
      tags = [];
      ids = [];
      return {};
    }
    if (path === '/image-tags') return tags;
    return [{id: 'one', name: 'One', project_id: 'p', role: 'output', image_tag_ids: ids}];
  });
  vi.spyOn(window, 'prompt').mockReturnValue('beta');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<ImageTags request={request} projectId="p" />);
  await screen.findByText('One');
  fireEvent.click(screen.getByLabelText('alpha'));
  fireEvent.click(screen.getByLabelText('Advanced Boolean search'));
  fireEvent.change(
    within(screen.getAllByRole('group', {name: 'Search rule'})[0]).getByLabelText('Tag'),
    {
      target: {value: 'a'},
    },
  );
  const batch = screen.getByRole('group', {name: 'Tag selected images'});
  fireEvent.change(within(batch).getByLabelText('Tag'), {target: {value: 'a'}});
  fireEvent.click(screen.getByText('Manage image tags', {selector: 'summary'}));
  fireEvent.click(
    within(screen.getByText(/alpha \(1\)/).closest('li')!).getByRole('button', {name: 'Rename'}),
  );
  await waitFor(() =>
    expect((screen.getByLabelText('beta') as HTMLInputElement).checked).toBe(true),
  );
  expect((within(batch).getByLabelText('Tag') as HTMLSelectElement).value).toBe('b');
  expect(
    (
      within(screen.getAllByRole('group', {name: 'Search rule'})[0]).getByLabelText(
        'Tag',
      ) as HTMLSelectElement
    ).value,
  ).toBe('b');
  expect(screen.getByText('One')).toBeTruthy();
  fireEvent.click(
    within(screen.getByText(/beta \(0\)/).closest('li')!).getByRole('button', {name: 'Delete'}),
  );
  await waitFor(() => expect(screen.queryByLabelText('beta')).toBeNull());
  expect((within(batch).getByLabelText('Tag') as HTMLSelectElement).value).toBe('');
  expect(screen.getByText('One')).toBeTruthy();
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
  const trigger = await screen.findByRole('button', {name: 'Search all images'});
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  const close = screen.getByRole('button', {name: 'Close image search'});
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(document, {key: 'Tab', shiftKey: true});
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document, {key: 'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  vi.unstubAllGlobals();
});
