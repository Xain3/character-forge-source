// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {App} from '../../main';
import {SelectedCardActions} from './SelectedCardActions';
import {downloadProjectExport} from '../assets/imageExport';

vi.mock('../assets/imageExport', async (importOriginal) => {
  const original = await importOriginal<typeof import('../assets/imageExport')>();
  return {...original, downloadProjectExport: vi.fn().mockResolvedValue(undefined)};
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('selected card actions', () => {
  it('offers linked batch actions and submits the version captured when review opened', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const props = {
      selected: ['a'],
      cards: [{id: 'a', title: 'Inherited', parent_id: null}],
      busy: false,
      linked: true,
      linkedVersion: 'before',
      onTag: vi.fn(),
      onDelete,
      onSaveCards: vi.fn(),
      onSaveTemplate: vi.fn(),
    };
    const view = render(<SelectedCardActions {...props} />);
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    expect(screen.getByRole('menuitem', {name: 'Save cards'})).toBeTruthy();
    expect(screen.getByRole('menuitem', {name: 'Save cards as new card set'})).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete selected'}));
    expect(screen.getByText(/Inherited cards will be hidden/)).toBeTruthy();
    view.rerender(<SelectedCardActions {...props} linkedVersion="after" />);
    fireEvent.click(screen.getByRole('button', {name: 'Delete cards'}));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('before'));
  });
  it('reviews mixed saves and requires explicit stale and shared-source decisions', async () => {
    const onSaveCards = vi.fn().mockResolvedValue(undefined);
    const shared = {saved_card_id: 'shared', revision: 1};
    const cards = [
      {id: 'a', title: 'New', parent_id: null, edit_version: 'a'},
      {
        id: 'b',
        title: 'Edited',
        parent_id: null,
        edit_version: 'b',
        saved_source: {saved_card_id: 'b-source', revision: 2},
        saved_status: {overridden: true, outdated: false, archived: false, latest_revision: 2},
      },
      {
        id: 'c',
        title: 'Same',
        parent_id: null,
        edit_version: 'c',
        saved_source: {saved_card_id: 'c-source', revision: 1},
        saved_status: {overridden: false, outdated: false, archived: false, latest_revision: 1},
      },
      ...['d', 'e'].map((id, i) => ({
        id,
        title: i ? 'Second' : 'Older',
        parent_id: null,
        edit_version: id,
        saved_source: shared,
        saved_status: {overridden: true, outdated: true, archived: false, latest_revision: 2},
      })),
    ];
    render(
      <SelectedCardActions
        selected={cards.map((card) => card.id)}
        cards={cards}
        busy={false}
        onTag={vi.fn()}
        onDelete={vi.fn()}
        onSaveCards={onSaveCards}
        onSaveTemplate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards'}));
    expect(
      (
        within(screen.getByRole('group', {name: 'Action for New'})).getByRole('radio', {
          name: 'Save as new',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        within(screen.getByRole('group', {name: 'Action for Edited'})).getByRole('radio', {
          name: 'Save as revision',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        within(screen.getByRole('group', {name: 'Action for Same'})).getByRole('radio', {
          name: 'Skip',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        within(screen.getByRole('group', {name: 'Action for Same'})).getByRole('radio', {
          name: 'Save as revision',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true);
    const save = screen.getByRole('button', {name: 'Save cards'}) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(
      within(screen.getByRole('group', {name: 'Action for Older'})).getByRole('radio', {
        name: 'Save as revision',
      }),
    );
    fireEvent.click(
      within(screen.getByRole('group', {name: 'Action for Second'})).getByRole('radio', {
        name: 'Skip',
      }),
    );
    expect(save.disabled).toBe(true);
    fireEvent.click(
      screen.getByLabelText('I understand this older copy will become the latest revision'),
    );
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onSaveCards).toHaveBeenCalledOnce());
    expect(onSaveCards.mock.calls[0][1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({card_id: 'd', action: 'revision', allow_stale: true}),
      ]),
    );
  });
  it('reports when selected cards have no exportable images instead of downloading an empty ZIP', async () => {
    vi.mocked(downloadProjectExport).mockClear();
    const cards = [
      {
        id: 'a',
        title: 'Pose',
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
    ];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: unknown = {};
        if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Hero', instructions: '', cards, assets: [], runs: []};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    fireEvent.click(screen.getByLabelText('Select Pose'));
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download selected'}));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The selected cards have no displayed images to download.',
    );
    expect(downloadProjectExport).not.toHaveBeenCalled();
  });
  it('does not download an older image while a card shows a live preview', async () => {
    vi.mocked(downloadProjectExport).mockClear();
    const cards = [
      {
        id: 'live',
        title: 'Live',
        prompt: '',
        provider: 'comfyui',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'ready',
        title: 'Ready',
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'pinned',
        title: 'Pinned',
        prompt: '',
        provider: 'comfyui',
        parameters: {},
        workflow_id: null,
        parent_id: null,
        main_image_id: 'pinned-image',
      },
    ];
    const runs = [
      {id: 'live-old', card_id: 'live', outputs: ['old-image'], status: 'succeeded'},
      {id: 'live-new', card_id: 'live', outputs: [], status: 'running', preview: 'live'},
      {id: 'ready-run', card_id: 'ready', outputs: ['ready-image'], status: 'succeeded'},
      {id: 'pinned-old', card_id: 'pinned', outputs: ['pinned-image'], status: 'succeeded'},
      {id: 'pinned-new', card_id: 'pinned', outputs: [], status: 'running', preview: 'live'},
    ];
    const assets = [
      {id: 'old-image', name: 'Old', role: 'output', run_id: 'live-old'},
      {id: 'ready-image', name: 'Ready', role: 'output', run_id: 'ready-run'},
      {id: 'pinned-image', name: 'Pinned', role: 'output', run_id: 'pinned-old'},
    ];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: unknown = {};
        if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Hero', instructions: '', cards, assets, runs};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    expect(screen.getByAltText('Preview of Live')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Select Live'));
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download selected'}));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The selected cards have no displayed images to download.',
    );
    expect(downloadProjectExport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Select Ready'));
    fireEvent.click(screen.getByLabelText('Select Pinned'));
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download selected'}));
    await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadProjectExport).mock.calls[0][4]).toEqual([
      'ready-image',
      'pinned-image',
    ]);
    expect((await screen.findByRole('status')).textContent).toContain(
      'No displayed image to download for: Live.',
    );
  });
  it('supports quick selected download and scoped download-as exports from selected actions', async () => {
    const cards = [
      {
        id: 'a',
        title: 'Pose',
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'b',
        title: 'Other',
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
    ];
    const runs = [
      {id: 'r1', card_id: 'a', outputs: ['a1'], status: 'succeeded'},
      {id: 'r2', card_id: 'b', outputs: ['b1'], status: 'succeeded'},
    ];
    const assets = [
      {id: 'a1', name: 'Pose image', role: 'output', run_id: 'r1'},
      {id: 'b1', name: 'Other image', role: 'output', run_id: 'r2'},
      {id: 'orphan', name: 'Orphan', role: 'finished'},
    ];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: unknown = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Hero', instructions: '', cards, assets, runs};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    const runAll = screen.getByRole('button', {name: 'Run all'});
    const runSelected = screen.getByRole('button', {name: 'Run selected (0)'});
    const selectedRunGroup = runSelected.closest('.selected-run-actions');
    expect(selectedRunGroup?.previousElementSibling).toBe(runAll);
    expect(selectedRunGroup?.children).toHaveLength(2);
    expect(
      selectedRunGroup?.lastElementChild?.contains(
        screen.getByRole('button', {name: 'Selected card actions'}),
      ),
    ).toBe(true);
    fireEvent.click(screen.getByLabelText('Select Pose'));
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download selected'}));
    await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadProjectExport).mock.calls[0][3]).toEqual(['b']);
    expect(vi.mocked(downloadProjectExport).mock.calls[0][4]).toEqual(['a1']);
    expect(vi.mocked(downloadProjectExport).mock.calls[0][5]).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
    const dialog = screen.getByRole('dialog', {name: 'Download selected cards'});
    expect(within(dialog).getByRole('row', {name: /Pose/})).toBeTruthy();
    expect(within(dialog).queryByRole('row', {name: /Other/})).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Download ZIP'}));
    await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledTimes(2));
    expect(vi.mocked(downloadProjectExport).mock.calls[1][3]).toEqual(['b']);
    expect(vi.mocked(downloadProjectExport).mock.calls[1][4]).toEqual(['a1']);
    expect(vi.mocked(downloadProjectExport).mock.calls[1][5]).toBe(false);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole('button', {name: 'Selected card actions'}),
    );
  });
  it('prompts about unselected parents and saves a template or individual cards', async () => {
    const onSaveTemplate = vi.fn().mockResolvedValue(undefined),
      onSaveCards = vi.fn().mockResolvedValue(undefined);
    const props = {
      cards: [
        {id: 'a', title: 'Parent', parent_id: null},
        {id: 'b', title: 'Child', parent_id: 'a'},
      ],
      selected: ['b'],
      busy: false,
      onTag: vi.fn(),
      onDelete: vi.fn(),
      onSaveTemplate,
      onSaveCards,
    };
    const view = render(<SelectedCardActions {...props} />);
    const trigger = screen.getByRole('button', {name: 'Selected card actions'});
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards as new card set'}));
    fireEvent.change(screen.getByLabelText('Card set name'), {target: {value: '  Adventurers  '}});
    const saveTemplate = screen.getByRole('button', {name: 'Save card set'}) as HTMLButtonElement;
    expect(saveTemplate.disabled).toBe(true);
    expect(
      (
        within(screen.getByRole('group', {name: 'Unselected source cards'})).getAllByRole(
          'radio',
        )[0] as HTMLInputElement
      ).checkValidity(),
    ).toBe(false);
    expect(
      within(screen.getByRole('group', {name: 'Unselected source cards'}))
        .getAllByRole('radio')
        .every((radio) => !(radio as HTMLInputElement).checked),
    ).toBe(true);
    fireEvent.click(screen.getByRole('radio', {name: /Include the full chain of source cards/}));
    fireEvent.click(saveTemplate);
    await waitFor(() => expect(onSaveTemplate).toHaveBeenCalledWith('Adventurers', 'include'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards as new card set'}));
    fireEvent.change(screen.getByLabelText('Card set name'), {target: {value: 'Detached'}});
    expect(
      within(screen.getByRole('group', {name: 'Unselected source cards'}))
        .getAllByRole('radio')
        .every((radio) => !(radio as HTMLInputElement).checked),
    ).toBe(true);
    expect(
      (screen.getByRole('button', {name: 'Save card set'}) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('radio', {name: /Disconnect from these cards in this set/}));
    fireEvent.click(screen.getByRole('button', {name: 'Save card set'}));
    await waitFor(() => expect(onSaveTemplate).toHaveBeenCalledWith('Detached', 'disconnect'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards'}));
    expect((screen.getByRole('button', {name: 'Save cards'}) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      within(screen.getByRole('group', {name: 'Save connections'}))
        .getAllByRole('radio')
        .every((radio) => !(radio as HTMLInputElement).checked),
    ).toBe(true);
    fireEvent.click(screen.getByRole('radio', {name: /Omit connections/}));
    fireEvent.click(screen.getByRole('button', {name: 'Save cards'}));
    await waitFor(() =>
      expect(onSaveCards).toHaveBeenCalledWith(
        false,
        expect.arrayContaining([expect.objectContaining({card_id: 'b', action: 'new'})]),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    view.rerender(<SelectedCardActions {...props} selected={['a', 'b']} />);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards as new card set'}));
    expect(screen.queryByRole('group', {name: 'Unselected source cards'})).toBeNull();
    fireEvent.change(screen.getByLabelText('Card set name'), {target: {value: 'Both'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save card set'}));
    await waitFor(() => expect(onSaveTemplate).toHaveBeenCalledWith('Both', 'require_selected'));
  });
  it('shows save errors without dismissing the dialog', async () => {
    const onSaveCards = vi.fn().mockRejectedValue(new Error('Could not save cards'));
    render(
      <SelectedCardActions
        selected={['a']}
        cards={[{id: 'a', title: 'Card', parent_id: null}]}
        busy={false}
        onTag={vi.fn()}
        onDelete={vi.fn()}
        onSaveCards={onSaveCards}
        onSaveTemplate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards'}));
    fireEvent.click(screen.getByRole('button', {name: 'Save cards'}));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save cards');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
  it('sends the selected ids and chosen parent policy to the batch endpoints', async () => {
    const requests: {url: string; body: unknown}[] = [];
    const cards = [
      {
        id: 'a',
        title: 'Parent',
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'b',
        title: 'Child',
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: 'a',
      },
    ];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        let data: unknown = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Hero', instructions: '', cards, assets: [], runs: []};
        else if (
          url.endsWith('/batch-save-review') ||
          url.endsWith('/batch-template') ||
          url.endsWith('/batch-export-options')
        )
          requests.push({url, body: JSON.parse(opts.body)});
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    fireEvent.click(screen.getByLabelText('Select Child'));
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards'}));
    fireEvent.click(screen.getByRole('radio', {name: /Save as metadata only/}));
    fireEvent.click(screen.getByRole('button', {name: 'Save cards'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards as new card set'}));
    fireEvent.change(screen.getByLabelText('Card set name'), {target: {value: 'Layout'}});
    fireEvent.click(screen.getByRole('radio', {name: /Disconnect from these cards in this set/}));
    fireEvent.click(screen.getByRole('button', {name: 'Save card set'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Set export options'}));
    const exportDialog = screen.getByRole('dialog', {name: 'Export options for 1 selected card'});
    fireEvent.click(within(exportDialog).getByRole('radio', {name: 'WebP'}));
    fireEvent.change(within(exportDialog).getByLabelText('Maximum width (px)'), {
      target: {value: '512'},
    });
    fireEvent.click(within(exportDialog).getByRole('button', {name: 'Save export options'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Reset export options'}));
    expect(requests).toEqual([
      {
        url: '/api/projects/p/cards/batch-save-review',
        body: {
          decisions: [
            {
              card_id: 'b',
              action: 'new',
              base_card_version: '',
              source: null,
              latest_revision: null,
              source_archived: false,
              allow_stale: false,
            },
          ],
          include_connection: true,
        },
      },
      {
        url: '/api/projects/p/cards/batch-template',
        body: {card_ids: ['b'], name: 'Layout', parent_policy: 'disconnect'},
      },
      {
        url: '/api/projects/p/cards/batch-export-options',
        body: {
          card_ids: ['b'],
          export_options: {
            format: 'webp',
            max_width: 512,
            max_height: null,
            quality: 90,
            lossless: false,
            background: '#ffffff',
          },
          base_versions: {b: ''},
        },
      },
      {
        url: '/api/projects/p/cards/batch-export-options',
        body: {card_ids: ['b'], export_options: null},
      },
    ]);
  });
  it('tags and deletes selected cards, reports errors, and keeps selection in sync', async () => {
    let cards = [
      {
        id: 'a',
        created: '2026-01-01',
        title: 'Parent',
        prompt: 'Prompt',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null as string | null,
        tags: [] as string[],
        provenance: {template_id: 'layout', revision: 1},
      },
      {
        id: 'b',
        created: '2026-01-01',
        title: 'Child',
        prompt: 'Prompt',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: 'a' as string | null,
        tags: [] as string[],
      },
    ];
    const requests: {url: string; body: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const body = opts.body ? JSON.parse(opts.body) : null;
        let data: any = {};
        let ok = true;
        if (url === '/api/presets') data = {Pose: 'Prompt'};
        else if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/projects/p')
          data = {
            id: 'p',
            name: 'Hero',
            instructions: '',
            cards: structuredClone(cards),
            assets: [],
            runs: [],
          };
        else if (url === '/api/projects/p/cards/a' && opts.method === 'PUT') {
          requests.push({url, body});
          cards = cards.map((card) => (card.id === 'a' ? {...card, ...body} : card));
        } else if (url.endsWith('/batch-tags')) {
          requests.push({url, body});
          cards = cards.map((card) =>
            body.card_ids.includes(card.id)
              ? {
                  ...card,
                  tags:
                    body.action === 'remove'
                      ? card.tags.filter((tag) => tag !== body.tag)
                      : [...card.tags, body.tag],
                }
              : card,
          );
        } else if (url.endsWith('/batch-delete')) {
          requests.push({url, body});
          if (body.card_ids.includes('a') && !body.card_ids.includes('b')) {
            ok = false;
            data = {detail: 'Disconnect dependent cards first, or select them too.'};
          } else cards = cards.filter((card) => !body.card_ids.includes(card.id));
        }
        return {ok, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    const trigger = screen.getByRole('button', {
      name: 'Selected card actions',
    }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Select Parent'));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Add tag'}));
    fireEvent.change(screen.getByLabelText('Tag'), {target: {value: '  Favorite  '}});
    fireEvent.click(screen.getByRole('button', {name: 'Add tag'}));
    await waitFor(() =>
      expect(screen.getByLabelText('Remove tag Favorite from Parent')).toBeTruthy(),
    );
    expect(requests[0].body).toEqual({card_ids: ['a'], tag: 'Favorite'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Parent'}));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Save card'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests[1].body.tags).toEqual(['Favorite']);
    expect(requests[1].body).not.toHaveProperty('created');
    expect(requests[1].body).not.toHaveProperty('provenance');
    fireEvent.click(screen.getByLabelText('Remove tag Favorite from Parent'));
    await waitFor(() =>
      expect(screen.queryByLabelText('Remove tag Favorite from Parent')).toBeNull(),
    );
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete selected'}));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Delete cards'}));
    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toContain(
      'Disconnect dependent cards',
    );
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    fireEvent.click(screen.getByLabelText('Select Child'));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete selected'}));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Delete cards'}));
    await waitFor(() => expect(screen.queryByLabelText('Select Parent')).toBeNull());
    expect(screen.queryByLabelText('Select Child')).toBeNull();
    expect(
      (screen.getByRole('button', {name: 'Run selected (0)'}) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(trigger.disabled).toBe(true);
  });
});
