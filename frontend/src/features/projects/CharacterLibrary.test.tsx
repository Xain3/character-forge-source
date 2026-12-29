// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {App} from '../../main';
import {CharacterLibrary} from './CharacterLibrary';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function setup(extraCharacters: {id: string; name: string; last_opened_at: string}[] = []) {
  let characters = [
    {id: 'a', name: 'Alpha', last_opened_at: '2026-01-02'},
    {id: 'b', name: 'Beta', last_opened_at: '2026-01-01'},
    ...extraCharacters,
  ];
  let trash: typeof characters = [];
  let instructions = 'original';
  let settings = {
    instructions: '',
    comfyui_url: '',
    openai_model: null,
    startup_page: 'last_opened',
  };
  const requests: {url: string; method: string; body: any}[] = [];
  let releaseSave: (() => void) | null = null;
  let releaseRefresh: (() => void) | null = null,
    holdRefresh = false;
  const heldLists: (() => void)[] = [];
  let holdList = false;
  let releaseTrash: (() => void) | null = null,
    holdTrash = false;
  let holdSave = false;
  let failDelete = false;
  const sources: {onmessage: (() => void) | null}[] = [];
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage: (() => void) | null = null;
      constructor() {
        sources.push(this);
      }
      close() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, opts: any = {}) => {
      const method = opts.method || 'GET',
        body = opts.body ? JSON.parse(opts.body) : null;
      requests.push({url, method, body});
      if (failDelete && method === 'DELETE')
        return {ok: false, json: async () => ({detail: 'Stop active work first'})};
      let data: any = {};
      if (url === '/api/settings') {
        if (method === 'PUT') settings = body;
        data = settings;
      } else if (url === '/api/presets') data = {};
      else if (url === '/api/workflows' || url === '/api/providers') data = [];
      else if (url === '/api/projects/trash') {
        if (holdTrash)
          await new Promise<void>((resolve) => {
            releaseTrash = resolve;
          });
        data = [...trash];
      } else if (url === '/api/projects') {
        data = structuredClone(characters);
        if (holdList) {
          holdList = false;
          await new Promise<void>((resolve) => {
            heldLists.push(resolve);
          });
        }
      } else if (url.endsWith('/open')) {
        const item = characters.find((item) => url.includes('/' + item.id + '/'));
        if (item) data = item;
      } else if (url.endsWith('/instructions')) {
        if (holdSave)
          await new Promise<void>((resolve) => {
            releaseSave = resolve;
          });
        instructions = body.instructions;
      } else if (url.endsWith('/name')) {
        const item = characters.find((item) => url.includes('/' + item.id + '/'));
        if (item) Object.assign(item, body);
      } else if (
        url.endsWith('/duplicate') ||
        url.endsWith('/independent-variants') ||
        url.endsWith('/linked-variants')
      ) {
        data = {id: 'copy', name: body.name};
        characters.push(data);
      } else if (url.endsWith('/restore')) {
        const item = trash.find((item) => url.includes('/' + item.id + '/'));
        if (item) {
          characters.push(item);
          trash = trash.filter((c) => c !== item);
        }
      } else if (url.startsWith('/api/projects/')) {
        const id = url.split('/')[3],
          item = characters.find((c) => c.id === id);
        if (method === 'DELETE' && item) {
          trash.push(item);
          characters = characters.filter((c) => c !== item);
        } else {
          data = {...item, instructions, cards: [], assets: [], runs: []};
          if (holdRefresh)
            await new Promise<void>((resolve) => {
              releaseRefresh = resolve;
            });
        }
      }
      return {ok: true, json: async () => data};
    }),
  );
  return {
    requests,
    hold: () => {
      holdSave = true;
    },
    release: () => releaseSave?.(),
    resume: () => {
      holdSave = false;
      releaseSave?.();
    },
    savedInstructions: () => instructions,
    refresh: () => sources[0].onmessage?.(),
    holdList: () => {
      holdList = true;
      sources[0].onmessage?.();
    },
    delayNextList: () => {
      holdList = true;
    },
    releaseList: () => heldLists.shift()?.(),
    remoteRename: (id: string, name: string) => {
      const item = characters.find((c) => c.id === id);
      if (item) item.name = name;
    },
    remoteOpen: (id: string, time: string) => {
      const item = characters.find((c) => c.id === id);
      if (item) item.last_opened_at = time;
    },
    holdRefresh: async () => {
      await waitFor(() => expect(sources[0]?.onmessage).toBeTypeOf('function'));
      holdRefresh = true;
      sources[0].onmessage?.();
    },
    releaseRefresh: () => releaseRefresh?.(),
    resumeRefresh: () => {
      holdRefresh = false;
    },
    holdTrash: () => {
      holdTrash = true;
    },
    releaseTrash: () => {
      holdTrash = false;
      releaseTrash?.();
    },
    failDelete: () => {
      failDelete = true;
    },
    remoteTrash: (id: string) => {
      const item = characters.find((c) => c.id === id);
      if (item) {
        trash.push(item);
        characters = characters.filter((c) => c !== item);
      }
    },
  };
}

