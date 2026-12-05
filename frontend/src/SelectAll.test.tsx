// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {App} from './main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('select all cards', () => {
  it('filters names, preserves hidden selections and searches across sections', async () => {
    const cards = ['Pose', 'Portrait'].map((title, index) => ({
      id: String(index),
      title,
      prompt: '',
      provider: 'openai',
      parameters: {},
      workflow_id: null,
      parent_id: null,
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const data =
          url === '/api/settings'
            ? {open_character_on_startup: true}
            : url === '/api/projects'
              ? [{id: 'p', name: 'Thalia'}]
              : url === '/api/projects/p'
                ? {
                    id: 'p',
                    name: 'Thalia',
                    instructions: '',
                    cards,
                    assets: [{id: 'a', name: 'Pose artwork', role: 'output', path: ''}],
                    runs: [],
                  }
                : url === '/api/card-templates'
                  ? [{id: 'set', name: 'Pose set', builtin: false, card_count: 0}]
                  : url === '/api/saved-cards'
                    ? [
                        {id: 's', card: {title: 'Pose saved'}},
                        {id: 's2', card: {title: 'Pose saved second'}},
                      ]
                    : url === '/api/presets'
                      ? {}
                      : [];
        return {ok: true, json: async () => data};
      }),
    );
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: unknown;
      },
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('checkbox', {name: 'Select Portrait'}));
    fireEvent.change(screen.getByRole('searchbox', {name: 'Search workspace by name'}), {
      target: {value: 'pose'},
    });
    expect(screen.queryByRole('heading', {name: 'Portrait'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Select all'}));
    expect(screen.getByRole('button', {name: 'Run selected (2)'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
    expect(await screen.findByRole('button', {name: 'Pose set'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Pose saved'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Pose artwork'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Pose set'}));
    const selectedSet = await screen.findByRole('button', {name: /Pose set/});
    expect(selectedSet.getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', {name: /Generation cards/}));
    expect(screen.getByRole('heading', {name: 'Pose'})).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Pose artwork'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
    await screen.findByRole('button', {name: 'Pose artwork'});
    fireEvent.click(screen.getByRole('button', {name: 'Pose artwork'}));
    expect(await screen.findByRole('heading', {name: 'Pose artwork'})).toBeTruthy();
  });
  it('selects and clears cards without starting a run', async () => {
    const cards = ['Pose', 'Portrait'].map((title, index) => ({
      id: String(index),
      title,
      prompt: '',
      provider: 'openai',
      parameters: {},
      workflow_id: null,
      parent_id: null,
    }));
    const fetchMock = vi.fn(async (url: string) => {
      const data =
        url === '/api/presets'
          ? {}
          : url === '/api/settings'
            ? {open_character_on_startup: true}
            : url === '/api/projects'
              ? [{id: 'p', name: 'Thalia'}]
              : url === '/api/projects/p'
                ? {id: 'p', name: 'Thalia', instructions: '', cards, assets: [], runs: []}
                : [];
      return {ok: true, json: async () => data};
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: unknown;
      },
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('checkbox', {name: 'Select Pose'}));
    fireEvent.click(screen.getByRole('button', {name: 'Select all'}));
    expect((screen.getByRole('checkbox', {name: 'Select Pose'}) as HTMLInputElement).checked).toBe(
      true,
    );
    expect(
      (screen.getByRole('checkbox', {name: 'Select Portrait'}) as HTMLInputElement).checked,
    ).toBe(true);
    expect(screen.getByRole('button', {name: 'Run selected (2)'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Deselect all'}));
    expect((screen.getByRole('checkbox', {name: 'Select Pose'}) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(
      (screen.getByRole('checkbox', {name: 'Select Portrait'}) as HTMLInputElement).checked,
    ).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/runs'))).toBe(false);
  });
});
