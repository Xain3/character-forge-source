// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {SavedCards} from './CardLibraries';

afterEach(cleanup);

it('filters and previews the selected saved revision, including its tags and full prompt', async () => {
  const prompt = 'Keep the silver lantern in view. '.repeat(12);
  const old = {title: 'Winter patrol', tags: ['scout'], prompt, provider: 'openai'};
  const current = {...old, title: 'Palace portrait', tags: ['court'], prompt: 'Paint the queen.'};
  const api = vi.fn().mockResolvedValue([
    {
      id: 'one',
      revision: 2,
      card: current,
      revisions: [
        {revision: 1, card: old},
        {revision: 2, card: current},
      ],
    },
  ]);
  const props = {
    project: {id: 'p', cards: []},
    projects: [],
    busy: false,
    api,
    act: async (fn: () => Promise<unknown>) => {
      await fn();
    },
    refresh: vi.fn(),
    notify: vi.fn(),
    showBoard: vi.fn(),
    defaults: {},
  };
  const view = render(<SavedCards {...props} />);
  await screen.findByText('Palace portrait');
  expect(screen.getByRole('button', {name: 'Edit saved card'})).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', {name: 'Saved revision'}), {target: {value: '1'}});
  view.rerender(
    <SavedCards {...props} searchQuery="winter" filterTags={(tags) => tags.includes('scout')} />,
  );
  expect(screen.getByText('Winter patrol')).toBeVisible();
  expect(screen.getByText('scout')).toBeVisible();
  expect(screen.queryByText('court')).toBeNull();
  fireEvent.click(screen.getByText('Full prompt'));
  expect(screen.getByText(prompt.trim())).toBeVisible();
});