describe('character library actions', () => {
  it('saves each profile field separately before switching characters', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    const hint = screen.getByText('Used in every card’s prompt');
    expect(hint.closest('details')?.open).toBe(false);
    fireEvent.click(hint);
    const description = screen.getByLabelText('Description');
    state.hold();
    fireEvent.change(description, {target: {value: 'Courier'}});
    fireEvent.blur(description);
    fireEvent.change(screen.getByLabelText('Personality'), {target: {value: 'Bold'}});
    fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
    await act(async () => state.resume());
    await screen.findByRole('heading', {name: 'Beta'});
    expect(
      state.requests.filter((r) => r.url.endsWith('/a/instructions')).map((r) => r.body),
    ).toEqual([{description: 'Courier'}, {personality: 'Bold'}]);
  });

  it('shows the active character and the two most recent others in the sidebar', async () => {
    setup([
      {id: 'c', name: 'Cedar', last_opened_at: '2026-01-03'},
      {id: 'd', name: 'Dawn', last_opened_at: '2026-01-04'},
      {id: 'e', name: 'Ember', last_opened_at: '2026-01-05'},
    ]);
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    expect(
      Array.from(document.querySelectorAll('.project-list .project-name'), (n) => n.textContent),
    ).toEqual(['Ember', 'Dawn', 'Alpha']);
    fireEvent.click(screen.getByRole('button', {name: 'View all'}));
    expect(await screen.findByRole('button', {name: 'C Cedar'})).toBeTruthy();
    expect(screen.getByRole('button', {name: 'B Beta'})).toBeTruthy();
  });

  it.each([
    [
      'instructions_first',
      ['character-instructions', 'character-source-image', 'character-reference-images'],
    ],
    [
      'images_first',
      ['character-source-image', 'character-reference-images', 'character-instructions'],
    ],
  ] as const)('saves %s without changing collapsed sections', async (value, expected) => {
    setup();
    const view = render(<App />);
    const order = () =>
      Array.from(document.querySelectorAll('.sidebar-section-trigger'), (button) =>
        button.getAttribute('aria-controls'),
      );
    const references = await screen.findByRole('button', {name: 'Additional references'});
    expect(order()).toEqual([
      'character-source-image',
      'character-instructions',
      'character-reference-images',
    ]);
    expect(
      screen.getByLabelText('Add character references').closest('.compact-upload'),
    ).toBeTruthy();
    fireEvent.click(references);
    expect(screen.queryByLabelText('Add character references')).toBeNull();
    expect(screen.queryByLabelText('Add style reference')).toBeNull();
    expect(screen.queryByLabelText('Add composition reference')).toBeNull();
    expect(screen.getByLabelText('Add source image')).toBeTruthy();
    expect(screen.getByLabelText('Generation instructions')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const select = (await screen.findByLabelText('Character sidebar order')) as HTMLSelectElement;
    expect(select.value).toBe('hybrid');
    fireEvent.change(select, {target: {value}});
    fireEvent.submit(select.form!);
    await waitFor(() => expect(order()).toEqual(expected));
    expect(references.getAttribute('aria-expanded')).toBe('false');
    view.unmount();
    render(<App />);
    expect(
      (await screen.findByRole('button', {name: 'Additional references'})).getAttribute(
        'aria-expanded',
      ),
    ).toBe('false');
    expect(order()).toEqual(expected);
  });

  it('saves contextual order changes and reflects them in Studio settings', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    const trigger = screen.getByLabelText('Character sidebar layout');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', {name: 'Reference images first'}));
    await waitFor(() =>
      expect(
        state.requests.some(
          (request) =>
            request.url === '/api/settings' &&
            request.method === 'PUT' &&
            request.body.sidebar_order === 'images_first',
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const select = (await screen.findByLabelText('Character sidebar order')) as HTMLSelectElement;
    expect(select.value).toBe('images_first');
    fireEvent.change(select, {target: {value: 'instructions_first'}});
    fireEvent.submit(select.form!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(trigger);
    expect(screen.getByRole('button', {name: 'Instructions first', pressed: true})).toBeTruthy();
  });

  it('persists collapsed sidebar sections across character renders', async () => {
    setup();
    const view = render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});

    const references = screen.getByRole('button', {name: 'Additional references'});
    const source = screen.getByRole('button', {name: 'Source image'});
    const instructions = screen.getByRole('button', {name: 'Profile and instructions'});
    fireEvent.click(source);
    expect(screen.getByLabelText('Add source image').closest('.source-quick-add')).toBeTruthy();
    expect(screen.getByLabelText('Add character references')).toBeTruthy();
    expect(references.getAttribute('aria-expanded')).toBe('true');
    expect(instructions.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(references);
    fireEvent.click(instructions);
    expect(references.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Generation instructions')).toBeNull();
    expect(JSON.parse(localStorage.getItem('character-forge:sidebar-sections')!)).toEqual({
      source: false,
      references: false,
      instructions: false,
    });

    view.unmount();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    expect(
      screen.getByRole('button', {name: 'Additional references'}).getAttribute('aria-expanded'),
    ).toBe('false');
    expect(
      screen.getByRole('button', {name: 'Profile and instructions'}).getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('sets and clears a display name without replacing the full workspace identity', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    for (const display of ['  Ace  ', '']) {
      fireEvent.click(screen.getByRole('button', {name: 'Actions for Alpha'}));
      fireEvent.click(screen.getByRole('menuitem', {name: 'Rename'}));
      const field = screen.getByLabelText<HTMLInputElement>(/Display name/);
      expect(field.value).toBe(display ? '' : 'Ace');
      fireEvent.change(field, {target: {value: display}});
      fireEvent.click(screen.getByRole('button', {name: 'Rename'}));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.getByRole('heading', {name: 'Alpha'})).toBeTruthy();
      expect(screen.getByTitle('Alpha').querySelector('.project-name')?.textContent).toBe(
        display ? 'Ace' : 'Alpha',
      );
    }
    expect(state.requests.filter((r) => r.url.endsWith('/name')).map((r) => r.body)).toEqual([
      {name: 'Alpha', display_name: 'Ace'},
      {name: 'Alpha', display_name: null},
    ]);
  });

  it('searches both names and disambiguates compact labels outside the visible subset', () => {
    const character = {id: 'a', name: 'Alexandra Smith', display_name: 'Sandy'};
    const props = {
      characters: [character],
      allCharacters: [character, {id: 'b', name: 'Alexandra Gray', display_name: 'SANDY'}],
      busy: false,
      onOpen: vi.fn(),
      onAction: vi.fn(),
      loadTrash: vi.fn(),
      onRestore: vi.fn(),
    };
    const view = render(<CharacterLibrary {...props} activeId="a" />);
    expect(screen.getByTitle(character.name).querySelector('.project-name')?.textContent).toBe(
      character.name,
    );
    view.rerender(<CharacterLibrary {...props} full />);
    const search = screen.getByLabelText('Search characters');
    for (const value of ['sandy', 'SMITH']) {
      fireEvent.change(search, {target: {value}});
      const entry = within(screen.getByTitle(character.name));
      expect(entry.getByText('Sandy')).toBeTruthy();
      expect(entry.getByText(character.name)).toBeTruthy();
    }
  });

  it('describes the marker on sidebar buttons that use a display name', () => {
    const character = {
      id: 'a',
      name: 'Alexandra Smith',
      display_name: 'Sandy',
      marker: {shapes: ['star' as const], color: 'rose' as const},
    };
    render(
      <CharacterLibrary
        activeId="a"
        characters={[character]}
        busy={false}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        loadTrash={vi.fn()}
        onRestore={vi.fn()}
      />,
    );
    const button = screen.getByRole('button', {name: 'Sandy (Alexandra Smith)'});
    expect(button.getAttribute('aria-description')).toBe('Rose marker: Star');
  });

  it('supports keyboard menus and preserves unsaved instructions during a pending save and rename', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    const input = screen.getByLabelText('Generation instructions');
    expect(screen.getByText('Profile and instructions').closest('.side-head')).not.toBeNull();
    fireEvent.change(input, {target: {value: 'my draft'}});
    state.hold();
    fireEvent.blur(input);
    const trigger = screen.getByRole('button', {name: 'Actions for Alpha'});
    fireEvent.keyDown(trigger, {key: 'ArrowDown'});
    expect(screen.getByRole('menuitem', {name: 'Rename'})).toBe(document.activeElement);
    fireEvent.keyDown(screen.getByRole('menu'), {key: 'Escape'});
    expect(trigger).toBe(document.activeElement);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'Rename'}));
    fireEvent.change(screen.getByLabelText('Character name'), {target: {value: 'Renamed'}});
    state.release();
    await waitFor(() =>
      expect((screen.getByRole('button', {name: 'Rename'}) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Rename'}));
    await screen.findByRole('heading', {name: 'Renamed'});
    expect((screen.getByLabelText('Generation instructions') as HTMLTextAreaElement).value).toBe(
      'my draft',
    );
    expect(state.requests.find((r) => r.url.endsWith('/name'))?.body).toEqual({name: 'Renamed'});
    expect(state.requests.find((r) => r.url.endsWith('/instructions'))?.body).toEqual({
      instructions: 'my draft',
    });
  });
  it('waits for the instruction draft to save before switching characters', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    fireEvent.change(screen.getByLabelText('Generation instructions'), {
      target: {value: 'draft before switch'},
    });
    state.hold();
    fireEvent.blur(screen.getByLabelText('Generation instructions'));
    fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
    expect(screen.getByRole('heading', {name: 'Alpha'})).toBeTruthy();
    state.release();
    await screen.findByRole('heading', {name: 'Beta'});
    expect(state.requests.find((r) => r.url === '/api/projects/a/instructions')?.body).toEqual({
      instructions: 'draft before switch',
    });
  });
  it('does not open a character when home is chosen while a navigation save is pending', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    fireEvent.change(screen.getByLabelText('Generation instructions'), {
      target: {value: 'save before leaving'},
    });
    state.hold();
    fireEvent.blur(screen.getByLabelText('Generation instructions'));
    fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
    fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
    await act(async () => {
      state.release();
    });
    await screen.findByRole('heading', {name: /One character/});
    expect(state.savedInstructions()).toBe('save before leaving');
    expect(state.requests.filter((r) => r.url === '/api/projects/b/open')).toHaveLength(0);
    expect(screen.queryByRole('heading', {name: 'Beta'})).toBeNull();
  });
  it('does not replace a draft with an older pending refresh', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await state.holdRefresh();
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url === '/api/projects/a').length).toBeGreaterThan(1),
    );
    fireEvent.change(screen.getByLabelText('Generation instructions'), {
      target: {value: 'unsaved draft'},
    });
    await act(async () => {
      state.releaseRefresh();
    });
    expect((screen.getByLabelText('Generation instructions') as HTMLTextAreaElement).value).toBe(
      'unsaved draft',
    );
  });
  it('keeps an edited-back draft when older instruction saves complete in order', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    const input = screen.getByLabelText('Generation instructions') as HTMLTextAreaElement;
    state.hold();
    fireEvent.change(input, {target: {value: 'A'}});
    fireEvent.blur(input);
    fireEvent.change(input, {target: {value: 'B'}});
    fireEvent.blur(input);
    fireEvent.change(input, {target: {value: 'A'}});
    await act(async () => {
      state.release();
    });
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url.endsWith('/instructions')).length).toBe(2),
    );
    await act(async () => {
      state.resume();
    });
    await waitFor(() => expect(state.savedInstructions()).toBe('B'));
    await act(async () => {
      state.refresh();
    });
    await waitFor(() => expect(input.value).toBe('A'));
    fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
    await screen.findByRole('heading', {name: 'Beta'});
    expect(state.savedInstructions()).toBe('A');
    expect(
      state.requests.filter((r) => r.url.endsWith('/instructions')).map((r) => r.body.instructions),
    ).toEqual(['A', 'B', 'A']);
  });
  it('saves edits made while navigation is waiting for earlier saves', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    const input = screen.getByLabelText('Generation instructions') as HTMLTextAreaElement;
    state.hold();
    fireEvent.change(input, {target: {value: 'A'}});
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
    fireEvent.change(input, {target: {value: 'B'}});
    await act(async () => {
      state.release();
    });
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url.endsWith('/instructions')).length).toBe(2),
    );
    fireEvent.change(input, {target: {value: 'C'}});
    await act(async () => {
      state.resume();
    });
    await screen.findByRole('heading', {name: 'Beta'});
    expect(state.savedInstructions()).toBe('C');
    expect(
      state.requests.filter((r) => r.url.endsWith('/instructions')).map((r) => r.body.instructions),
    ).toEqual(['A', 'B', 'C']);
  });
  it.each([
    ['Duplicate', true],
    ['Create from', false],
  ])('sends %s with the right reference policy', async (action, include_references) => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Beta'}));
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem');
    expect(items.at(-1)?.textContent).toBe('Move to trash');
    expect(items.at(-1)?.classList.contains('menu-danger')).toBe(true);
    expect(
      (screen.getByRole('menuitem', {name: 'Create variant'}) as HTMLButtonElement).disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole('menuitem', {name: action}));
    fireEvent.change(screen.getByLabelText('Character name'), {target: {value: 'New character'}});
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: action}));
    await screen.findByRole('heading', {name: 'New character'});
    expect(state.requests.find((r) => r.url === '/api/projects/b/duplicate')?.body).toEqual({
      name: 'New character',
      include_references,
    });
  });
  it('creates an independent variant with selected image options', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Beta'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Create variant'}));
    fireEvent.change(screen.getByLabelText('Character name'), {target: {value: 'Winter'}});
    fireEvent.click(screen.getByLabelText('Copy generated images'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {name: 'Create variant'}),
    );
    await screen.findByRole('heading', {name: 'Winter'});
    expect(
      state.requests.find((r) => r.url === '/api/projects/b/independent-variants')?.body,
    ).toEqual({
      name: 'Winter',
      copy_generated: true,
      copy_finished: false,
    });
  });
  it('creates a linked variant without copying image options', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Beta'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Create variant'}));
    fireEvent.change(screen.getByLabelText('Character name'), {target: {value: 'Winter'}});
    fireEvent.click(screen.getByLabelText('Linked variant'));
    expect(screen.queryByLabelText('Copy generated images')).toBeNull();
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {name: 'Create variant'}),
    );
    await screen.findByRole('heading', {name: 'Winter'});
    expect(state.requests.find((r) => r.url === '/api/projects/b/linked-variants')?.body).toEqual({
      name: 'Winter',
    });
  });
  it('trashes the active character, clears its remembered id, and restores it without reopening', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await waitFor(() => expect(localStorage.getItem('character-forge:last-character')).toBe('a'));
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Alpha'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Move to trash'}));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {name: 'Move to trash'}),
    );
    await screen.findByRole('heading', {name: /One character/});
    expect(localStorage.getItem('character-forge:last-character')).toBeNull();
    const afterDelete = state.requests.filter((r) => r.url === '/api/projects').length;
    expect(
      within(screen.getByRole('complementary')).queryByRole('button', {name: 'A Alpha'}),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Trash'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Restore Alpha'}));
    await within(screen.getByRole('region', {name: 'Character Library'})).findByRole('button', {
      name: 'Open Alpha',
    });
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url === '/api/projects').length).toBeGreaterThan(
        afterDelete,
      ),
    );
    expect(localStorage.getItem('character-forge:last-character')).toBeNull();
    expect(screen.getByRole('heading', {name: /One character/})).toBeTruthy();
  });
  it('reconciles an active character trashed in another browser on focus', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await waitFor(() => expect(localStorage.getItem('character-forge:last-character')).toBe('a'));
    state.remoteTrash('a');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await screen.findByRole('heading', {name: /One character/});
    expect(localStorage.getItem('character-forge:last-character')).toBeNull();
  });
  it('waits for the newer refresh when the older list response arrives first', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await waitFor(() =>
      expect(state.requests.some((r) => r.url === '/api/projects/a/open')).toBe(true),
    );
    const listRequestCount = () => state.requests.filter((r) => r.url === '/api/projects').length;
    const before = listRequestCount();
    state.holdList();
    state.remoteRename('a', 'Updated Alpha');
    state.holdList();
    await waitFor(() => expect(listRequestCount()).toBe(before + 2));
    await act(async () => state.releaseList());
    expect(listRequestCount()).toBe(before + 2);
    expect(screen.getByRole('heading', {name: 'Alpha'})).toBeTruthy();
    await act(async () => state.releaseList());
    await screen.findByRole('heading', {name: 'Updated Alpha'});
    expect(listRequestCount()).toBe(before + 2);
  });
  it('does not let an older library refresh undo a newer remote rename and open', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await waitFor(() =>
      expect(state.requests.some((r) => r.url === '/api/projects/a/open')).toBe(true),
    );
    state.holdList();
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url === '/api/projects').length).toBeGreaterThan(2),
    );
    state.remoteRename('b', 'Renamed Beta');
    state.remoteOpen('b', '2026-03-01');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await screen.findByRole('button', {name: 'R Renamed Beta'});
    await act(async () => {
      state.releaseList();
    });
    expect(screen.getByRole('button', {name: 'R Renamed Beta'})).toBeTruthy();
    expect(document.querySelector('.project-list .project-name')?.textContent).toBe('Renamed Beta');
  });
  it('does not let an older character response undo a remote rename', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await waitFor(() =>
      expect(state.requests.some((r) => r.url === '/api/projects/a/open')).toBe(true),
    );
    await state.holdRefresh();
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url === '/api/projects/a').length).toBeGreaterThan(1),
    );
    state.remoteRename('a', 'Remote Alpha');
    state.resumeRefresh();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await screen.findByRole('heading', {name: 'Remote Alpha'});
    await act(async () => {
      state.releaseRefresh();
    });
    expect(screen.getByRole('heading', {name: 'Remote Alpha'})).toBeTruthy();
  });
  it('finishes opening the requested character when a newer refresh overtakes its list request', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    await waitFor(() =>
      expect(state.requests.some((r) => r.url === '/api/projects/a/open')).toBe(true),
    );
    const before = state.requests.filter((r) => r.url === '/api/projects').length;
    state.delayNextList();
    fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url === '/api/projects').length).toBe(before + 1),
    );
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await screen.findByRole('heading', {name: 'Beta'});
    await act(async () => {
      state.releaseList();
    });
    await waitFor(() =>
      expect(state.requests.filter((r) => r.url === '/api/projects/b/open')).toHaveLength(1),
    );
    expect(screen.getByRole('heading', {name: 'Beta'})).toBeTruthy();
  });
  it('keeps focus in the dialog while trash is loading', async () => {
    const state = setup();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    state.holdTrash();
    fireEvent.click(screen.getByRole('button', {name: 'Trash'}));
    const dialog = await screen.findByRole('dialog', {name: 'Trash'});
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document, {key: 'Tab'});
    expect(document.activeElement).toBe(dialog);
    state.releaseTrash();
    await waitFor(() =>
      expect(
        (within(dialog).getByRole('button', {name: 'Close dialog'}) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });
  it('shows deletion failures inside the confirmation dialog', async () => {
    const state = setup();
    state.failDelete();
    render(<App />);
    await screen.findByRole('heading', {name: 'Alpha'});
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Alpha'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Move to trash'}));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Move to trash'}));
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Stop active work first');
    expect(screen.getByRole('heading', {name: 'Alpha'})).toBeTruthy();
  });
});

