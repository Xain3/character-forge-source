// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '../../i18n/i18n';
import {ImageTags, ManageTagsDialog} from './ImageTags';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('selects and deselects visible images without clearing hidden selections', async () => {
  const request = vi.fn(async () => []);
  const assets = [
    {id: 'one', name: 'One', role: 'source'},
    {id: 'two', name: 'Two', role: 'source'},
  ];
  const view = (query: string) => (
    <ImageTags request={request} projectId="x" projectAssets={assets} searchQuery={query}>
      {(ids, select, _clear, _tagAction, _bulk, toggle, allSelected) => (
        <>
          <button onClick={() => toggle([...ids])}>
            {allSelected([...ids]) ? 'Deselect' : 'Select'}
          </button>
          {[...ids].map((id) => (
            <React.Fragment key={id}>{select(id, id)}</React.Fragment>
          ))}
        </>
      )}
    </ImageTags>
  );
  const {rerender} = render(view(''));
  await waitFor(() => expect(request).toHaveBeenCalled());
  fireEvent.click(screen.getByLabelText('Select one'));
  rerender(view('Two'));
  fireEvent.click(screen.getByRole('button', {name: 'Select'}));
  fireEvent.click(screen.getByRole('button', {name: 'Deselect'}));
  rerender(view(''));
  expect((screen.getByLabelText('Select one') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText('Select two') as HTMLInputElement).checked).toBe(false);
});

it('offers gallery bulk actions for visible selections and preserves them after failed deletion', async () => {
  const request = vi.fn(async (path: string, method?: string) => {
    if (path === '/image-tags') return [{id: 'p', name: 'portrait', count: 0}];
    if (method === 'POST' && path.includes('batch-delete')) throw new Error('Image is in use');
    return {};
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(
    <ImageTags
      request={request}
      projectId="x"
      projectAssets={[
        {id: 'one', name: 'One', role: 'source'},
        {id: 'two', name: 'Two', role: 'output'},
      ]}
    >
      {(ids, select, _clear, _tagAction, bulk) => (
        <>
          {bulk(async () => {})}
          {Array.from(ids).map((id) => (
            <React.Fragment key={id}>{select(id, id)}</React.Fragment>
          ))}
        </>
      )}
    </ImageTags>,
  );
  expect(screen.queryByRole('button', {name: 'Tag selected'})).toBeNull();
  fireEvent.click(screen.getByLabelText('Select one'));
  const menu = screen.getByRole('button', {name: 'Selected image actions'});
  fireEvent.click(menu);
  expect(screen.getByRole('menuitem', {name: 'Download selected as…'})).toBeTruthy();
  fireEvent.keyDown(document, {key: 'Escape'});
  expect(document.activeElement).toBe(menu);
  fireEvent.click(screen.getByRole('button', {name: 'Tag selected (1)'}));
  const dialog = screen.getByRole('dialog', {name: 'Tag selected images'});
  await within(dialog).findByRole('option', {name: 'portrait'});
  fireEvent.change(within(dialog).getByLabelText('Tag'), {target: {value: 'p'}});
  fireEvent.click(within(dialog).getByRole('button', {name: 'Remove'}));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/image-tags/batch', 'POST', {
      asset_ids: ['one'],
      tag_id: 'p',
      action: 'remove',
    }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByLabelText('Select two'));
  fireEvent.click(menu);
  fireEvent.click(screen.getByRole('menuitem', {name: 'Delete selected'}));
  expect((await screen.findByRole('alert')).textContent).toContain('Image is in use');
  expect((screen.getByLabelText('Select two') as HTMLInputElement).checked).toBe(true);
});
it('keeps the newest catalog and assets when an older load finishes later', async () => {
  let releaseOld!: (value: unknown) => void;
  const old = new Promise((resolve) => {
    releaseOld = resolve;
  });
  let calls = 0;
  const request = vi.fn(async (path: string) => {
    if (path === '/image-tags')
      return ++calls === 1 ? old : [{id: 'new', name: 'new tag', count: 1}];
    return [{id: 'one', name: 'One', project_id: 'x', role: 'output', image_tag_ids: ['new']}];
  });
  const {rerender} = render(<ImageTags request={request} projectId="x" revision="old" />);
  rerender(<ImageTags request={request} projectId="x" revision="new" />);
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  await screen.findByLabelText('new tag');
  await act(async () => {
    releaseOld([{id: 'old', name: 'old tag', count: 1}]);
  });
  expect(screen.getByLabelText('new tag')).toBeTruthy();
  expect(screen.queryByLabelText('old tag')).toBeNull();
});
it('reports malformed tag entries without crashing image-tag search', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'bad', name: null, count: 1}]
      : [{id: 'one', name: 'Image', project_id: 'x', role: 'output', image_tag_ids: ['bad']}],
  );
  render(<ImageTags request={request} projectId="x" searchQuery="tag" searchFields="tag" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});
