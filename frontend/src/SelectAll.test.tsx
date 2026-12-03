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
