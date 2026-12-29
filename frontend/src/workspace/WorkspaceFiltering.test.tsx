// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {App} from '../main';
import {matches, rule} from '../features/assets/ImageTags';
import {
  hasTagFilter,
  initialTagFilter,
  matchesTagFilter,
  WorkspaceTagFilter,
} from './WorkspaceTagFilter';
import {matchesSearch} from './WorkspaceSearch';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

it('keeps gallery tag management in the toolbar before and during image selection', async () => {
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
                  runs: [],
                  assets: [{id: 'a', name: 'Image', role: 'output', image_tag_ids: []}],
                }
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  const boardTrigger = screen.getByRole('button', {name: 'Manage tags'});
  boardTrigger.focus();
  fireEvent.click(boardTrigger);
  const boardDialog = await screen.findByRole('dialog', {name: 'Manage tags'});
  const cardsTab = within(boardDialog).getByRole('tab', {name: 'Cards', selected: true});
  cardsTab.focus();
  fireEvent.keyDown(cardsTab, {key: 'ArrowLeft'});
  const imagesTab = within(boardDialog).getByRole('tab', {name: 'Images', selected: true});
  expect(document.activeElement).toBe(imagesTab);
  fireEvent.keyDown(imagesTab, {key: 'Escape'});
  expect(document.activeElement).toBe(boardTrigger);
  fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
  const trigger = await screen.findByRole('button', {name: 'Manage tags'});
  expect(trigger.textContent).toBe('Tags');
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', {name: 'Manage tags'});
  expect(within(dialog).getByRole('tab', {name: 'Images', selected: true})).toBeTruthy();
  fireEvent.keyDown(dialog, {key: 'Escape'});
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(await screen.findByLabelText('Select Image'));
  fireEvent.click(screen.getByRole('button', {name: 'Tag selected (1)'}));
  expect(screen.getByRole('dialog', {name: 'Tag selected images'})).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('dialog', {name: 'Tag selected images'}), {key: 'Escape'});
  fireEvent.click(trigger);
  expect(
    within(await screen.findByRole('dialog', {name: 'Manage tags'})).getByLabelText('New tag'),
  ).toBeTruthy();
});

it('ignores incomplete Boolean rules without changing completed OR or NOT conditions', () => {
  const red = {...rule(), tag: 'red'};
  const incomplete = rule();
  expect(matches({...rule('or'), children: [red, incomplete]}, ['blue'])).toBe(false);
  expect(matches({...rule('or'), children: [red, incomplete]}, ['red'])).toBe(true);
  expect(matches({...rule('not'), children: [incomplete]}, ['red'])).toBe(true);
  expect(hasTagFilter({...initialTagFilter(), advanced: true})).toBe(false);
});

it('matches Unicode case-folded tags consistently for search and filters', () => {
  expect(matchesSearch('Example', ['Straße'], 'STRASSE', 'tag')).toBe(true);
  expect(
    matchesTagFilter(['Straße'], {...initialTagFilter(), selected: ['strasse']}, '', 'name'),
  ).toBe(true);
  expect(matchesSearch('Example', ['ı'], 'i', 'tag')).toBe(false);
  expect(matchesSearch('Example', ['ς'], 'σ', 'tag')).toBe(true);
});