it('filters nested Boolean rules and confirms batch updates', async () => {
  const tags = [
    {id: 'p', name: 'portrait', count: 1},
    {id: 'f', name: 'favorite', count: 1},
  ];
  const assets = [
    {id: 'one', name: 'One', project_id: 'x', role: 'output', image_tag_ids: ['p', 'f']},
    {id: 'two', name: 'Two', project_id: 'x', role: 'output', image_tag_ids: ['p']},
  ];
  const request = vi.fn(async (path: string, method?: string) =>
    path === '/image-tags'
      ? tags
      : path.startsWith('/image-tags/assets')
        ? assets
        : method === 'POST'
          ? {}
          : null,
  );
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<ImageTags request={request} projectId="x" />);
  await screen.findByText('One');
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByRole('button', {name: 'Advanced'}));
  fireEvent.click(screen.getByLabelText('Enable advanced search'));
  const group = screen.getAllByRole('group', {name: 'Search rule'})[0];
  fireEvent.change(within(group).getAllByLabelText('Tag')[0], {target: {value: 'p'}});
  fireEvent.click(within(group).getByRole('button', {name: 'Add rule'}));
  const groups = screen.getAllByRole('group', {name: 'Search rule'});
  fireEvent.change(within(groups[2]).getByLabelText('Operation'), {target: {value: 'not'}});
  const nested = screen.getAllByRole('group', {name: 'Search rule'}).at(-1)!;
  fireEvent.change(within(nested).getByLabelText('Tag'), {target: {value: 'f'}});
  fireEvent.click(
    within(screen.getByRole('dialog', {name: 'Advanced'})).getByRole('button', {
      name: 'Close dialog',
    }),
  );
  expect(screen.queryByText('One')).toBeNull();
  fireEvent.click(screen.getByLabelText('Select Two'));
  const batch = screen.getByRole('group', {name: 'Tag selected images'});
  fireEvent.change(within(batch).getByLabelText('Tag'), {target: {value: 'f'}});
  fireEvent.click(within(batch).getByRole('button', {name: 'Add'}));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/image-tags/batch', 'POST', {
      asset_ids: ['two'],
      tag_id: 'f',
      action: 'add',
    }),
  );
  expect(window.confirm).toHaveBeenCalled();
});

it('switches between matching all selected tags and matching any selected tag', async () => {
  const tags = [
    {id: 'p', name: 'portrait', count: 2},
    {id: 'f', name: 'favorite', count: 1},
  ];
  const assets = [
    {id: 'one', name: 'One', project_id: 'x', role: 'output', image_tag_ids: ['p', 'f']},
    {id: 'two', name: 'Two', project_id: 'x', role: 'output', image_tag_ids: ['p']},
  ];
  const request = vi.fn(async (path: string) => (path === '/image-tags' ? tags : assets));
  render(<ImageTags request={request} projectId="x" />);

  await screen.findByText('One');
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByLabelText('portrait'));
  fireEvent.click(screen.getByLabelText('favorite'));
  expect(screen.getByText('One')).toBeTruthy();
  expect(screen.queryByText('Two')).toBeNull();

  fireEvent.click(screen.getByRole('radio', {name: 'Any'}));
  expect(screen.getByText('One')).toBeTruthy();
  expect(screen.getByText('Two')).toBeTruthy();
});