it('filters and sorts the full library and switches views', async () => {
  setup();
  render(<App />);
  await screen.findByRole('heading', {name: 'Alpha'});
  fireEvent.click(screen.getByRole('button', {name: 'View all'}));
  expect(await screen.findByRole('heading', {name: 'CHARACTER LIBRARY'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: 'bet'}});
  expect(document.querySelectorAll('.full-character-list .project-row')).toHaveLength(1);
  expect(
    within(document.querySelector('.full-character-list') as HTMLElement).getByRole('button', {
      name: 'B Beta',
    }),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: ''}});
  fireEvent.change(screen.getByLabelText('Sort by'), {target: {value: 'name'}});
  expect(document.querySelector('.full-character-list .project-name')?.textContent).toBe('Alpha');
  const view = screen.getByRole('group', {name: 'Library view'});
  const tags = screen.getByRole('button', {name: 'Tags', expanded: false});
  expect(tags.compareDocumentPosition(view) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const grid = within(view).getByRole('button', {name: 'Grid', pressed: true});
  const list = within(view).getByRole('button', {name: 'List', pressed: false});
  fireEvent.click(list);
  expect(document.querySelector('.full-character-list.list')).toBeTruthy();
  expect(list.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(grid);
  expect(document.querySelector('.full-character-list.grid')).toBeTruthy();
});