it('keeps a removed catalog tag visible so an active filter can be cleared', () => {
  function Filter({tags}: {tags: string[]}) {
    const [value, setValue] = React.useState(initialTagFilter);
    return (
      <WorkspaceTagFilter
        tags={tags}
        value={value}
        onChange={setValue}
        enabled
        query=""
        fields="name"
        onAdvancedEnable={() => true}
      />
    );
  }
  const {rerender} = render(<Filter tags={['red']} />);
  fireEvent.click(screen.getByLabelText('red'));
  rerender(<Filter tags={[]} />);
  expect((screen.getByLabelText('red') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText('red'));
  expect(screen.queryByLabelText('red')).toBeNull();
});

it('shows a removed tag in an existing advanced rule', () => {
  const value = {...initialTagFilter(), advanced: true, expression: {...rule(), tag: 'red'}};
  render(
    <WorkspaceTagFilter
      tags={[]}
      value={value}
      onChange={() => {}}
      enabled
      query=""
      fields="name"
      onAdvancedEnable={() => true}
    />,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Advanced'}));
  expect((screen.getByLabelText('Tag') as HTMLSelectElement).value).toBe('red');
});

it('shows saved-card search results when the template catalog fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/card-templates')
        return {ok: false, json: async () => ({detail: 'Unavailable'})};
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
              : url === '/api/saved-cards'
                ? [
                    {
                      id: 's',
                      card: {title: 'Example saved card', tags: [], prompt: '', provider: 'openai'},
                    },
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'example'}});
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  expect(await screen.findByRole('button', {name: 'Example saved card'})).toBeTruthy();
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('reports a catalog failure in the current-section filter popover', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/saved-cards?include_archived=true')
        return {ok: false, json: async () => ({detail: 'Unavailable'})};
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  expect(await screen.findByRole('alert')).toBeTruthy();
});

it('reports malformed image-tag catalog entries instead of crashing the filter', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
              : url === '/api/image-tags'
                ? [{id: 'bad', name: null}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('heading', {name: 'Hero'})).toBeTruthy();
});

it('reports malformed saved-card catalog entries instead of crashing search', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
              : url === '/api/saved-cards'
                ? [{id: 's', card: {title: null, tags: []}}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'card'}});
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('heading', {name: 'Hero'})).toBeTruthy();
});

it('offers tags that occur only on archived character cards', async () => {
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
                  runs: [],
                  assets: [],
                  archived_cards: [{id: 'a', title: 'Archived', tags: ['old-only']}],
                }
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  expect(await screen.findByLabelText('old-only')).toBeTruthy();
});

it('offers tags that occur only on archived saved cards', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
              : url === '/api/saved-cards?include_archived=true'
                ? [{id: 's', archived: true, card: {title: 'Archived', tags: ['old-saved']}}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  expect(await screen.findByLabelText('old-saved')).toBeTruthy();
  expect(
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/saved-cards')),
  ).toHaveLength(1);
});