it('removes case-fold-equivalent card tags in one confirmed request and refreshes the list', async () => {
  const request = vi.fn(async (path: string) => (path === '/image-tags' ? [] : {}));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const onChanged = vi.fn();
  function Dialog() {
    const [cards, setCards] = React.useState([
      {id: 'one', tags: ['Straße', 'other']},
      {id: 'two', tags: ['STRASSE']},
      {id: 'three', tags: ['other']},
    ]);
    return (
      <ManageTagsDialog
        request={request}
        initialTab="cards"
        onClose={() => {}}
        onImagesChanged={async () => {}}
        cardScope={{
          id: 'project',
          cards,
          onChanged: async () => {
            onChanged();
            setCards([
              {id: 'one', tags: ['other']},
              {id: 'two', tags: []},
              {id: 'three', tags: ['other']},
            ]);
          },
        }}
      />
    );
  }
  render(<Dialog />);
  const row = screen.getByText('Straße (2)').closest('li')!;
  fireEvent.click(within(row).getByRole('button', {name: 'Remove'}));
  expect(confirm).toHaveBeenCalledWith('Remove Straße from 2 cards?');
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith('/projects/project/cards/batch-tags', 'POST', {
    card_ids: ['one', 'two'],
    tag: 'Straße',
    action: 'remove',
  });

  await waitFor(() => expect(screen.queryByText('Straße (2)')).toBeNull());
  expect(screen.getByText('other (2)')).toBeTruthy();
});

it('shows card tag management before image tag management', async () => {
  render(
    <ManageTagsDialog
      request={vi.fn(async () => [])}
      initialTab="images"
      onClose={() => {}}
      onImagesChanged={async () => {}}
      cardScope={{id: 'project', cards: [], onChanged: async () => {}}}
    />,
  );
  await screen.findByRole('tab', {name: 'Images'});
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Cards', 'Images']);
});

it('leaves card tags unchanged when removal is cancelled or rejected', async () => {
  const request = vi.fn(async (path: string) => {
    if (path === '/image-tags') return [];
    throw new Error('Removal failed');
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const onChanged = vi.fn(async () => {});
  render(
    <ManageTagsDialog
      request={request}
      initialTab="cards"
      onClose={() => {}}
      onImagesChanged={async () => {}}
      cardScope={{
        id: 'project',
        cards: [
          {id: 'one', tags: ['Red']},
          {id: 'two', tags: ['red']},
        ],
        onChanged,
      }}
    />,
  );
  request.mockClear();
  const remove = within(screen.getByText('Red (2)').closest('li')!).getByRole('button', {
    name: 'Remove',
  });
  fireEvent.click(remove);
  expect(confirm).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  expect(screen.getByText('Red (2)')).toBeTruthy();
  fireEvent.click(remove);
  expect((await screen.findByRole('alert')).textContent).toContain('Removal failed');
  expect(request).toHaveBeenCalledTimes(1);
  expect(onChanged).not.toHaveBeenCalled();
  expect(screen.getByText('Red (2)')).toBeTruthy();
});
it('manages tags for a single gallery image and keeps failed changes visible', async () => {
  const request = vi.fn(async (path: string, method?: string, body?: unknown) => {
    if (path === '/image-tags')
      return [
        {id: 'p', name: 'portrait', count: 1},
        {id: 'f', name: 'favorite', count: 0},
      ];
    if (method === 'POST' && (body as {action: string}).action === 'remove')
      throw new Error('Could not remove tag');
    return {};
  });
  const asset = {id: 'one', name: 'One', role: 'source', image_tag_ids: ['p']};
  render(
    <ImageTags request={request} projectId="x" projectAssets={[asset]}>
      {(_ids, _select, _clear, tagAction) => tagAction(asset)}
    </ImageTags>,
  );
  const trigger = screen.getByRole('button', {name: 'Manage tags for One'});
  await waitFor(() => expect(request).toHaveBeenCalledWith('/image-tags'));
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', {name: 'Manage tags for One'});
  const portrait = within(dialog).getByLabelText('portrait') as HTMLInputElement;
  const favorite = within(dialog).getByLabelText('favorite') as HTMLInputElement;
  expect(portrait.checked).toBe(true);
  fireEvent.click(favorite);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/image-tags/batch', 'POST', {
      asset_ids: ['one'],
      tag_id: 'f',
      action: 'add',
    }),
  );
  await waitFor(() => expect(favorite.checked).toBe(true));
  fireEvent.click(portrait);
  expect((await within(dialog).findByRole('alert')).textContent).toContain('Could not remove tag');
  expect(portrait.checked).toBe(true);
  fireEvent.keyDown(dialog, {key: 'Escape'});
  expect(screen.queryByRole('dialog', {name: 'Manage tags for One'})).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('retains a successful assignment after refresh fails and the editor is reopened', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags' ? [{id: 'p', name: 'portrait', count: 0}] : {},
  );
  const asset = {id: 'one', name: 'One', role: 'source', image_tag_ids: []};
  render(
    <ImageTags
      request={request}
      projectId="x"
      projectAssets={[asset]}
      onAssetsChanged={async () => {
        throw new Error('Refresh failed');
      }}
    >
      {(_ids, _select, _clear, tagAction) => tagAction(asset)}
    </ImageTags>,
  );
  await waitFor(() => expect(request).toHaveBeenCalledWith('/image-tags'));
  fireEvent.click(screen.getByRole('button', {name: 'Manage tags for One'}));
  const dialog = screen.getByRole('dialog', {name: 'Manage tags for One'});
  fireEvent.click(await within(dialog).findByLabelText('portrait'));
  expect((await within(dialog).findByRole('alert')).textContent).toContain('Refresh failed');
  fireEvent.keyDown(dialog, {key: 'Escape'});
  fireEvent.click(screen.getByRole('button', {name: 'Manage tags for One'}));
  const checkbox = within(screen.getByRole('dialog', {name: 'Manage tags for One'})).getByLabelText(
    'portrait',
  ) as HTMLInputElement;
  expect(checkbox.checked).toBe(true);
  fireEvent.click(checkbox);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/image-tags/batch', 'POST', {
      asset_ids: ['one'],
      tag_id: 'p',
      action: 'remove',
    }),
  );
});