it('selects characters with per-card checkboxes without a separate selection mode', async () => {
  setup();
  render(<App />);
  await screen.findByRole('heading', {name: 'Alpha'});
  fireEvent.click(screen.getByRole('button', {name: 'View all'}));
  await screen.findByRole('heading', {name: 'CHARACTER LIBRARY'});
  expect(screen.queryByRole('button', {name: 'Select characters'})).toBeNull();
  expect(screen.queryByRole('button', {name: /Review \d+ characters?/})).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', {name: 'Select Alpha'}));
  expect(screen.getByRole('checkbox', {name: 'Select Alpha'})).toHaveProperty('checked', true);
  expect(screen.getByRole('button', {name: 'Review 1 character'})).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', {name: 'Select Alpha'}));
  expect(screen.queryByRole('button', {name: /Review \d+ characters?/})).toBeNull();
});

it('identifies same-name characters in actions and saves the marker on the selected ID', async () => {
  const onMarker = vi.fn().mockResolvedValue(undefined);
  render(
    <CharacterLibrary
      full
      characters={[
        {id: 'one', name: 'Mara', marker: {shapes: ['star'], color: 'rose'}},
        {id: 'two', name: 'Mara', marker: {shapes: ['star', 'moon'], color: 'rose'}},
      ]}
      busy={false}
      onOpen={vi.fn()}
      onAction={vi.fn()}
      onMarker={onMarker}
      loadTrash={vi.fn()}
      onRestore={vi.fn()}
    />,
  );
  const triggers = screen.getAllByRole('button', {name: 'Actions for Mara'});
  expect(triggers.map((button) => button.getAttribute('aria-description'))).toEqual([
    'Rose marker: Star',
    'Rose marker: Star and Moon',
  ]);
  const trigger = triggers[1];
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', {name: 'Move to trash'}));
  expect(
    within(screen.getByRole('dialog')).getByRole('img', {name: 'Rose marker: Star and Moon'}),
  ).toBeTruthy();
  fireEvent.keyDown(document, {key: 'Escape'});
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', {name: 'Choose marker'}));
  fireEvent.click(screen.getByRole('button', {name: 'Triangle'}));
  fireEvent.click(screen.getByRole('button', {name: 'Teal'}));
  fireEvent.click(screen.getByRole('button', {name: 'Save marker'}));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  expect(onMarker).toHaveBeenCalledWith('two', {shape: 'triangle', color: 'teal'});
});

