// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {App} from '../main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('filters gallery names and hides the gallery while searching all sections', async () => {
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {
                  id: 'p',
                  name: 'Hero',
                  instructions: '',
                  cards: [],
                  runs: [
                    {id: 'r', title: 'Run', card_id: 'c', status: 'completed', outputs: ['a']},
                  ],
                  assets: [
                    {id: 'a', name: 'Portrait', role: 'source', image_tag_ids: []},
                    {id: 'b', name: 'Sketch', role: 'source', image_tag_ids: ['tag']},
                  ],
                }
              : url === '/api/image-tags'
                ? [{id: 'tag', name: 'portrait', count: 1}]
                : url === '/api/presets'
                  ? {}
                  : [];
      return {ok: true, json: async () => data};
    }),
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Asset gallery 2'}));
  expect(await screen.findByRole('heading', {name: 'Portrait'})).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', {name: 'Select Portrait'}));
  const feedback = () =>
    screen.getByRole('textbox', {name: 'Revision feedback'}) as HTMLInputElement;
  fireEvent.change(feedback(), {target: {value: 'More light'}});
  fireEvent.click(screen.getByRole('button', {name: 'List'}));
  expect(screen.getByRole('button', {name: 'List'}).getAttribute('aria-pressed')).toBe('true');
  const portrait = screen.getByRole('heading', {name: 'Portrait'}).closest('article')!;
  expect(portrait.closest('.item-list')).toBeTruthy();
  expect(
    (within(portrait).getByRole('checkbox', {name: 'Select Portrait'}) as HTMLInputElement).checked,
  ).toBe(true);
  fireEvent.click(within(portrait).getByLabelText('Details for Portrait'));
  expect(feedback().value).toBe('More light');
  fireEvent.change(feedback(), {target: {value: 'More contrast'}});
  expect(within(portrait).getByRole('button', {name: 'Token tools'})).toBeTruthy();
  const search = screen.getByRole('searchbox', {name: 'Search workspace by name'});
  fireEvent.change(search, {target: {value: 'portrait'}});
  expect(screen.getByRole('heading', {name: 'Portrait'})).toBeTruthy();
  expect(screen.queryByRole('heading', {name: 'Sketch'})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Cards'}));
  expect(feedback().value).toBe('More contrast');
  expect(
    (screen.getByRole('checkbox', {name: 'Select Portrait'}) as HTMLInputElement).checked,
  ).toBe(true);
  fireEvent.change(search, {target: {value: 'missing'}});
  expect(screen.queryByRole('heading', {name: 'Portrait'})).toBeNull();
  expect(screen.getByText('No images match these filters.')).toBeTruthy();
  expect(screen.getByText(/1 selected image is filtered out/)).toBeTruthy();
  expect(screen.getByRole('status', {name: 'Asset gallery 0'})).toBeTruthy();
  fireEvent.change(search, {target: {value: 'portrait'}});
  fireEvent.click(screen.getByRole('button', {name: 'Searching names only; switch to tags'}));
  expect(await screen.findByRole('heading', {name: 'Sketch'})).toBeTruthy();
  expect(screen.queryByRole('heading', {name: 'Portrait'})).toBeNull();
  fireEvent.click(
    screen.getByRole('button', {name: 'Searching tags only; switch to names and tags'}),
  );
  expect(screen.getByRole('heading', {name: 'Portrait'})).toBeTruthy();
  expect(screen.getByRole('heading', {name: 'Sketch'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  expect(screen.queryByRole('group', {name: 'Folder browser'})).toBeNull();
});