it('keeps the editor open when a tag edit filters out its image and restores fallback focus', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags' ? [{id: 'p', name: 'portrait', count: 1}] : {},
  );
  function Gallery() {
    const [asset, setAsset] = React.useState({
      id: 'one',
      name: 'One',
      role: 'source',
      image_tag_ids: ['p'],
    });
    return (
      <ImageTags
        request={request}
        projectId="x"
        projectAssets={[asset]}
        workspaceFilter={(names) => names.includes('portrait')}
        onAssetsChanged={async () => {
          setAsset({...asset, image_tag_ids: []});
        }}
      >
        {(ids, _select, _clear, tagAction) => ids.has(asset.id) && tagAction(asset)}
      </ImageTags>
    );
  }
  const {container} = render(<Gallery />);
  const trigger = await screen.findByRole('button', {name: 'Manage tags for One'});
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', {name: 'Manage tags for One'});
  fireEvent.click(within(dialog).getByLabelText('portrait'));
  await waitFor(() =>
    expect(screen.queryByRole('button', {name: 'Manage tags for One'})).toBeNull(),
  );
  expect(screen.getByRole('dialog', {name: 'Manage tags for One'})).toBeTruthy();
  await waitFor(() =>
    expect((within(dialog).getByLabelText('portrait') as HTMLInputElement).disabled).toBe(false),
  );
  fireEvent.keyDown(dialog, {key: 'Escape'});
  expect(document.activeElement).toBe(container.querySelector('.image-tag-workspace'));
});

it('keeps the newest catalog and assets when an older load finishes later', async () => {
  let releaseOld!: (value: unknown) => void;
  const old = new Promise((resolve) => {
    releaseOld = resolve;
  });
  let calls = 0;
  const request = vi.fn(async (path: string) => {
    if (path === '/image-tags')
      return ++calls === 1 ? old : [{id: 'new', name: 'new tag', count: 1}];
    return [{id: 'one', name: 'One', project_id: 'x', role: 'output', image_tag_ids: ['new']}];
  });
  const {rerender} = render(<ImageTags request={request} projectId="x" revision="old" />);
  rerender(<ImageTags request={request} projectId="x" revision="new" />);
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  await screen.findByLabelText('new tag');
  await act(async () => {
    releaseOld([{id: 'old', name: 'old tag', count: 1}]);
  });
  expect(screen.getByLabelText('new tag')).toBeTruthy();
  expect(screen.queryByLabelText('old tag')).toBeNull();
});
it('reports malformed tag entries without crashing image-tag search', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'bad', name: null, count: 1}]
      : [{id: 'one', name: 'Image', project_id: 'x', role: 'output', image_tag_ids: ['bad']}],
  );
  render(<ImageTags request={request} projectId="x" searchQuery="tag" searchFields="tag" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});