it('orders never-opened characters after opened characters with deterministic ties', () => {
  const characters = [
    {id: 'd', name: 'Zoe'},
    {id: 'c', name: 'Anna'},
    {id: 'b', name: 'Beth', last_opened_at: '2026-01-01'},
    {id: 'a', name: 'Ada', last_opened_at: '2026-01-01'},
  ];
  render(
    <CharacterLibrary
      full
      characters={characters}
      busy={false}
      onOpen={() => {}}
      onAction={async () => {}}
      loadTrash={async () => []}
      onRestore={async () => {}}
    />,
  );
  expect(
    Array.from(
      document.querySelectorAll('.full-character-list .project-name'),
      (node) => node.textContent,
    ),
  ).toEqual(['Ada', 'Beth', 'Anna', 'Zoe']);
});

it('navigates independent variant families and identifies an unavailable source', () => {
  const onOpen = vi.fn();
  render(
    <CharacterLibrary
      full
      characters={[
        {id: 'p', name: 'Mara'},
        {id: 'c', name: 'Winter', variant: {parent_id: 'p', mode: 'independent'}},
        {id: 'g', name: 'Night', variant: {parent_id: 'c', mode: 'independent'}},
        {id: 'o', name: 'Orphan', variant: {parent_id: 'missing', mode: 'independent'}},
      ]}
      busy={false}
      onOpen={onOpen}
      onAction={async () => {}}
      loadTrash={async () => []}
      onRestore={async () => {}}
    />,
  );
  fireEvent.click(screen.getByText('Character families'));
  expect(screen.getByText('Source unavailable in this view')).toBeTruthy();
  const family = document.querySelector('.variant-families') as HTMLElement;
  fireEvent.click(within(family).getByRole('button', {name: 'Night'}));
  expect(onOpen).toHaveBeenCalledWith('g');
  expect(family.querySelectorAll('.variant-branch.independent')).toHaveLength(3);
});

it('shows loading and a retryable error instead of an empty library', async () => {
  let release: (value: any) => void = () => {};
  let calls = 0;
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
      if (url === '/api/projects') {
        calls++;
        if (calls === 1)
          return new Promise((resolve) => {
            release = resolve;
          });
        return {ok: true, json: async () => [{id: 'a', name: 'Alpha'}]};
      }
      const data =
        url === '/api/settings' ? {startup_page: 'home'} : url === '/api/presets' ? {} : [];
      return {ok: true, json: async () => data};
    }),
  );
  render(<App />);
  fireEvent.click(screen.getAllByRole('button', {name: 'View all'})[0]);
  expect((await screen.findByRole('status')).textContent).toContain('Loading characters');
  expect(screen.queryByText('Your character library is empty.')).toBeNull();
  await waitFor(() => expect(calls).toBe(1));
  await act(async () => {
    release({ok: false, json: async () => ({detail: 'Library unavailable'})});
  });
  expect((await screen.findByRole('alert')).textContent).toContain('Library unavailable');
  expect(screen.queryByText('Your character library is empty.')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
  expect(await screen.findByRole('button', {name: 'A Alpha'})).toBeTruthy();
});