it('refreshes saved-card tag options after the workspace is refreshed', async () => {
  let savedTag = 'before';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [{id: 'p', name: 'Hero'}]
            : url === '/api/projects/p'
              ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
              : url.startsWith('/api/saved-cards')
                ? [{id: 's', card: {title: 'Saved', tags: [savedTag]}}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  await screen.findByLabelText('before');
  savedTag = 'after';
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(await screen.findByLabelText('after')).toBeTruthy();
});

it('refreshes cross-section tag search after renaming a tag in global image management', async () => {
  let tagName = 'old';
  vi.spyOn(window, 'prompt').mockReturnValue('new');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: {method?: string}) => {
      if (url === '/api/image-tags/t' && options?.method === 'PATCH') tagName = 'new';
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
                  cards: [
                    {
                      id: 'c',
                      title: 'Old card',
                      tags: ['old'],
                      prompt: '',
                      provider: 'openai',
                      parameters: {},
                      workflow_id: null,
                      parent_id: null,
                    },
                  ],
                  runs: [],
                  assets: [{id: 'a', name: 'Image', role: 'output', image_tag_ids: ['t']}],
                }
              : url === '/api/image-tags'
                ? [{id: 't', name: tagName, count: 1}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  fireEvent.click(await screen.findByLabelText('old'));
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  expect(screen.getByRole('group', {name: 'Active filters'}).textContent).toContain('old');
  expect(screen.getByRole('button', {name: 'Clear filters'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Searching names only; switch to tags'}));
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'new'}});
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  fireEvent.click(screen.getByRole('button', {name: 'Search all images'}));
  fireEvent.click(await screen.findByRole('button', {name: 'Manage tags'}));
  fireEvent.click(await screen.findByRole('button', {name: 'Rename'}));
  await waitFor(() => expect(tagName).toBe('new'));
  fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
  fireEvent.click(screen.getByRole('button', {name: 'Close image search'}));
  expect(await screen.findByRole('button', {name: 'Image'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  expect(((await screen.findByLabelText('new')) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: ''}});
  expect(await screen.findByRole('button', {name: 'Old card'})).toBeTruthy();
  vi.restoreAllMocks();
});

it('keeps catalog results when a run event refreshes the project', async () => {
  let onmessage: (() => void) | undefined;
  const fetchMock = vi.fn(async (url: string) => {
    const data =
      url === '/api/settings'
        ? {open_character_on_startup: true}
        : url === '/api/projects'
          ? [{id: 'p', name: 'Hero'}]
          : url === '/api/projects/p'
            ? {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: []}
            : url === '/api/saved-cards'
              ? [{id: 's', card: {title: 'Example saved card', tags: []}}]
              : url === '/api/presets'
                ? {}
                : [];
    return {ok: true, json: async () => data};
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'EventSource',
    class {
      set onmessage(handler: () => void) {
        onmessage = handler;
      }
      close() {}
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'example'}});
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  await screen.findByRole('button', {name: 'Example saved card'});
  const requests = fetchMock.mock.calls.filter(([url]) => url === '/api/saved-cards').length;
  expect(onmessage).toBeTypeOf('function');
  await act(async () => {
    onmessage?.();
  });
  expect(screen.getByRole('button', {name: 'Example saved card'})).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([url]) => url === '/api/saved-cards')).toHaveLength(requests);
});

it('refreshes gallery tag names after a global rename', async () => {
  let tagName = 'old';
  vi.spyOn(window, 'prompt').mockReturnValue('new');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: {method?: string}) => {
      if (url === '/api/image-tags/t' && options?.method === 'PATCH') tagName = 'new';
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
                  runs: [],
                  assets: [{id: 'a', name: 'Image', role: 'output', image_tag_ids: ['t']}],
                }
              : url === '/api/image-tags'
                ? [{id: 't', name: tagName, count: 1}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Asset gallery 1'}));
  await screen.findByLabelText('Select Image');
  fireEvent.click(screen.getByRole('button', {name: 'Searching names only; switch to tags'}));
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'new'}});
  fireEvent.click(screen.getByRole('button', {name: 'Search all images'}));
  fireEvent.click(
    within(screen.getByRole('dialog', {name: 'Search all images'})).getByRole('button', {
      name: 'Manage tags',
    }),
  );
  fireEvent.click(await screen.findByRole('button', {name: 'Rename'}));
  await waitFor(() => expect(tagName).toBe('new'));
  fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
  fireEvent.click(screen.getByRole('button', {name: 'Close image search'}));
  expect(await screen.findByLabelText('Select Image')).toBeTruthy();
  vi.restoreAllMocks();
});

it('explains an empty saved-card list caused by a tag filter without a search query', async () => {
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
                  cards: [
                    {
                      id: 'a',
                      title: 'Red',
                      tags: ['red'],
                      prompt: '',
                      provider: 'openai',
                      parameters: {},
                      workflow_id: null,
                      parent_id: null,
                    },
                  ],
                  runs: [],
                  assets: [],
                }
              : url === '/api/saved-cards'
                ? [{id: 's', card: {title: 'Blue', tags: ['blue'], prompt: '', provider: 'openai'}}]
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
    },
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  fireEvent.click(screen.getByLabelText('red'));
  fireEvent.click(screen.getByLabelText('Untagged images only'));
  expect(screen.getByText('No results match your search.')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Untagged images only'));
  fireEvent.click(screen.getByRole('button', {name: /Saved cards/}));
  expect(await screen.findByText('No results match your search.')).toBeTruthy();
});