it('filters nested Boolean rules and confirms batch updates', async () => {
  const tags = [
    {id: 'p', name: 'portrait', count: 1},
    {id: 'f', name: 'favorite', count: 1},
  ];
  const assets = [
    {id: 'one', name: 'One', project_id: 'x', role: 'output', image_tag_ids: ['p', 'f']},
    {id: 'two', name: 'Two', project_id: 'x', role: 'output', image_tag_ids: ['p']},
  ];
  const request = vi.fn(async (path: string, method?: string) =>
    path === '/image-tags'
      ? tags
      : path.startsWith('/image-tags/assets')
        ? assets
        : method === 'POST'
          ? {}
          : null,
  );
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<ImageTags request={request} projectId="x" />);
  await screen.findByText('One');
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByRole('button', {name: 'Advanced'}));
  fireEvent.click(screen.getByLabelText('Enable advanced search'));
  const group = screen.getAllByRole('group', {name: 'Search rule'})[0];
  fireEvent.change(within(group).getAllByLabelText('Tag')[0], {target: {value: 'p'}});
  fireEvent.click(within(group).getByRole('button', {name: 'Add rule'}));
  const groups = screen.getAllByRole('group', {name: 'Search rule'});
  fireEvent.change(within(groups[2]).getByLabelText('Operation'), {target: {value: 'not'}});
  const nested = screen.getAllByRole('group', {name: 'Search rule'}).at(-1)!;
  fireEvent.change(within(nested).getByLabelText('Tag'), {target: {value: 'f'}});
  fireEvent.click(
    within(screen.getByRole('dialog', {name: 'Advanced'})).getByRole('button', {
      name: 'Close dialog',
    }),
  );
  expect(screen.queryByText('One')).toBeNull();
  fireEvent.click(screen.getByLabelText('Select Two'));
  const batch = screen.getByRole('group', {name: 'Tag selected images'});
  fireEvent.change(within(batch).getByLabelText('Tag'), {target: {value: 'f'}});
  fireEvent.click(within(batch).getByRole('button', {name: 'Add'}));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/image-tags/batch', 'POST', {
      asset_ids: ['two'],
      tag_id: 'f',
      action: 'add',
    }),
  );
  expect(window.confirm).toHaveBeenCalled();
});
it('opens and closes tag management and restores focus', async () => {
  const request = vi.fn(async () => []);
  render(<ImageTags request={request} projectId="x" />);
  const trigger = screen.getByRole('button', {name: 'Manage tags'});
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', {name: 'Manage tags'});
  expect(within(dialog).getByLabelText('New tag')).toBeTruthy();
  fireEvent.keyDown(dialog, {key: 'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it('searches image tag names in tag and combined modes', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'p', name: 'portrait', count: 1}]
      : [
          {id: 'one', name: 'Landscape', project_id: 'x', role: 'output', image_tag_ids: ['p']},
          {id: 'two', name: 'Portrait', project_id: 'x', role: 'output', image_tag_ids: []},
        ],
  );
  const gallery = (ids: Set<string>) => (
    <div>
      {Array.from(ids).map((id) => (
        <span key={id}>{id}</span>
      ))}
    </div>
  );
  const {rerender} = render(
    <ImageTags request={request} projectId="x" searchQuery="portrait" searchFields="tag">
      {gallery}
    </ImageTags>,
  );
  await screen.findByText('one');
  expect(screen.queryByText('two')).toBeNull();
  rerender(
    <ImageTags request={request} projectId="x" searchQuery="portrait" searchFields="both">
      {gallery}
    </ImageTags>,
  );
  expect(screen.getByText('one')).toBeTruthy();
  expect(screen.getByText('two')).toBeTruthy();
});
it('opens and closes the global search without a second modal covering it', async () => {
  const {App} = await import('../../main');
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      let data: unknown = [];
      if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/projects/p')
        data = {id: 'p', name: 'Hero', instructions: '', cards: [], assets: [], runs: []};
      return {ok: true, json: async () => data};
    }),
  );
  render(<App />);
  const trigger = await screen.findByRole('button', {name: 'Search all images'});
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Close image search'}));
  fireEvent.keyDown(document, {key: 'Tab', shiftKey: true});
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document, {key: 'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  vi.unstubAllGlobals();
});
it('filters and selects the existing gallery cards without rendering a second grid', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'p', name: 'portrait', count: 1}]
      : [
          {id: 'one', name: 'Portrait', project_id: 'x', role: 'output', image_tag_ids: ['p']},
          {id: 'two', name: 'Landscape', project_id: 'x', role: 'source', image_tag_ids: []},
        ],
  );
  render(
    <ImageTags request={request} projectId="x">
      {(ids, select, _clear, _tagAction, bulk) => (
        <div>
          {bulk(async () => {})}
          {['one', 'two']
            .filter((id) => ids.has(id))
            .map((id) => (
              <article key={id}>
                {select(id, id)}
                <span>Gallery {id}</span>
              </article>
            ))}
        </div>
      )}
    </ImageTags>,
  );
  await screen.findByText('Gallery one');
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.change(screen.getByLabelText('Search images by name'), {target: {value: 'portrait'}});
  expect(screen.queryByText('Gallery two')).toBeNull();
  fireEvent.click(screen.getByLabelText('Select one'));
  expect(screen.getByRole('button', {name: 'Tag selected (1)'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Selected image actions'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Clear selection'}));
  expect((screen.getByLabelText('Select one') as HTMLInputElement).checked).toBe(false);
});
it('combines workspace name search and tag filters without a duplicate search field', async () => {
  const request = vi.fn(async (path: string) =>
    path === '/image-tags'
      ? [{id: 'p', name: 'portrait', count: 2}]
      : [
          {id: 'one', name: 'Portrait one', project_id: 'x', role: 'output', image_tag_ids: ['p']},
          {id: 'two', name: 'Portrait two', project_id: 'x', role: 'output', image_tag_ids: []},
          {id: 'three', name: 'Landscape', project_id: 'x', role: 'output', image_tag_ids: ['p']},
        ],
  );
  const gallery = (ids: Set<string>) => (
    <div>
      {Array.from(ids).map((id) => (
        <span key={id}>{id}</span>
      ))}
    </div>
  );
  const {rerender} = render(
    <ImageTags request={request} projectId="x" searchQuery="portrait">
      {gallery}
    </ImageTags>,
  );
  await screen.findByText('one');
  expect(screen.getByText('two')).toBeTruthy();
  expect(screen.queryByText('three')).toBeNull();
  expect(screen.queryByLabelText('Search images by name')).toBeNull();
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByLabelText('portrait'));
  expect(screen.getByText('one')).toBeTruthy();
  expect(screen.queryByText('two')).toBeNull();
  rerender(
    <ImageTags request={request} projectId="x" searchQuery="landscape">
      {gallery}
    </ImageTags>,
  );
  expect(screen.queryByText('one')).toBeNull();
  expect(screen.getByText('three')).toBeTruthy();
});
it('keeps project gallery assets visible if the tag catalog cannot be loaded', async () => {
  const request = vi.fn(async () => {
    throw new Error('unavailable');
  });
  render(
    <ImageTags
      request={request}
      projectId="x"
      projectAssets={[{id: 'one', name: 'Portrait', role: 'source'}]}
      searchQuery="portrait"
    >
      {(ids) => ids.has('one') && <span>Gallery portrait</span>}
    </ImageTags>,
  );
  expect(screen.getByText('Gallery portrait')).toBeTruthy();
  await screen.findByRole('alert');
  expect(screen.getByText('Gallery portrait')).toBeTruthy();
});