it('retries failed trash and cover loads and keeps keyboard focus in the dialog', async () => {
  const loadTrash = vi
    .fn()
    .mockRejectedValueOnce(new Error('Trash unavailable'))
    .mockResolvedValue([{id: 't', name: 'Trashed'}]);
  const loadCovers = vi
    .fn()
    .mockRejectedValueOnce(new Error('Images unavailable'))
    .mockResolvedValue({
      assets: [{id: 'image', name: 'Portrait', role: 'output'}],
      selected_asset_id: null,
      selection_unavailable: false,
    });
  const onCover = vi.fn().mockResolvedValue(undefined);
  render(
    <CharacterLibrary
      full
      characters={[{id: 'a', name: 'Alpha'}]}
      busy={false}
      onOpen={() => {}}
      onAction={async () => {}}
      loadTrash={loadTrash}
      onRestore={async () => {}}
      loadCovers={loadCovers}
      onCover={onCover}
    />,
  );
  const trash = screen.getByRole('button', {name: 'Trash'});
  fireEvent.click(trash);
  let dialog = await screen.findByRole('dialog', {name: 'Trash'});
  expect((await within(dialog).findByRole('alert')).textContent).toContain('Trash unavailable');
  fireEvent.click(within(dialog).getByRole('button', {name: 'Retry'}));
  expect(await within(dialog).findByRole('button', {name: 'Restore Trashed'})).toBeTruthy();
  fireEvent.keyDown(document, {key: 'Escape'});
  await waitFor(() => expect(document.activeElement).toBe(trash));
  const trigger = screen.getByRole('button', {name: 'Actions for Alpha'});
  fireEvent.keyDown(trigger, {key: 'ArrowDown'});
  const menu = screen.getByRole('menu');
  fireEvent.keyDown(menu, {key: 'End'});
  expect(document.activeElement).toBe(screen.getByRole('menuitem', {name: 'Move to trash'}));
  const items = within(menu).getAllByRole('menuitem');
  expect(items.at(-1)?.classList.contains('menu-danger')).toBe(true);
  expect(items.at(-2)?.textContent).toBe('Create variant');
  fireEvent.click(screen.getByRole('menuitem', {name: 'Choose cover'}));
  dialog = await screen.findByRole('dialog', {name: 'Choose a cover for Alpha'});
  expect((await within(dialog).findByRole('alert')).textContent).toContain('Images unavailable');
  fireEvent.click(within(dialog).getByRole('button', {name: 'Retry'}));
  const portrait = await within(dialog).findByRole('button', {
    name: 'Portrait, Generated image, image 1 of 1',
  });
  portrait.focus();
  fireEvent.keyDown(document, {key: 'Tab'});
  expect(document.activeElement).toBe(within(dialog).getByRole('button', {name: 'Close dialog'}));
  fireEvent.click(portrait);
  await waitFor(() => expect(onCover).toHaveBeenCalledWith('a', 'image'));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('searches and switches views with a large collection', () => {
  const many = Array.from({length: 300}, (_, i) => ({
    id: String(i),
    name: `Character ${String(i).padStart(3, '0')}`,
  }));
  const onOpen = vi.fn();
  render(
    <CharacterLibrary
      full
      characters={many}
      busy={false}
      onOpen={onOpen}
      onAction={async () => {}}
      loadTrash={async () => []}
      onRestore={async () => {}}
    />,
  );
  expect(document.querySelectorAll('.full-character-list .project-row')).toHaveLength(300);
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: 'character 299'}});
  expect(document.querySelectorAll('.full-character-list .project-row')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', {name: 'List'}));
  fireEvent.click(screen.getByRole('button', {name: 'C Character 299'}));
  expect(onOpen).toHaveBeenCalledWith('299');
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: 'no match'}});
  expect(screen.getByText('No characters match your search.')).toBeTruthy();
});

it('identifies cover choices and announces the saved selection, including unavailable fallback', async () => {
  let options = {
    assets: [
      {id: 'a', name: 'image.png', role: 'character'},
      {id: 'b', name: 'image.png', role: 'output'},
    ],
    selected_asset_id: 'b' as string | null,
    selection_unavailable: false,
  };
  const loadCovers = vi.fn(async () => options),
    onCover = vi.fn(async (_id: string, asset: string | null) => {
      options = {...options, selected_asset_id: asset, selection_unavailable: false};
    });
  render(
    <CharacterLibrary
      full
      characters={[{id: 'p', name: 'Hero'}]}
      busy={false}
      onOpen={() => {}}
      onAction={async () => {}}
      loadTrash={async () => []}
      onRestore={async () => {}}
      loadCovers={loadCovers}
      onCover={onCover}
    />,
  );
  async function open() {
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Hero'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Choose cover'}));
    return screen.findByRole('dialog', {name: 'Choose a cover for Hero'});
  }
  let dialog = await open();
  const reference = await within(dialog).findByRole('button', {
    name: 'image.png, Character reference, image 1 of 2',
  });
  const generated = within(dialog).getByRole('button', {
    name: 'image.png, Generated image, image 2 of 2',
  });
  expect(reference.getAttribute('aria-pressed')).toBe('false');
  expect(generated.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(dialog).getByRole('button', {name: 'Automatic'}));
  await waitFor(() => expect(onCover).toHaveBeenCalledWith('p', null));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  dialog = await open();
  await waitFor(() =>
    expect(
      within(dialog).getByRole('button', {name: 'Automatic'}).getAttribute('aria-pressed'),
    ).toBe('true'),
  );
  fireEvent.keyDown(document, {key: 'Escape'});
  options = {...options, selected_asset_id: 'missing', selection_unavailable: true};
  dialog = await open();
  expect(await within(dialog).findByText(/selected cover is unavailable/i)).toBeTruthy();
  expect(within(dialog).getByRole('button', {name: 'Automatic'}).getAttribute('aria-pressed')).toBe(
    'false',
  );
});

it('provides an accessible toggle for recent characters', () => {
  render(
    <CharacterLibrary
      characters={[{id: 'a', name: 'Alpha', last_opened_at: '2026-01-01'}]}
      busy={false}
      onOpen={() => {}}
      onAction={async () => {}}
      loadTrash={async () => []}
      onRestore={async () => {}}
    />,
  );
  const toggle = screen.getByRole('button', {name: 'Show recent character (1)', hidden: true});
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(toggle.getAttribute('aria-controls')).toBe(document.querySelector('.project-list')?.id);
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});