it('clears character-specific filters when switching directly to another character', async () => {
  const project = (id: string, name: string, title: string, tags: string[]) => ({
    id,
    name,
    instructions: '',
    runs: [],
    assets: [],
    cards: [
      {
        id: id + '-card',
        title,
        tags,
        prompt: '',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
    ],
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const data =
        url === '/api/settings'
          ? {open_character_on_startup: true}
          : url === '/api/projects'
            ? [
                {id: 'a', name: 'Alpha', last_opened_at: '2026-01-02'},
                {id: 'b', name: 'Beta', last_opened_at: '2026-01-01'},
              ]
            : url === '/api/projects/a/open'
              ? {id: 'a', name: 'Alpha', last_opened_at: '2026-01-02'}
              : url === '/api/projects/b/open'
                ? {id: 'b', name: 'Beta', last_opened_at: '2026-01-01'}
                : url === '/api/projects/a'
                  ? project('a', 'Alpha', 'Red card', ['red'])
                  : url === '/api/projects/b'
                    ? project('b', 'Beta', 'Blue card', ['blue'])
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
  await screen.findByRole('heading', {name: 'Alpha'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  fireEvent.click(await screen.findByLabelText('red'));
  fireEvent.click(screen.getByRole('button', {name: 'B Beta'}));
  expect(await screen.findByRole('heading', {name: 'Blue card'})).toBeTruthy();
});

it('does not classify tagged images as untagged while the tag catalog is pending or unavailable', async () => {
  let rejectCatalog!: (error: Error) => void;
  const catalog = new Promise<never>((_, reject) => {
    rejectCatalog = reject;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/image-tags') return catalog;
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
                  runs: [],
                  assets: [
                    {
                      id: 'a',
                      name: 'Tagged image',
                      role: 'source',
                      path: '',
                      image_tag_ids: ['tag-id'],
                    },
                    {id: 'b', name: 'Untagged image', role: 'source', path: '', image_tag_ids: []},
                  ],
                }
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
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
  await screen.findByRole('heading', {name: 'Tagged image'});
  fireEvent.click(screen.getByRole('button', {name: 'Filter search results'}));
  fireEvent.click(screen.getByLabelText('Untagged images only'));
  expect(screen.queryByRole('heading', {name: 'Tagged image'})).toBeNull();
  expect(screen.getByRole('heading', {name: 'Untagged image'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  await screen.findByRole('button', {name: 'Untagged image'});
  expect(screen.queryByRole('button', {name: 'Tagged image'})).toBeNull();
  rejectCatalog(new Error('unavailable'));
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.queryByRole('button', {name: 'Tagged image'})).toBeNull();
});

it('switches segmented match mode and resets advanced rules in WorkspaceTagFilter', () => {
  function Harness() {
    const [value, setValue] = React.useState(initialTagFilter);
    return (
      <WorkspaceTagFilter
        tags={['Winter', 'Portrait']}
        value={value}
        onChange={setValue}
        enabled
        query=""
        fields="name"
        onAdvancedEnable={() => true}
      />
    );
  }
  render(<Harness />);
  expect((screen.getByRole('radio', {name: 'All'}) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('radio', {name: 'Any'}));
  expect((screen.getByRole('radio', {name: 'Any'}) as HTMLInputElement).checked).toBe(true);

  fireEvent.click(screen.getByRole('button', {name: 'Advanced'}));
  const dialog = screen.getByRole('dialog', {name: 'Advanced'});
  fireEvent.click(within(dialog).getByLabelText('Enable advanced search'));
  fireEvent.change(within(dialog).getByLabelText('Tag'), {target: {value: 'winter'}});
  expect(
    (within(dialog).getByLabelText('Enable advanced search') as HTMLInputElement).checked,
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', {name: 'Reset rules'}));
  expect(
    (within(dialog).getByLabelText('Enable advanced search') as HTMLInputElement).checked,
  ).toBe(false);
  expect((within(dialog).getByLabelText('Tag') as HTMLSelectElement).value).toBe('');
});
