// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {LayoutTemplates} from './LayoutTemplates';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const card = (id: string, title: string, parent_id: string | null = null) => ({
  id,
  title,
  prompt: title + ' prompt',
  provider: 'openai',
  parameters: {n: 1},
  workflow_id: null,
  parent_id,
  model_override: null,
  tags: [],
  export_options: null,
});
const props = {
  project: {id: 'p', cards: []},
  busy: false,
  act: async (fn: () => Promise<unknown>) => {
    await fn();
  },
  refresh: vi.fn(),
  notify: vi.fn(),
  showBoard: vi.fn(),
  models: [{id: 'model', label: 'Model'}],
  workflows: [{id: 'workflow', name: 'Workflow'}],
};

describe('layout template manager', () => {
  it('filters template names while keeping Basic pinned and selection intact', async () => {
    const templates = [
      {id: 'custom', name: 'Custom Layout', builtin: false, card_count: 2},
      {id: 'basic', name: 'Basic', builtin: true, card_count: 8},
      {id: 'other', name: 'Other', builtin: false, card_count: 1},
    ];
    const api = vi.fn(async (path: string) => (path === '/card-templates' ? templates : {}));
    render(<LayoutTemplates {...props} api={api} />);
    const list = await screen.findByRole('navigation', {name: 'Available card sets'});
    await within(list).findByRole('button', {name: 'Custom Layout (2 cards)'});
    expect(within(list).getAllByRole('button')[0]).toHaveAccessibleName('Basic (8 cards)');
    fireEvent.click(within(list).getByRole('button', {name: 'Custom Layout (2 cards)'}));
    fireEvent.change(within(list).getByRole('searchbox', {name: 'Filter card sets'}), {
      target: {value: '  OTHER  '},
    });
    expect(within(list).getByRole('button', {name: 'Basic (8 cards)'})).toBeInTheDocument();
    expect(within(list).getByRole('button', {name: 'Other (1 card)'})).toBeInTheDocument();
    expect(
      within(list).queryByRole('button', {name: 'Custom Layout (2 cards)'}),
    ).not.toBeInTheDocument();
    fireEvent.change(within(list).getByRole('searchbox', {name: 'Filter card sets'}), {
      target: {value: 'nothing'},
    });
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    fireEvent.change(within(list).getByRole('searchbox', {name: 'Filter card sets'}), {
      target: {value: ''},
    });
    expect(within(list).getByRole('button', {name: 'Custom Layout (2 cards)'})).toHaveAttribute(
      'aria-current',
      'true',
    );
  });
  it('inspects revisions, edits a separate copy with connections, and saves a revision', async () => {
    const first = card('a', 'First'),
      second = card('b', 'Second', 'a');
    let detail = {
      id: 'custom',
      name: 'Custom',
      builtin: false,
      card_count: 2,
      revision: 2,
      cards: [first, second],
      revisions: [
        {revision: 1, cards: [first]},
        {revision: 2, cards: [first, second]},
      ],
    };
    const requests: {path: string; method?: string; body?: any}[] = [];
    const api = vi.fn(async (path: string, method?: string, body?: any) => {
      requests.push({path, method, body});
      if (path === '/card-templates')
        return [{id: 'custom', name: 'Custom', builtin: false, card_count: 2}];
      if (path === '/saved-cards?include_archived=true') {
        const latest = {...card('source', 'Saved'), model_override: 'Flare', tags: ['hero']};
        return [
          {
            id: 's',
            card: latest,
            revision: 2,
            archived: false,
            revisions: [
              {revision: 1, card: {...latest, prompt: 'Original prompt'}},
              {revision: 2, card: latest},
            ],
          },
          {id: 'archived', archived: true, card: card('hidden', 'Archived card')},
        ];
      }
      if (path === '/card-templates/custom' && method === 'PUT') {
        detail = {...detail, name: body.name, cards: body.cards, revision: 3};
        return detail;
      }
      if (path === '/card-templates/custom') return detail;
      return {};
    });
    render(
      <LayoutTemplates
        {...props}
        api={api}
        settingsContext={{defaultModel: 'model', models: [], workflows: props.workflows}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', {name: 'Custom (2 cards)'}));
    expect(await screen.findByText('Uses output from First')).toBeInTheDocument();
    expect(screen.getByRole('option', {name: '2'})).toBeInTheDocument();
    expect(screen.queryByRole('option', {name: 'Revision 2'})).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '1'}});
    expect(screen.queryByText('Uses output from First')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '2'}});
    fireEvent.click(screen.getByRole('button', {name: 'Edit card set'}));
    const editor = screen.getByRole('region', {name: 'Card set draft editor'});
    fireEvent.change(within(editor).getByLabelText('Draft name'), {target: {value: 'Revised'}});
    fireEvent.click(within(editor).getByRole('button', {name: 'Add from saved'}));
    const picker = within(screen.getByRole('dialog', {name: 'Select saved cards for draft'}));
    expect(picker.getAllByRole('checkbox')).toHaveLength(1);
    const search = picker.getByRole('searchbox');
    fireEvent.change(search, {target: {value: 'flare'}});
    fireEvent.click(picker.getByRole('checkbox', {name: 'Saved'}));
    const revision = picker.getByRole('combobox', {name: 'Saved revision for Saved'});
    expect(revision).toHaveValue('2');
    fireEvent.change(revision, {target: {value: '1'}});
    fireEvent.change(search, {target: {value: 'other'}});
    expect(picker.getByText('Selected: Saved')).toBeVisible();
    fireEvent.change(search, {target: {value: '#hero'}});
    expect(picker.getByRole('combobox')).toHaveValue('1');
    fireEvent.click(picker.getByRole('button', {name: 'Add to draft'}));
    const savedPosition = within(editor).getByLabelText('Position for Saved');
    fireEvent.change(savedPosition, {target: {value: '2'}});
    fireEvent.blur(savedPosition);
    const savedArticle = within(editor).getByLabelText('Position for Saved').closest('article')!;
    fireEvent.change(within(savedArticle).getByLabelText('Parent card'), {target: {value: 'a'}});
    fireEvent.click(within(savedArticle).getByText('Generation and export settings'));
    fireEvent.click(within(savedArticle).getByText('Advanced'));
    fireEvent.change(within(savedArticle).getByLabelText('Provider'), {
      target: {value: 'comfyui'},
    });
    fireEvent.change(within(savedArticle).getByLabelText('Workflow'), {
      target: {value: 'workflow'},
    });
    fireEvent.click(within(editor).getByRole('button', {name: 'Save new revision'}));
    await waitFor(() =>
      expect(requests.some((r) => r.path === '/card-templates/custom' && r.method === 'PUT')).toBe(
        true,
      ),
    );
    const body = requests.find((r) => r.method === 'PUT')!.body;
    expect(body.name).toBe('Revised');
    expect(body.base_revision).toBe(2);
    expect(body.cards.map((c: any) => c.title)).toEqual(['First', 'Saved', 'Second']);
    expect(body.cards[1]).toMatchObject({
      prompt: 'Original prompt',
      saved_source: {saved_card_id: 's', revision: 1},
      parent_id: 'a',
      provider: 'comfyui',
      workflow_id: 'workflow',
    });
    expect(body.cards[2].parent_id).toBe('a');
    expect(requests.some((r) => r.path.startsWith('/projects/'))).toBe(false);
  });
  it('shows readable configuration and saves structured parameter and export edits', async () => {
    const configured = {
      ...card('a', 'Configured'),
      parameters: {quality: 'high', custom_value: {seed: 9}},
      tags: ['portrait'],
      export_options: {
        format: 'webp' as const,
        max_width: 512,
        max_height: null,
        quality: 90,
        lossless: false,
        background: '#ffffff',
      },
    };
    let detail = {
      id: 'configured',
      name: 'Configured layout',
      builtin: false,
      card_count: 1,
      revision: 1,
      cards: [configured],
      revisions: [{revision: 1, cards: [configured]}],
    };
    let savedBody: any;
    const api = vi.fn(async (path: string, method?: string, body?: any) => {
      if (path === '/card-templates') return [detail];
      if (path === '/saved-cards?include_archived=true') return [];
      if (path === '/card-templates/configured' && method === 'PUT') {
        savedBody = body;
        detail = {...detail, cards: body.cards, revision: 2};
        return detail;
      }
      if (path === '/card-templates/configured') return detail;
      return {};
    });
    const settingsContext = {
      defaultModel: 'model',
      models: [
        {
          id: 'model',
          label: 'Model',
          parameters: {
            quality: {type: 'enum', values: ['low', 'high'], default: 'low'},
            n: {type: 'integer', default: 1},
          },
        },
      ],
      workflows: [],
    };
    render(<LayoutTemplates {...props} api={api} settingsContext={settingsContext} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Configured layout (1 card)'}));
    await screen.findByText('Configured prompt');
    expect(screen.getByText('portrait')).toBeVisible();
    fireEvent.click(screen.getByText('Card configuration'));
    expect(screen.getAllByText('quality')[0]).toBeInTheDocument();
    expect(screen.getByText('high')).toBeInTheDocument();
    expect(screen.getByText('portrait')).toBeInTheDocument();
    expect(screen.getByText('webp')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Advanced JSON'));
    expect(screen.getByText(/"custom_value"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: 'Edit card set'}));
    const article = screen.getByLabelText('Position for Configured').closest('article')!;
    fireEvent.click(within(article).getByText('Generation and export settings'));
    fireEvent.click(within(article).getByText('Other parameters'));
    fireEvent.click(within(article).getByText('Advanced'));
    const additionalParameters = within(article).getByLabelText('Additional parameters (JSON)');
    fireEvent.change(additionalParameters, {target: {value: '{"unfinished":'}});
    expect(within(article).getByLabelText('quality (enum)')).toBeDisabled();
    expect(additionalParameters).toHaveValue('{"unfinished":');
    fireEvent.change(additionalParameters, {
      target: {value: JSON.stringify(configured.parameters, null, 2)},
    });
    expect(within(article).getByLabelText('quality (enum)')).toBeEnabled();
    fireEvent.change(within(article).getByLabelText('quality (enum)'), {
      target: {value: 'low'},
    });
    fireEvent.click(within(article).getByRole('button', {name: 'Edit export options'}));
    const exportDialog = screen.getByRole('dialog', {name: 'Export options for Configured'});
    fireEvent.click(within(exportDialog).getByRole('radio', {name: 'PNG'}));
    fireEvent.click(within(exportDialog).getByRole('button', {name: 'Save export options'}));
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));

    await waitFor(() => expect(savedBody).toBeDefined());
    expect(savedBody.cards[0].parameters).toEqual({
      quality: 'low',
      custom_value: {seed: 9},
    });
    expect(savedBody.cards[0].export_options).toMatchObject({format: 'png', max_width: 512});
  });
  it('stages selected character copies and preserves selected connections until save', async () => {
    const parent = card('p1', 'Parent'),
      child = card('p2', 'Child', 'p1');
    const api = vi.fn(async (path: string, method?: string) =>
      path === '/card-templates'
        ? []
        : path === '/saved-cards?include_archived=true'
          ? []
          : method === 'POST'
            ? {id: 'created'}
            : {},
    );
    render(<LayoutTemplates {...props} project={{id: 'p', cards: [parent, child]}} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'My layout'}});
    fireEvent.click(screen.getByRole('button', {name: 'Add from character'}));
    fireEvent.click(screen.getByLabelText('Child'));
    expect(screen.getByRole('alert')).toHaveTextContent('parent is not selected');
    fireEvent.click(screen.getByLabelText('Parent'));
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Add to draft'}));
    expect(api.mock.calls.filter((call) => call[1] === 'POST')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', {name: 'Save as new card set'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/card-templates/drafts',
        'POST',
        expect.objectContaining({
          create_saved_card_ids: expect.arrayContaining([expect.any(String), expect.any(String)]),
        }),
      ),
    );
    const body = (
      api.mock.calls.find((call) => call[1] === 'POST') as unknown as [
        string,
        string,
        {cards: {id: string; parent_id: string | null}[]},
      ]
    )[2];
    expect(body.cards[1].parent_id).toBe(body.cards[0].id);
  });
  it('applies selected cards from the displayed revision', async () => {
    const first = card('a', 'Earlier parent'),
      second = card('b', 'Earlier child', 'a');
    const detail = {
      id: 'custom',
      name: 'Custom',
      builtin: false,
      card_count: 1,
      revision: 2,
      cards: [card('c', 'Later')],
      revisions: [
        {revision: 1, cards: [first, second]},
        {revision: 2, cards: [card('c', 'Later')]},
      ],
    };
    const api = vi.fn(async (path: string) =>
      path === '/card-templates' ? [detail] : path === '/card-templates/custom' ? detail : [],
    );
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
    await screen.findByLabelText('Inspect revision');
    fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '1'}});
    fireEvent.click(screen.getByRole('button', {name: 'Select cards from set for character'}));
    const picker = screen.getByRole('dialog', {name: 'Select cards to add to character'});
    fireEvent.change(within(picker).getByRole('searchbox'), {target: {value: 'parent'}});
    expect(within(picker).queryByRole('checkbox', {name: 'Earlier child'})).toBeNull();
    expect(within(picker).getByText('Selected: Earlier child')).toBeVisible();
    fireEvent.click(within(picker).getByLabelText('Earlier parent'));
    expect(within(picker).getByRole('alert')).toHaveTextContent('parent is not selected');
    fireEvent.click(within(picker).getByRole('button', {name: 'Add to character'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/projects/p/card-templates/custom', 'POST', {
        revision: 1,
        card_ids: ['b'],
      }),
    );
  });
  it('closes a committed draft even if refreshing the library fails', async () => {
    let saved = false;
    const api = vi.fn(async (path: string, method?: string) => {
      if (method === 'POST') {
        saved = true;
        return {id: 'created'};
      }
      if (path === '/card-templates' && saved) throw new Error('Refresh failed');
      if (path === '/card-templates') return [];
      return [];
    });
    const act = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch {}
    };
    render(<LayoutTemplates {...props} act={act} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'My layout'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save as new card set'}));
    await waitFor(() =>
      expect(screen.queryByRole('region', {name: 'Card set draft editor'})).toBeNull(),
    );
    expect(api.mock.calls.filter((call) => call[1] === 'POST')).toHaveLength(1);
  });
  it('resets the picker between drafts and filters the card list', async () => {
    const api = vi.fn(async (path: string) => (path === '/card-templates' ? [] : []));
    render(
      <LayoutTemplates
        {...props}
        project={{
          id: 'p',
          cards: [
            {...card('a', 'Alpha'), main_image_id: 'preview'},
            {...card('b', 'Beta'), provider: 'comfyui', workflow_id: 'workflow', tags: ['sky']},
          ],
          runs: [
            {
              id: 'r',
              card_id: 'a',
              title: 'Alpha',
              status: 'completed',
              message: '',
              outputs: ['preview'],
              selected: 'preview',
              snapshot: {},
            },
          ],
        }}
        api={api}
      />,
    );
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    const opener = screen.getByRole('button', {name: 'Add from character'});
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', {name: 'Select character cards for draft'});
    const search = within(dialog).getByRole('searchbox', {name: 'Filter cards'});
    expect(search).toHaveFocus();
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(2);
    expect(within(dialog).getByRole('button', {name: 'Add to draft'})).toBeDisabled();
    expect(within(dialog).getByRole('presentation')).toHaveAttribute(
      'src',
      '/api/assets/preview/file',
    );
    fireEvent.click(screen.getByLabelText('Alpha'));
    fireEvent.change(search, {target: {value: '#sky'}});
    expect(screen.queryByLabelText('Alpha')).toBeNull();
    expect(screen.getByLabelText('Beta')).toHaveAccessibleDescription('comfyui · Workflow #sky');
    fireEvent.change(search, {target: {value: 'zzz'}});
    expect(within(dialog).getByRole('status')).toHaveTextContent('No matching cards');
    fireEvent.keyDown(search, {key: 'Escape'});
    expect(within(dialog).getByLabelText('Alpha')).toBeChecked();
    fireEvent.keyDown(search, {key: 'Escape'});
    expect(opener).toHaveFocus();
    expect(dialog).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Close draft'}));
    fireEvent.click(screen.getByRole('button', {name: 'New blank draft'}));
    expect(screen.queryByRole('dialog', {name: 'Select character cards for draft'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Add from character'}));
    expect(screen.getByLabelText('Alpha')).not.toBeChecked();
    expect(screen.getByRole('searchbox', {name: 'Filter cards'})).toHaveValue('');
  });
  it('resets picker state when starting another draft', async () => {
    const source = card('source', 'Source');
    const api = vi.fn(async (path: string) =>
      path === '/card-templates' ? [] : path === '/saved-cards?include_archived=true' ? [] : {},
    );
    render(<LayoutTemplates {...props} project={{id: 'p', cards: [source]}} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    let editor = screen.getByRole('region', {name: 'Card set draft editor'});
    fireEvent.click(within(editor).getByRole('button', {name: 'Add from character'}));
    fireEvent.click(within(editor).getByLabelText('Source'));
    expect(within(editor).getByText('1 card selected')).toBeInTheDocument();
    fireEvent.click(within(editor).getByRole('button', {name: 'Cancel'}));
    fireEvent.click(within(editor).getByRole('button', {name: 'Close draft'}));

    fireEvent.click(screen.getByRole('button', {name: 'New blank draft'}));
    editor = screen.getByRole('region', {name: 'Card set draft editor'});
    expect(
      within(editor).queryByRole('dialog', {name: 'Select character cards for draft'}),
    ).not.toBeInTheDocument();
    fireEvent.click(within(editor).getByRole('button', {name: 'Add from character'}));
    expect(within(editor).getByText('0 cards selected')).toBeInTheDocument();
    expect(within(editor).getByLabelText('Source')).not.toBeChecked();
  });
  it('disables applying an empty template revision', async () => {
    const empty = {
      id: 'empty',
      name: 'Empty',
      builtin: false,
      card_count: 0,
      revision: 1,
      cards: [],
      revisions: [{revision: 1, cards: []}],
    };
    const api = vi.fn(async (path: string) =>
      path === '/card-templates' ? [empty] : path === '/card-templates/empty' ? empty : [],
    );
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Empty (0 cards)'}));
    const apply = await screen.findByRole('button', {name: 'Select cards from set for character'});
    await waitFor(() => expect(apply).toBeDisabled());
  });
  it('opens template additions from the destination menu and closes the character dialog with Escape', async () => {
    const basic = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 1,
      revision: 1,
      cards: [card('a', 'Basic card')],
      revisions: [{revision: 1, cards: [card('a', 'Basic card')]}],
    };
    const api = vi.fn(async (path: string) =>
      path === '/card-templates' ? [basic] : path === '/card-templates/basic' ? basic : [],
    );
    render(<LayoutTemplates {...props} api={api} />);
    const apply = await screen.findByRole('button', {name: 'Select cards from set for character'});
    await waitFor(() => expect(apply).toBeEnabled());
    apply.focus();
    fireEvent.click(apply);
    const dialog = screen.getByRole('dialog', {name: 'Select cards to add to character'});
    expect(within(dialog).getByLabelText('Basic card')).toHaveFocus();
    fireEvent.keyDown(dialog, {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(apply).toHaveFocus();
    fireEvent.click(screen.getByText('Add cards'));
    fireEvent.click(screen.getByRole('button', {name: 'Blank new card'}));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('copies Basic as new, protects dirty drafts when applying, and validates JSON', async () => {
    const basic = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 1,
      revision: 1,
      cards: [card('a', 'Basic card')],
      revisions: [{revision: 1, cards: [card('a', 'Basic card')]}],
    };
    const api = vi.fn(async (path: string, method?: string) =>
      path === '/card-templates'
        ? [basic]
        : path === '/saved-cards?include_archived=true'
          ? []
          : path === '/card-templates/basic'
            ? basic
            : method === 'POST'
              ? {id: 'new'}
              : {},
    );
    const showBoard = vi.fn();
    render(<LayoutTemplates {...props} showBoard={showBoard} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Copy Basic to draft'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'My copy'}});
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', {name: 'Select cards from set for character'}));
    expect(confirm).toHaveBeenCalledWith('Discard unsaved draft changes?');
    expect(showBoard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Generation and export settings'));
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '[]'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save as new card set'}));
    expect(screen.getByRole('alert')).toHaveTextContent('Parameters must be a JSON object');
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '{"n":2}'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save as new card set'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/card-templates/drafts',
        'POST',
        expect.objectContaining({
          name: 'My copy',
          cards: [expect.objectContaining({id: 'a', parameters: {n: 2}})],
        }),
      ),
    );
  });
  it('restores a historical revision without applying it to the character', async () => {
    let detail = {
      id: 'custom',
      name: 'Custom',
      builtin: false,
      card_count: 1,
      revision: 2,
      cards: [card('b', 'Current')],
      revisions: [
        {revision: 1, cards: [card('a', 'Earlier')]},
        {revision: 2, cards: [card('b', 'Current')]},
      ],
    };
    const api = vi.fn(async (path: string, method?: string) => {
      if (path === '/card-templates') return [detail];
      if (path.endsWith('/restore') && method === 'POST') {
        detail = {...detail, revision: 3, cards: detail.revisions[0].cards};
        return detail;
      }
      if (path === '/card-templates/custom') return detail;
      return {};
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
    await screen.findByLabelText('Inspect revision');
    fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '1'}});
    fireEvent.click(screen.getByRole('button', {name: 'Restore this revision'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/card-templates/custom/revisions/1/restore', 'POST'),
    );
    expect(await screen.findByText('Earlier')).toBeInTheDocument();
    expect(screen.getByLabelText('Inspect revision')).toHaveValue('3');
  });
  it('uses the current base revision when editing history and retains a stale draft', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const detail = {
      id: 'custom',
      name: 'Custom',
      builtin: false,
      card_count: 1,
      revision: 2,
      cards: [card('b', 'Current')],
      revisions: [
        {revision: 1, cards: [card('a', 'Earlier')]},
        {revision: 2, cards: [card('b', 'Current')]},
      ],
    };
    const api = vi.fn(async (path: string, method?: string) => {
      if (path === '/card-templates') return [detail];
      if (path === '/saved-cards?include_archived=true') return [];
      if (path === '/card-templates/custom' && method === 'PUT')
        throw new Error('Revision conflict');
      if (path === '/card-templates/custom') return detail;
      return {};
    });
    const act = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch {}
    };
    render(<LayoutTemplates {...props} act={act} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
    await screen.findByLabelText('Inspect revision');
    fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '1'}});
    fireEvent.click(screen.getByRole('button', {name: 'Edit card set'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Unsaved'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('older revision'));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/card-templates/custom',
        'PUT',
        expect.objectContaining({
          base_revision: 2,
          cards: [expect.objectContaining({title: 'Earlier'})],
        }),
      ),
    );
    expect(screen.getByLabelText('Draft name')).toHaveValue('Unsaved');
  });
  it('disables draft controls while a save is in flight', async () => {
    const detail = {
      id: 'custom',
      name: 'Custom',
      builtin: false,
      card_count: 1,
      revision: 1,
      cards: [card('a', 'First')],
      revisions: [{revision: 1, cards: [card('a', 'First')]}],
    };
    let release: () => void = () => {};
    const savePending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = vi.fn(async (path: string, method?: string) => {
      if (path === '/card-templates') return [detail];
      if (path === '/saved-cards?include_archived=true') return [];
      if (path === '/card-templates/custom' && method === 'PUT') {
        await savePending;
        return {...detail, revision: 2};
      }
      if (path === '/card-templates/custom') return detail;
      return {};
    });
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
    await screen.findByLabelText('Inspect revision');
    fireEvent.click(screen.getByRole('button', {name: 'Edit card set'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Pending save'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/card-templates/custom', 'PUT', expect.anything()),
    );
    expect(screen.getByLabelText('Draft name')).toBeDisabled();
    expect(screen.getByRole('button', {name: 'Add blank card'})).toBeDisabled();
    release();
    await waitFor(() =>
      expect(screen.queryByRole('region', {name: 'Card set draft editor'})).toBeNull(),
    );
  });
  it('does not inject extra spaces while editing tags', async () => {
    const tagged = {...card('a', 'First'), tags: ['First', 'Second'] as string[]};
    const detail = {
      id: 'custom',
      name: 'Custom',
      builtin: false,
      card_count: 1,
      revision: 1,
      cards: [tagged],
      revisions: [{revision: 1, cards: [tagged]}],
    };
    const api = vi.fn(async (path: string) =>
      path === '/card-templates'
        ? [detail]
        : path === '/saved-cards?include_archived=true'
          ? []
          : path === '/card-templates/custom'
            ? detail
            : {},
    );
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
    await screen.findByLabelText('Inspect revision');
    fireEvent.click(screen.getByRole('button', {name: 'Edit card set'}));
    const tags = screen.getByLabelText('Tags (comma separated)') as HTMLInputElement;
    expect(tags.value).toBe('First,Second');
    fireEvent.change(tags, {target: {value: 'First, Secon'}});
    expect(tags.value).toBe('First, Secon');
  });
});

const taggedCard = (tags: string[]) => ({
  id: 'card-1',
  title: 'Portrait',
  prompt: 'Portrait prompt',
  provider: 'openai',
  parameters: {},
  workflow_id: null,
  parent_id: null,
  model_override: null,
  tags,
  export_options: null,
});
const tagTemplate = (id: string, name: string, tags: string[]) => ({
  id,
  name,
  builtin: false,
  card_count: 1,
  revision: 1,
  cards: [taggedCard(tags)],
  revisions: [{revision: 1, cards: [taggedCard(tags)]}],
});

describe('layout template tag serialization', () => {
  it('preserves comma-containing tags and backslashes across a rename', async () => {
    const originalTags = [
      'Face, smiling',
      'slashes \\ stay literal',
      'trailing\\',
      'padded, value',
      'comma, and \\ together',
    ];
    let capturedBody: any;
    const api = vi.fn(async (path: string, method = 'GET', body?: any) => {
      if (path === '/card-templates/template-1' && method === 'PUT') {
        capturedBody = body;
        return tagTemplate('template-1', body.name, body.cards[0].tags);
      }
      if (path === '/card-templates')
        return [
          {id: 'basic', name: 'Basic', builtin: true, card_count: 0},
          tagTemplate('template-1', 'Portrait layout', originalTags),
        ];
      if (path === '/card-templates/basic')
        return {
          id: 'basic',
          name: 'Basic',
          builtin: true,
          card_count: 0,
          revision: 1,
          cards: [],
          revisions: [{revision: 1, cards: []}],
        };
      if (path === '/card-templates/template-1')
        return tagTemplate('template-1', 'Portrait layout', originalTags);
      if (path === '/saved-cards?include_archived=true') return [];
      return [];
    });
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Portrait layout (1 card)'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Edit card set'}));
    fireEvent.click(screen.getByText('Generation and export settings'));
    const tagsInput = screen.getByLabelText('Tags (comma separated)') as HTMLInputElement;
    expect(tagsInput.value).toBe(
      'Face\\, smiling,slashes \\\\ stay literal,trailing\\\\,padded\\, value,comma\\, and \\\\ together',
    );
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Renamed layout'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));

    await waitFor(() => expect(capturedBody).toBeDefined());
    expect(capturedBody.name).toBe('Renamed layout');
    expect(capturedBody.cards[0].tags).toEqual(originalTags);
  });

  it('treats escaped commas as tag content and unescaped commas as separators', async () => {
    let savedTags: string[] | undefined;
    const api = vi.fn(async (path: string, method = 'GET', body?: any) => {
      if (path === '/card-templates/template-1' && method === 'PUT') {
        savedTags = body.cards[0].tags;
        return tagTemplate('template-1', body.name, savedTags!);
      }
      if (path === '/card-templates')
        return [
          {id: 'basic', name: 'Basic', builtin: true, card_count: 0},
          tagTemplate('template-1', 'Portrait layout', []),
        ];
      if (path === '/card-templates/basic')
        return {
          id: 'basic',
          name: 'Basic',
          builtin: true,
          card_count: 0,
          revision: 1,
          cards: [],
          revisions: [{revision: 1, cards: []}],
        };
      if (path === '/card-templates/template-1')
        return tagTemplate('template-1', 'Portrait layout', []);
      if (path === '/saved-cards?include_archived=true') return [];
      return [];
    });
    render(<LayoutTemplates {...props} api={api} />);
    fireEvent.click(await screen.findByRole('button', {name: 'Portrait layout (1 card)'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Edit card set'}));
    fireEvent.click(screen.getByText('Generation and export settings'));
    fireEvent.change(screen.getByLabelText('Tags (comma separated)'), {
      target: {value: 'single\\, tag, literal \\\\ slash, plain tag'},
    });
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Updated tags'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));

    await waitFor(() =>
      expect(savedTags).toEqual(['single, tag', 'literal \\ slash', 'plain tag']),
    );
  });
});

describe('layout template late mutation responses', () => {
  it.each(['save', 'restore', 'delete'] as const)(
    'does not overwrite B after A %s completes late',
    async (operation) => {
      const a = {
        ...tagTemplate('a', 'A', []),
        revision: 2,
        revisions: [
          {revision: 1, cards: [taggedCard([])]},
          {revision: 2, cards: [taggedCard([])]},
        ],
      };
      let resolveMutation!: (value: any) => void;
      const mutation = new Promise<any>((resolve) => {
        resolveMutation = resolve;
      });
      const api = vi.fn(async (path: string, method = 'GET', _body?: any) => {
        if (path === '/card-templates')
          return [
            {id: 'basic', name: 'Basic', builtin: true, card_count: 0},
            a,
            tagTemplate('b', 'B', []),
          ];
        if (path === '/card-templates/basic')
          return {
            id: 'basic',
            name: 'Basic',
            builtin: true,
            card_count: 0,
            revision: 1,
            cards: [],
            revisions: [{revision: 1, cards: []}],
          };
        if (path === '/card-templates/a' && method === 'PUT') return mutation;
        if (path === '/card-templates/a/revisions/1/restore' && method === 'POST') return mutation;
        if (path === '/card-templates/a' && method === 'DELETE') return mutation;
        if (path === '/card-templates/a') return a;
        if (path === '/card-templates/b') return tagTemplate('b', 'B', []);
        if (path === '/saved-cards?include_archived=true') return [];
        return [];
      });
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      render(<LayoutTemplates {...props} api={api} />);
      fireEvent.click(await screen.findByRole('button', {name: 'A (1 card)'}));
      await screen.findByRole('button', {name: 'Edit card set'});

      if (operation === 'save') {
        fireEvent.click(screen.getByRole('button', {name: 'Edit card set'}));
        fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'A changed'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
        await waitFor(() =>
          expect(
            api.mock.calls.some(
              ([path, method]) => path === '/card-templates/a' && method === 'PUT',
            ),
          ).toBe(true),
        );
      } else if (operation === 'restore') {
        fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '1'}});
        fireEvent.click(screen.getByRole('button', {name: 'Restore this revision'}));
        await waitFor(() =>
          expect(
            api.mock.calls.some(
              ([path, method]) =>
                path === '/card-templates/a/revisions/1/restore' && method === 'POST',
            ),
          ).toBe(true),
        );
      } else {
        fireEvent.click(screen.getByRole('button', {name: 'Delete card set'}));
        await waitFor(() =>
          expect(
            api.mock.calls.some(
              ([path, method]) => path === '/card-templates/a' && method === 'DELETE',
            ),
          ).toBe(true),
        );
      }

      fireEvent.click(screen.getByRole('button', {name: 'B (1 card)'}));
      fireEvent.click(await screen.findByRole('button', {name: 'Edit card set'}));
      fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'B draft'}});
      resolveMutation(operation === 'delete' ? {ok: true} : tagTemplate('a', 'A', []));

      await waitFor(() => expect(screen.getByLabelText('Draft name')).toHaveValue('B draft'));
      expect(screen.getByRole('button', {name: 'B (1 card)'})).toHaveAttribute(
        'aria-current',
        'true',
      );
    },
  );
});

