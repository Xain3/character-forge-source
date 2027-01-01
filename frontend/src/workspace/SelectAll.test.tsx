// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {App} from '../main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('select all cards', () => {
  it('filters tag searches across cards and images and keeps advanced filtering available on untagged sections', async () => {
    const cards = [
      {
        id: 'c1',
        title: 'Card red',
        tags: ['red'],
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'c2',
        title: 'Card mixed',
        tags: ['red', 'blue'],
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
    ];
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
                    assets: [
                      {
                        id: 'a',
                        name: 'Image red',
                        role: 'output',
                        path: '',
                        image_tag_ids: ['red-id'],
                      },
                      {
                        id: 'b',
                        name: 'Image mixed',
                        role: 'output',
                        path: '',
                        image_tag_ids: ['red-id', 'blue-id'],
                      },
                    ],
                    runs: [],
                  }
                : url === '/api/image-tags'
                  ? [
                      {id: 'red-id', name: 'red', count: 2},
                      {id: 'blue-id', name: 'blue', count: 1},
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
    fireEvent.click(screen.getByRole('button', {name: 'Searching names only; switch to tags'}));
    fireEvent.change(screen.getByRole('searchbox', {name: 'Search workspace by tag'}), {
      target: {value: 'red'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
    await screen.findByRole('button', {name: 'Image mixed'});
    fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
    fireEvent.click(await screen.findByLabelText('No other tags'));
    expect(screen.getByRole('button', {name: 'Card red'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'Image red'})).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Card mixed'})).toBeNull();
    expect(screen.queryByRole('button', {name: 'Image mixed'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Clear filters'}));
    fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
    fireEvent.click(screen.getByRole('button', {name: /Run history/}));
    expect(screen.getByLabelText('No other tags').matches(':disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: 'Advanced'}));
    fireEvent.click(screen.getByLabelText('Enable advanced search'));
    expect(await screen.findByRole('button', {name: 'Image red'})).toBeTruthy();
  });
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
    expect(screen.getByText(/Run all includes 2 cards. Filters hide 1 of them/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Select all'}));
    expect(screen.getByRole('button', {name: 'Run selected (2)'})).toBeTruthy();
    expect(screen.getByRole('status', {name: 'Bulk selection'}).textContent).toContain(
      '2 selected · 1 hidden by filters',
    );
    const runGroup = screen
      .getByRole('button', {name: 'Run selected (2)'})
      .closest('.selected-run-actions');
    expect(runGroup?.children).toHaveLength(2);
    expect(
      screen.getByRole('button', {name: 'Run selected (2)'}).getAttribute('aria-describedby'),
    ).toBe('board-hidden-selection');
    fireEvent.click(screen.getByRole('button', {name: 'Clear hidden selections'}));
    expect(screen.getByRole('button', {name: 'Run selected (1)'})).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', {name: 'Search workspace by name'}), {
      target: {value: ''},
    });
    expect((screen.getByRole('checkbox', {name: 'Select Pose'}) as HTMLInputElement).checked).toBe(
      true,
    );
    expect(
      (screen.getByRole('checkbox', {name: 'Select Portrait'}) as HTMLInputElement).checked,
    ).toBe(false);
    fireEvent.change(screen.getByRole('searchbox', {name: 'Search workspace by name'}), {
      target: {value: 'pose'},
    });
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
      tags: ['winter'],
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
    fireEvent.click(screen.getByRole('button', {name: 'List'}));
    expect(screen.getByRole('button', {name: 'List'}).getAttribute('aria-pressed')).toBe('true');
    const pose = screen.getByRole('heading', {name: 'Pose'}).closest('article')!;
    expect(pose.closest('.item-list')).toBeTruthy();
    expect(pose.querySelector('.card-content .provider-badge')?.textContent).toBe('OpenAI Images');
    expect(pose.querySelector('.card-art .provider-badge')).toBeNull();
    expect(
      (within(pose).getByRole('checkbox', {name: 'Select Pose'}) as HTMLInputElement).checked,
    ).toBe(true);
    expect(within(pose).getByText('winter').closest('details')).toBeNull();
    expect(pose.querySelector('.board-card-meta .status')?.textContent).toBeTruthy();
    fireEvent.click(within(pose).getByLabelText('Details for Pose'));
    expect(within(pose).getByRole('button', {name: 'Generate'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Cards'}));
    expect(pose.querySelector('.card-art .provider-badge')?.textContent).toBe('OpenAI Images');
    expect((screen.getByRole('checkbox', {name: 'Select Pose'}) as HTMLInputElement).checked).toBe(
      true,
    );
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
