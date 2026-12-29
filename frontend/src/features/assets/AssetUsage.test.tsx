// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {AssetUsage, assetUsages} from './AssetUsage';
import {App} from '../../main';
import '../../i18n/i18n';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const cards = [
  {id: 'one', title: 'Portrait'},
  {id: 'two', title: 'Token'},
  {id: 'three', title: 'Pose'},
];
const ref = (id: string) => ({references: [{id, role: 'source'}]});
const runs = [
  {id: 'old-one', card_id: 'one', snapshot: ref('image'), outputs: ['old'], selected: 'old'},
  {id: 'old-two', card_id: 'two', snapshot: ref('image'), outputs: ['shared'], selected: 'shared'},
  {
    id: 'latest-one',
    card_id: 'one',
    snapshot: {references: [{id: 'image'}, {id: 'image'}]},
    outputs: ['shared', 'unused'],
    selected: 'shared',
  },
  {id: 'latest-two', card_id: 'two', snapshot: ref('other'), outputs: ['other'], selected: 'other'},
  {
    id: 'latest-three',
    card_id: 'three',
    snapshot: ref('image'),
    outputs: ['shared'],
    selected: 'shared',
  },
  {
    id: 'archived',
    card_id: 'removed',
    snapshot: ref('image'),
    outputs: ['shared'],
    selected: 'shared',
  },
];