it('labels the home gallery and keeps a single accessible trash entry across navigation', async () => {
  setup();
  render(<App />);
  await screen.findByRole('heading', {name: 'Alpha'});
  expect(
    within(screen.getByRole('complementary')).getByRole('button', {name: 'Trash'}),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
  const gallery = screen.getByRole('region', {name: 'Character Library'});
  expect(within(gallery).getByRole('heading', {name: 'Character Library'})).toBeTruthy();
  expect(within(gallery).getByRole('button', {name: 'Open Alpha'})).toBeTruthy();
  fireEvent.click(within(gallery).getByRole('button', {name: 'View all'}));
  const main = screen.getByRole('main');
  const trash = within(main).getByRole('button', {name: 'Trash'});
  expect(trash.querySelector('svg')).toBeTruthy();
  const view = within(main).getByRole('group', {name: 'Library view'});
  expect(trash.closest('.library-view-controls')?.contains(view)).toBe(true);
  for (const button of within(view).getAllByRole('button')) {
    expect(button.querySelector('svg')).toBeTruthy();
    expect(button.textContent).toBe('');
  }
  expect(screen.getAllByRole('button', {name: 'Trash'})).toHaveLength(1);
  expect(
    within(screen.getByRole('complementary')).queryByRole('button', {name: 'Trash'}),
  ).toBeNull();
  fireEvent.click(trash);
  const dialog = await screen.findByRole('dialog', {name: 'Trash'});
  await waitFor(() =>
    expect(
      (within(dialog).getByRole('button', {name: 'Close dialog'}) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.keyDown(document, {key: 'Escape'});
  await waitFor(() => expect(document.activeElement).toBe(trash));
  fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
  expect(screen.getAllByRole('button', {name: 'Trash'})).toHaveLength(1);
  expect(
    within(screen.getByRole('complementary')).getByRole('button', {name: 'Trash'}),
  ).toBeTruthy();
});

it('updates recently edited ordering immediately after renaming a character', async () => {
  const characters = [
    {id: 'a', name: 'Alpha', last_edited_at: '2026-01-01', last_opened_at: '2026-01-02'},
    {id: 'b', name: 'Beta', last_edited_at: '2026-01-02', last_opened_at: '2026-01-01'},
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
      const method = opts.method || 'GET',
        body = opts.body ? JSON.parse(opts.body) : null;
      if (url === '/api/settings') return {ok: true, json: async () => ({startup_page: 'home'})};
      if (url === '/api/presets') return {ok: true, json: async () => ({})};
      if (url === '/api/projects') return {ok: true, json: async () => structuredClone(characters)};
      if (url.endsWith('/name') && method === 'PATCH') {
        const id = url.split('/')[3],
          item = characters.find((c) => c.id === id)!;
        item.name = body.name;
        item.last_edited_at = '2026-01-03';
        return {ok: true, json: async () => ({...item})};
      }
      return {ok: true, json: async () => []};
    }),
  );
  render(<App />);
  fireEvent.click(
    within(screen.getByRole('region', {name: 'Character Library'})).getByRole('button', {
      name: 'View all',
    }),
  );
  await screen.findByRole('heading', {name: 'CHARACTER LIBRARY'});
  fireEvent.change(screen.getByLabelText('Sort by'), {target: {value: 'edited'}});
  expect(
    Array.from(
      document.querySelectorAll('.full-character-list .project-name'),
      (n) => n.textContent,
    ),
  ).toEqual(['Beta', 'Alpha']);
  fireEvent.click(
    within(document.querySelector('.full-character-list') as HTMLElement).getByRole('button', {
      name: 'Actions for Alpha',
    }),
  );
  fireEvent.click(screen.getByRole('menuitem', {name: 'Rename'}));
  fireEvent.change(screen.getByLabelText('Character name'), {target: {value: 'Alpha Edited'}});
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Rename'}));
  await waitFor(() =>
    expect(
      Array.from(
        document.querySelectorAll('.full-character-list .project-name'),
        (n) => n.textContent,
      ),
    ).toEqual(['Alpha Edited', 'Beta']),
  );
});

it('preserves focus refresh updates and last_opened_at when focus occurs while POST /open is pending', async () => {
  const characters = [
    {id: 'a', name: 'Alpha', last_opened_at: '2026-01-01'},
    {id: 'b', name: 'Beta', last_opened_at: '2026-01-02'},
  ];
  let releaseOpen: (() => void) | null = null;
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
      const method = opts.method || 'GET';
      if (url === '/api/settings') return {ok: true, json: async () => ({startup_page: 'home'})};
      if (url === '/api/presets') return {ok: true, json: async () => ({})};
      if (url === '/api/projects') return {ok: true, json: async () => structuredClone(characters)};
      if (url === '/api/projects/a/open' && method === 'POST') {
        await new Promise<void>((resolve) => {
          releaseOpen = resolve;
        });
        characters[0].last_opened_at = '2026-01-05';
        return {ok: true, json: async () => ({...characters[0]})};
      }
      if (url === '/api/projects/a')
        return {
          ok: true,
          json: async () => ({...characters[0], instructions: '', cards: [], assets: [], runs: []}),
        };
      return {ok: true, json: async () => []};
    }),
  );
  render(<App />);
  fireEvent.click(await screen.findByRole('button', {name: 'Open Alpha'}));
  await waitFor(() => expect(releaseOpen).not.toBeNull());
  characters[1].name = 'Beta Remote';
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  await act(async () => {
    releaseOpen?.();
  });
  await screen.findByRole('button', {name: 'B Beta Remote'});
  expect(
    Array.from(document.querySelectorAll('.project-list .project-name'), (n) => n.textContent),
  ).toEqual(['Alpha', 'Beta Remote']);
});

it('guards initialization against newer refreshes without leaving the library stuck loading', async () => {
  let characters = [{id: 'a', name: 'Alpha', last_opened_at: '2026-01-01'}];
  let releaseInitList: (() => void) | null = null,
    initCalls = 0;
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
      if (url === '/api/settings') return {ok: true, json: async () => ({startup_page: 'home'})};
      if (url === '/api/presets') return {ok: true, json: async () => ({})};
      if (url === '/api/projects') {
        initCalls++;
        if (initCalls === 1) {
          const snapshot = structuredClone(characters);
          await new Promise<void>((resolve) => {
            releaseInitList = resolve;
          });
          return {ok: true, json: async () => snapshot};
        }
        return {ok: true, json: async () => structuredClone(characters)};
      }
      return {ok: true, json: async () => []};
    }),
  );
  render(<App />);
  fireEvent.click(
    within(screen.getByRole('region', {name: 'Character Library'})).getByRole('button', {
      name: 'View all',
    }),
  );
  await waitFor(() => expect(releaseInitList).not.toBeNull());
  characters = [{id: 'a', name: 'Alpha Newer', last_opened_at: '2026-01-01'}];
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  await within(document.querySelector('.full-character-list') as HTMLElement).findByRole('button', {
    name: 'A Alpha Newer',
  });
  await act(async () => {
    releaseInitList?.();
  });
  await waitFor(() => expect(screen.queryByText('Loading characters…')).toBeNull());
  expect(
    within(document.querySelector('.full-character-list') as HTMLElement).getByRole('button', {
      name: 'A Alpha Newer',
    }),
  ).toBeTruthy();
});

it('cancels pending startup navigation when home gallery View all is clicked during initialization', async () => {
  let releaseInit: (() => void) | null = null;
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
      if (url === '/api/settings')
        return {ok: true, json: async () => ({startup_page: 'last_opened'})};
      if (url === '/api/presets') return {ok: true, json: async () => ({})};
      if (url === '/api/projects') {
        await new Promise<void>((resolve) => {
          releaseInit = resolve;
        });
        return {
          ok: true,
          json: async () => [{id: 'a', name: 'Alpha', last_opened_at: '2026-01-01'}],
        };
      }
      if (url === '/api/projects/a')
        return {
          ok: true,
          json: async () => ({
            id: 'a',
            name: 'Alpha',
            instructions: '',
            cards: [],
            assets: [],
            runs: [],
          }),
        };
      return {ok: true, json: async () => []};
    }),
  );
  render(<App />);
  fireEvent.click(
    within(screen.getByRole('region', {name: 'Character Library'})).getByRole('button', {
      name: 'View all',
    }),
  );
  await waitFor(() => expect(releaseInit).not.toBeNull());
  await act(async () => {
    releaseInit?.();
  });
  expect(await screen.findByRole('heading', {name: 'CHARACTER LIBRARY'})).toBeTruthy();
  expect(screen.queryByRole('heading', {name: 'Alpha'})).toBeNull();
});