it('retains a selected filter when its image tag is merged, and clears it on deletion', async () => {
  let tags = [
    {id: 'a', name: 'alpha', count: 1},
    {id: 'b', name: 'beta', count: 0},
  ];
  let ids = ['a'];
  const request = vi.fn(async (path: string, method?: string) => {
    if (method === 'PATCH') {
      tags = [tags[1]];
      ids = ['b'];
      return {};
    }
    if (method === 'DELETE') {
      tags = [];
      ids = [];
      return {};
    }
    if (path === '/image-tags') return tags;
    return [{id: 'one', name: 'One', project_id: 'p', role: 'output', image_tag_ids: ids}];
  });
  vi.spyOn(window, 'prompt').mockReturnValue('beta');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<ImageTags request={request} projectId="p" />);
  await screen.findByText('One');
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByLabelText('alpha'));
  fireEvent.click(screen.getByRole('button', {name: 'Manage tags'}));
  const manager = screen.getByRole('dialog', {name: 'Manage tags'});
  await within(manager).findByText(/alpha \(1\)/);
  fireEvent.click(
    within(
      within(manager)
        .getByText(/alpha \(1\)/)
        .closest('li')!,
    ).getByRole('button', {name: 'Rename'}),
  );
  await waitFor(() =>
    expect((screen.getByLabelText('beta') as HTMLInputElement).checked).toBe(true),
  );
  expect(screen.getByText('One')).toBeTruthy();
  fireEvent.click(
    within(
      within(manager)
        .getByText(/beta \(0\)/)
        .closest('li')!,
    ).getByRole('button', {name: 'Delete'}),
  );
  await waitFor(() => expect(screen.queryByLabelText('beta')).toBeNull());
  expect(screen.getByText('One')).toBeTruthy();
});