it('writes saved revisions immediately from a template draft and keeps them after discard', async () => {
  const linked = {...card('copy', 'Linked'), saved_source: {saved_card_id: 'saved', revision: 1}};
  const detail = {
    id: 'custom',
    name: 'Custom',
    builtin: false,
    card_count: 1,
    revision: 1,
    cards: [linked],
    revisions: [{revision: 1, cards: [linked]}],
  };
  let saved = {
    id: 'saved',
    card: {...linked, parent_id: null},
    archived: false,
    revision: 1,
    revisions: [{revision: 1, card: {...linked, parent_id: null}}],
  };
  const api = vi.fn(async (path: string, method?: string, body?: any) => {
    if (path === '/card-templates') return [detail];
    if (path === '/card-templates/custom') return detail;
    if (path === '/saved-cards?include_archived=true') return [saved];
    if (path === '/saved-cards/saved' && method === 'PUT') {
      saved = {
        ...saved,
        revision: 2,
        card: body.card,
        revisions: [...saved.revisions, {revision: 2, card: body.card}],
      };
      return saved;
    }
    if (path === '/saved-cards/saved') return saved;
    return {};
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const refresh = vi.fn(async () => {});
  render(<LayoutTemplates {...props} refresh={refresh} api={api} />);
  fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
  fireEvent.click(await screen.findByRole('button', {name: 'Edit card set'}));
  fireEvent.click(screen.getByRole('button', {name: 'Options for Linked'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Edit card and saved history'}));
  const dialog = await screen.findByRole('dialog', {name: 'Edit card and saved history'});
  await within(dialog).findByText('Using revision 1 · Latest revision 1');
  fireEvent.change(within(dialog).getByLabelText('Message prompt'), {
    target: {value: 'Immediate library revision'},
  });
  fireEvent.click(within(dialog).getByRole('button', {name: 'Save as new revision'}));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(saved.revision).toBe(2);
  expect(saved.card.prompt).toBe('Immediate library revision');
  expect(refresh).toHaveBeenCalled();
  expect(api).toHaveBeenCalledWith(
    '/saved-cards/saved',
    'PUT',
    expect.objectContaining({base_revision: 1, source_revision: 1}),
  );
  fireEvent.click(screen.getByRole('button', {name: 'Close draft'}));
  expect(screen.queryByRole('region', {name: 'Card set draft editor'})).not.toBeInTheDocument();
  expect(saved.revision).toBe(2);
  expect(detail.cards[0].prompt).toBe('Linked prompt');
  expect(
    api.mock.calls.some(([path, method]) => path === '/card-templates/custom' && method === 'PUT'),
  ).toBe(false);
});

it('uses the confirmation name for the saved copy of a layout draft card', async () => {
  const original = card('a', 'Portrait');
  const detail = {
    id: 'custom',
    name: 'Custom',
    builtin: false,
    card_count: 1,
    revision: 1,
    cards: [original],
    revisions: [{revision: 1, cards: [original]}],
  };
  const sources: any[] = [];
  const api = vi.fn(async (path: string, method?: string, body?: any) => {
    if (path === '/card-templates') return [detail];
    if (path === '/card-templates/custom') return detail;
    if (path === '/saved-cards?include_archived=true') return sources;
    if (path === '/saved-cards/drafts' && method === 'POST') {
      const saved = {
        id: 'saved-copy',
        revision: 1,
        card: body.card,
        archived: false,
        revisions: [{revision: 1, card: body.card}],
      };
      sources.push(saved);
      return saved;
    }
    return {};
  });
  render(<LayoutTemplates {...props} api={api} />);
  fireEvent.click(await screen.findByRole('button', {name: 'Custom (1 card)'}));
  fireEvent.click(await screen.findByRole('button', {name: 'Edit card set'}));
  fireEvent.click(screen.getByRole('button', {name: 'Options for Portrait'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Save as new card'}));
  fireEvent.change(screen.getByLabelText('Saved card name'), {
    target: {value: '  Library portrait  '},
  });
  fireEvent.click(screen.getByRole('button', {name: 'Save as new card'}));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api).toHaveBeenCalledWith(
    '/saved-cards/drafts',
    'POST',
    expect.objectContaining({
      card: expect.objectContaining({title: 'Library portrait', prompt: 'Portrait prompt'}),
      include_connection: false,
    }),
  );
  const editor = screen.getByRole('region', {name: 'Card set draft editor'});
  expect((within(editor).getByLabelText('Card title') as HTMLInputElement).value).toBe('Portrait');
});

it('closes the saved-card editor before refreshing the library', async () => {
  let failLibraryRefresh = false;
  const api = vi.fn(async (path: string, method = 'GET', body?: any) => {
    if (path === '/card-templates') return [];
    if (path === '/saved-cards?include_archived=true') {
      if (failLibraryRefresh) throw new Error('Library refresh failed');
      return [];
    }
    if (path === '/saved-cards/drafts' && method === 'POST')
      return {id: 'saved', revision: 1, card: body.card};
    return {};
  });
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch {}
  };
  render(<LayoutTemplates {...props} act={act} api={api} />);
  fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
  fireEvent.click(screen.getByRole('button', {name: 'Add blank card'}));
  const dialog = await screen.findByRole('dialog', {name: 'Create saved card'});
  fireEvent.change(within(dialog).getByLabelText('Card title'), {target: {value: 'Inserted'}});
  failLibraryRefresh = true;
  fireEvent.click(within(dialog).getByRole('button', {name: 'Save as new card'}));

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(api).toHaveBeenCalledWith(
    '/saved-cards/drafts',
    'POST',
    expect.objectContaining({card: expect.objectContaining({title: 'Inserted'})}),
  );
  const editor = screen.getByRole('region', {name: 'Card set draft editor'});
  expect(within(editor).getAllByLabelText('Card title')).toHaveLength(1);
  expect(within(editor).getByLabelText('Card title')).toHaveValue('Inserted');
});

it('copies selected character cards into a draft without writing until save', async () => {
  const basic = {
    id: 'basic',
    name: 'Basic',
    builtin: true,
    card_count: 0,
    revision: 1,
    cards: [],
    revisions: [{revision: 1, cards: []}],
  };
  const api = vi.fn(async (path: string, method?: string, _body?: unknown) =>
    path === '/card-templates'
      ? [basic]
      : path === '/card-templates/basic'
        ? basic
        : path === '/saved-cards?include_archived=true'
          ? []
          : method === 'POST'
            ? {id: 'new'}
            : {},
  );
  render(
    <LayoutTemplates
      {...props}
      project={{id: 'p', cards: [card('parent', 'Parent'), card('child', 'Child', 'parent')]}}
      api={api}
    />,
  );
  fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
  fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'My layout'}});
  fireEvent.click(screen.getByRole('button', {name: 'Add from character'}));
  fireEvent.click(screen.getByRole('checkbox', {name: 'Child'}));
  expect(screen.getByRole('alert')).toHaveTextContent('parent is not selected');
  fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
  expect(screen.queryByLabelText('Position for Child')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Add from character'}));
  fireEvent.click(screen.getByRole('checkbox', {name: 'Parent'}));
  fireEvent.click(screen.getByRole('checkbox', {name: 'Child'}));
  fireEvent.click(screen.getByRole('button', {name: 'Add to draft'}));
  expect(api.mock.calls.some(([, method]) => method === 'POST')).toBe(false);
  fireEvent.click(screen.getByRole('button', {name: 'Save as new card set'}));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/card-templates/drafts',
      'POST',
      expect.objectContaining({create_saved_card_ids: expect.any(Array)}),
    ),
  );
  const payload = api.mock.calls.find(
    ([path, method]) => path === '/card-templates/drafts' && method === 'POST',
  )![2] as any;
  expect(payload.create_saved_card_ids).toHaveLength(2);
  expect(payload.cards[1].parent_id).toBe(payload.cards[0].id);
});

it('applies the selected displayed revision and warns about omitted parents', async () => {
  const earlier = [card('a', 'Earlier parent'), card('b', 'Earlier child', 'a')];
  const detail = {
    id: 'basic',
    name: 'Basic',
    builtin: true,
    card_count: 1,
    revision: 2,
    cards: [card('c', 'Latest')],
    revisions: [
      {revision: 1, cards: earlier},
      {revision: 2, cards: [card('c', 'Latest')]},
    ],
  };
  const api = vi.fn(async (path: string) =>
    path === '/card-templates' ? [detail] : path === '/card-templates/basic' ? detail : [],
  );
  render(<LayoutTemplates {...props} api={api} />);
  fireEvent.change(await screen.findByLabelText('Inspect revision'), {target: {value: '1'}});
  fireEvent.click(screen.getByRole('button', {name: 'Select cards from set for character'}));
  const picker = screen.getByRole('dialog', {name: 'Select cards to add to character'});
  expect(within(picker).getByText('2 cards selected')).toBeInTheDocument();
  fireEvent.click(within(picker).getByRole('checkbox', {name: 'Earlier parent'}));
  expect(within(picker).getByRole('alert')).toHaveTextContent('parent is not selected');
  fireEvent.click(within(picker).getByRole('button', {name: 'Add to character'}));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/projects/p/card-templates/basic', 'POST', {
      revision: 1,
      card_ids: ['b'],
    }),
  );
});