it('expands a collapsed home sidebar when showing recent characters and resets when collapsed', async () => {
  setup();
  render(<App />);
  await screen.findByRole('heading', {name: 'Alpha'});
  fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
  const aside = screen.getByRole('complementary');
  const recent = within(aside).getByRole('button', {
    name: 'Show recent characters (2)',
    hidden: true,
  });
  expect(
    within(aside).getByRole('button', {name: 'Expand sidebar'}).getAttribute('aria-expanded'),
  ).toBe('false');
  fireEvent.click(recent);
  expect(
    within(aside).getByRole('button', {name: 'Collapse sidebar'}).getAttribute('aria-expanded'),
  ).toBe('true');
  expect(recent.getAttribute('aria-expanded')).toBe('true');
  expect(within(aside).getByRole('button', {name: 'A Alpha'})).toBeTruthy();
  fireEvent.click(within(aside).getByRole('button', {name: 'Collapse sidebar'}));
  await waitFor(() => expect(recent.getAttribute('aria-expanded')).toBe('false'));
  expect(within(aside).queryByRole('button', {name: 'A Alpha'})).toBeNull();
});

it('intersects character tags with search and keeps filters across views', async () => {
  const tags = [
    {id: 'one', name: 'healer', members: ['a', 'b'], trashed: 0},
    {id: 'two', name: 'mage', members: ['b'], trashed: 0},
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ok: true, json: async () => ({version: 'v', tags})}),
  );
  render(
    <CharacterLibrary
      full
      characters={[
        {id: 'a', name: 'Alpha'},
        {id: 'b', name: 'Beta', display_name: 'Bee'},
        {id: 'c', name: 'Gamma'},
      ]}
      busy={false}
      onAction={vi.fn()}
      onOpen={vi.fn()}
      loadTrash={vi.fn()}
      onRestore={vi.fn()}
    />,
  );
  const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
  const rows = () =>
    Array.from(document.querySelectorAll('.project')).map((el) => el.getAttribute('title'));
  expect(screen.queryByRole('button', {name: 'Clear tags'})).toBeNull();
  click('Tags');
  await screen.findByRole('button', {name: 'healer'});
  click('healer');
  click('mage');
  const checkIdentity = () => {
    const character = screen.getByRole('button', {name: /Bee.*Beta.*healer.*mage/});
    expect(character.getAttribute('title')).toBe('Beta');
  };
  checkIdentity();
  click('List');
  checkIdentity();
  expect(rows()).toEqual(['Beta']);
  const mode = screen.getByLabelText('Filter by character tags');
  fireEvent.change(mode, {target: {value: 'any'}});
  expect(rows()).toEqual(['Alpha', 'Beta']);
  fireEvent.change(mode, {target: {value: 'none'}});
  expect(rows()).toEqual(['Gamma']);
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: 'alp'}});
  expect(rows()).toEqual([]);
  click('Tags');
  expect(screen.getByText('Untagged')).toBeTruthy();
  click('Clear tags');
  expect(screen.queryByRole('button', {name: 'Clear tags'})).toBeNull();
  expect(rows()).toEqual(['Alpha']);
});

it('retains staged tags for retry and discards them on cancel', async () => {
  const fetch = vi.fn().mockResolvedValue({ok: true, json: async () => ({version: 'v', tags: []})});
  vi.stubGlobal('fetch', fetch);
  render(
    <CharacterLibrary
      full
      characters={[{id: 'a', name: 'Alpha'}]}
      busy={false}
      onAction={vi.fn()}
      onOpen={vi.fn()}
      loadTrash={vi.fn()}
      onRestore={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Tags'}));
  await screen.findByLabelText('Filter by character tags');
  function edit() {
    fireEvent.click(screen.getByRole('button', {name: 'Actions for Alpha'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Edit character tags'}));
  }
  edit();
  fireEvent.change(screen.getByLabelText('Find or create a tag'), {target: {value: ' Healer '}});
  fireEvent.click(screen.getByRole('button', {name: 'Add healer'}));
  fetch.mockRejectedValueOnce(new TypeError());
  fireEvent.click(screen.getByRole('button', {name: 'Save tags'}));
  await screen.findByRole('alert');
  expect((screen.getByRole('checkbox', {name: 'healer'}) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
  edit();
  expect(screen.queryByRole('checkbox', {name: 'healer'})).toBeNull();
});

it('reports and clears only selections hidden by search or folder changes', () => {
  const characters = [
    {id: 'a', name: 'Alpha'},
    {id: 'b', name: 'Beta'},
    {id: 'c', name: 'Gamma'},
  ];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok: true, json: async () => ({tags: []})}));
  const props = {
    full: true,
    characters,
    busy: false,
    onAction: vi.fn(),
    onOpen: vi.fn(),
    loadTrash: vi.fn(),
    onRestore: vi.fn(),
    onBulkTrashDone: vi.fn(),
  };
  const {rerender} = render(<CharacterLibrary {...props} />);
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    fireEvent.click(screen.getByRole('checkbox', {name: 'Select ' + name}));
  }
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: 'Alpha'}});
  expect(screen.getByRole('status', {name: 'Character selection'}).textContent).toContain(
    '3 selected · 2 hidden by filters',
  );
  fireEvent.click(screen.getByRole('button', {name: 'Clear hidden selections'}));
  expect(screen.getByRole('button', {name: 'Review 1 character'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search characters'), {target: {value: ''}});
  expect((screen.getByRole('checkbox', {name: 'Select Alpha'}) as HTMLInputElement).checked).toBe(
    true,
  );
  expect((screen.getByRole('checkbox', {name: 'Select Beta'}) as HTMLInputElement).checked).toBe(
    false,
  );
  rerender(<CharacterLibrary {...props} characters={characters.slice(1)} folderFiltered />);
  expect(screen.getByRole('status', {name: 'Character selection'}).textContent).toContain(
    '1 hidden by filters',
  );
  fireEvent.click(screen.getByRole('button', {name: 'Clear hidden selections'}));
  expect(screen.queryByRole('button', {name: /^Review /})).toBeNull();
});