it('reports and clears hidden selections and active filters in standalone image search', async () => {
  const tags = [
    {id: 'p', name: 'portrait', count: 1},
    {id: 'f', name: 'favorite', count: 1},
  ];
  const assets = [
    {id: 'one', name: 'One', project_id: 'p', role: 'output', image_tag_ids: ['p']},
    {id: 'two', name: 'Two', project_id: 'p', role: 'output', image_tag_ids: ['f']},
  ];
  const request = vi.fn(async (path: string) => (path === '/image-tags' ? tags : assets));
  render(<ImageTags request={request} projectId="p" />);
  await screen.findByText('One');
  expect(screen.getByRole('status', {name: '2 images shown'}).textContent).toBe('2');

  fireEvent.click(screen.getByLabelText('Select One'));
  fireEvent.click(screen.getByLabelText('Select Two'));
  fireEvent.click(screen.getByText('Filter images', {selector: 'summary'}));
  fireEvent.click(screen.getByLabelText('portrait'));
  expect(screen.getByRole('status', {name: '1 image shown'}).textContent).toBe('1');

  const feedback = screen.getByRole('status', {name: 'Bulk selection'});
  expect(feedback.textContent).toContain('2 images selected');
  expect(feedback.textContent).toContain('1 selected image is filtered out');
  fireEvent.click(within(feedback).getByRole('button', {name: 'Clear hidden selections'}));
  expect(screen.queryByRole('status', {name: 'Bulk selection'})).toBeNull();

  const summary = screen.getByRole('group', {name: 'Active filters'});
  expect(summary.textContent).toContain('portrait');
  fireEvent.click(within(summary).getByRole('button', {name: 'Clear filters'}));
  expect(screen.getByRole('status', {name: '2 images shown'}).textContent).toBe('2');
  expect((screen.getByLabelText('Select One') as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText('Select Two') as HTMLInputElement).checked).toBe(false);

  fireEvent.change(screen.getByLabelText('Search images by name'), {target: {value: 'missing'}});
  expect(screen.getByText('No images match these filters.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Clear filters'}));
  expect(screen.getByText('One')).toBeTruthy();
});

it('keeps saved tags visible when removal is cancelled or the library has changed', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const onSavedChanged = vi.fn(async () => {});
  const request = vi.fn(async (path: string) => {
    if (path === '/saved-card-tags') return [{tag: 'Winter', expected_revisions: {one: 2, two: 3}}];
    if (path === '/image-tags') return [];
    throw new Error('Saved cards changed.');
  });
  render(
    <ManageTagsDialog
      request={request}
      initialTab="saved"
      onClose={() => {}}
      onImagesChanged={async () => {}}
      onSavedChanged={onSavedChanged}
      cardScope={{id: 'project', cards: [], onChanged: async () => {}}}
    />,
  );
  const remove = await screen.findByRole('button', {name: 'Remove'});
  fireEvent.click(remove);
  expect(confirm).toHaveBeenCalledWith(
    'Remove Winter from 2 saved cards? This creates a new revision for each and keeps existing board copies unchanged.',
  );
  expect(request.mock.calls.some(([path]) => path.endsWith('/remove'))).toBe(false);
  fireEvent.click(remove);
  expect((await screen.findByRole('alert')).textContent).toContain('Saved cards changed.');
  expect(screen.getByText('Winter (2)')).toBeTruthy();
  expect(onSavedChanged).not.toHaveBeenCalled();
});