describe('asset usage', () => {
  it('counts current cards once and keeps previous generations separate', () => {
    const usage = assetUsages(cards, runs, 'input').get('image')!;
    expect(usage.latest.map((item) => item.card.title)).toEqual(['Pose', 'Portrait']);
    expect(usage.previous.map((item) => item.card.title)).toEqual(['Token', 'Portrait']);
    render(
      <AssetUsage
        name="Artwork"
        kind="input"
        usage={usage}
        versions={
          new Map([
            ['old-one', 1],
            ['old-two', 1],
          ])
        }
        series={new Map()}
      />,
    );
    const trigger = screen.getByRole('button', {
      name: 'Show cards using Artwork as input; 2 in their latest generation, also used in previous generations',
    });
    expect(trigger.getAttribute('title')).toBe('Used as input in previous generations');
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', {name: 'Cards using Artwork as input'});
    expect(within(dialog).getByText('Pose')).toBeTruthy();
    const details = within(dialog).getByText('Previous generations (2)').closest('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(within(details).getByText('Previous generations (2)'));
    expect(details.open).toBe(true);
    expect(within(details).getByText('Token')).toBeTruthy();
    fireEvent.keyDown(within(dialog).getByRole('button', {name: 'Close card usage'}), {
      key: 'Escape',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it('opens history with zero current uses and leaves unused images noninteractive', () => {
    const usage = assetUsages(cards, runs.slice(0, 2).concat(runs[3]), 'input').get('image')!;
    const view = render(
      <AssetUsage
        name="Artwork"
        kind="input"
        usage={usage}
        versions={new Map()}
        series={new Map()}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Show cards using Artwork as input; 1 in their latest generation, also used in previous generations',
      }),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Close card usage'}));
    const historyOnly = assetUsages([cards[1]], runs, 'input').get('image')!;
    view.rerender(
      <AssetUsage
        name="Artwork"
        kind="input"
        usage={historyOnly}
        versions={new Map()}
        series={new Map()}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Show cards using Artwork as input; 0 in their latest generation, also used in previous generations',
      }),
    );
    expect(
      screen.getByText('No cards used this image as input in their latest generation.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close card usage'}));
    view.rerender(
      <AssetUsage name="Unused" kind="input" versions={new Map()} series={new Map()} />,
    );
    expect(
      screen.getByRole('img', {
        name: '0 cards used this image as input in their latest generation',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('counts selected results per card and distinguishes earlier generations', () => {
    const usages = assetUsages(cards, runs, 'result');
    const usage = usages.get('shared')!;
    expect(usage.latest.map((item) => item.card.title)).toEqual(['Pose', 'Portrait']);
    expect(usage.previous.map((item) => item.card.title)).toEqual(['Token']);
    expect(assetUsages([cards[1]], runs, 'result').get('shared')?.latest).toEqual([]);
    expect(usages.has('unused')).toBe(false);
    expect(usages.has('image')).toBe(false);
    expect(assetUsages(cards, [{...runs[2], outputs: []}], 'result').has('shared')).toBe(false);
    render(
      <AssetUsage
        name="Shared"
        kind="result"
        usage={usage}
        versions={new Map()}
        series={new Map()}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Show cards selecting Shared as a result; 2 in their latest generation, also selected in previous generations',
      }),
    );
    const dialog = screen.getByRole('dialog', {name: 'Cards selecting Shared as a result'});
    expect(within(dialog).getByText('Pose')).toBeTruthy();
    expect(within(dialog).getByText('Previous generations (1)').closest('details')!.open).toBe(
      false,
    );
  });
  it('keeps result selection separate from the usage badge in the gallery', async () => {
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    const generated = {
      id: 'generation',
      card_id: 'one',
      title: 'Portrait',
      status: 'completed',
      message: 'Complete',
      outputs: ['first', 'second'],
      selected: 'first',
      snapshot: {},
    };
    const child = {
      id: 'child',
      card_id: 'two',
      title: 'Token',
      status: 'completed',
      message: 'Complete',
      outputs: [],
      selected: null,
      snapshot: ref('first'),
    };
    const project = {
      id: 'p',
      name: 'Hero',
      instructions: '',
      cards,
      assets: [
        {id: 'first', name: 'First', role: 'output', path: 'a', run_id: 'generation'},
        {id: 'second', name: 'Second', role: 'output', path: 'b', run_id: 'generation'},
      ],
      runs: [generated, child],
    };
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      let data: unknown = [];
      if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/projects/p') data = project;
      else if (url === '/api/image-tags/assets?include_trashed=false')
        data = project.assets.map((asset) => ({...asset, project_id: project.id}));
      else if (url === '/api/runs/generation/select/second' && options?.method === 'POST') {
        generated.selected = 'second';
        data = {ok: true};
      }
      return {ok: true, json: async () => data};
    });
    vi.stubGlobal('fetch', request);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: /Asset gallery/}));
    const first = (await screen.findByRole('heading', {name: /First/})).closest('article')!;
    const second = screen.getByRole('heading', {name: /Second/}).closest('article')!;
    expect(within(first).getByText('Used in')).toBeTruthy();
    expect(within(first).getByText('As reference')).toBeTruthy();
    expect(
      within(first).getByRole('button', {
        name: 'Show cards selecting First as a result; 1 in their latest generation',
      }).textContent,
    ).toBe('1');
    expect(
      within(first).getByRole('button', {
        name: 'Show cards using First as input; 1 in their latest generation',
      }).textContent,
    ).toBe('1');
    expect(within(first).queryByText('Selected for workflow')).toBeNull();
    fireEvent.click(within(first).getByRole('button', {name: 'Generation details for First'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View Metadata'}));
    expect(screen.getByText('Chosen output for this run')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close generation details'}));
    fireEvent.click(
      within(first).getByRole('button', {
        name: 'Show cards using First as input; 1 in their latest generation',
      }),
    );
    expect(within(screen.getByRole('dialog')).getByText('Token')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close card usage'}));
    fireEvent.click(
      within(first).getByRole('button', {
        name: 'Show cards selecting First as a result; 1 in their latest generation',
      }),
    );
    expect(within(screen.getByRole('dialog')).getByText('Portrait')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close card usage'}));
    expect(
      within(second).getByRole('img', {
        name: '0 cards selected this image as a result in their latest generation',
      }),
    ).toBeTruthy();
    expect(request.mock.calls.some(([url]) => url.includes('/select/'))).toBe(false);
    fireEvent.click(within(second).getByRole('button', {name: 'Use result'}));
    await waitFor(() =>
      expect(request.mock.calls.some(([url]) => url === '/api/runs/generation/select/second')).toBe(
        true,
      ),
    );
    await waitFor(() =>
      expect(
        within(second).getByRole('button', {
          name: 'Show cards selecting Second as a result; 1 in their latest generation',
        }),
      ).toBeTruthy(),
    );
  });

  it('shows run status, version, and timestamp metadata for latest and previous usages', () => {
    const timedRuns = [
      {
        id: 'prev-run',
        card_id: 'one',
        snapshot: ref('image'),
        outputs: ['a'],
        selected: 'a',
        status: 'failed',
        created: '2026-01-10T12:30:00Z',
      },
      {
        id: 'curr-run',
        card_id: 'one',
        snapshot: ref('image'),
        outputs: ['b'],
        selected: 'b',
        status: 'completed',
        created: '2026-01-11T15:45:00Z',
      },
    ];
    const usage = assetUsages([cards[0]], timedRuns, 'input').get('image')!;
    render(
      <AssetUsage
        name="LongUnbrokenAssetFileNameWithoutAnySpaces.png"
        kind="input"
        usage={usage}
        versions={
          new Map([
            ['prev-run', 1],
            ['curr-run', 2],
          ])
        }
        series={new Map()}
      />,
    );
    fireEvent.click(screen.getByRole('button'));
    const dialog = screen.getByRole('dialog');
    const latestList = dialog.querySelector('ul.asset-usage-list') as HTMLElement;
    expect(within(latestList).getByText('Portrait')).toBeTruthy();
    expect(within(latestList).getByText('completed')).toBeTruthy();
    expect(within(latestList).getByText('v2')).toBeTruthy();
    fireEvent.click(within(dialog).getByText('Previous generations (1)'));
    const details = within(dialog).getByText('Previous generations (1)').closest('details')!;
    expect(within(details).getByText('failed')).toBeTruthy();
    expect(within(details).getByText('v1')).toBeTruthy();
  });
});
