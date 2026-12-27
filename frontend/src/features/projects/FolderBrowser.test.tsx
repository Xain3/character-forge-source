// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '../../i18n/i18n';
import {FolderBrowser, type Folder} from './FolderBrowser';

afterEach(() => cleanup());

function setup() {
  const stores: Record<string, Folder[]> = {
    characters: [
      {id: 'one', name: 'First', item_ids: ['a', 'b', 'missing']},
      {id: 'two', name: 'Second', item_ids: ['b', 'missing']},
    ],
    hero: [{id: 'gallery', name: 'Gallery folder', item_ids: ['image']}],
  };
  const calls: {path: string; method: string; body: any}[] = [];
  let blocked = false;
  const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
    calls.push({path, method, body});
    const parts = path.split('/'),
      scope = parts[2],
      folders = stores[scope];
    if (method === 'GET') return structuredClone(folders);
    if (method === 'POST' && path === '/projects/bulk-trash/preview') {
      const review = body.folder_review;
      const folder = stores.characters.find((item) => item.id === review.folder_id);
      const shared = folder?.item_ids.filter((id) =>
        stores.characters.some((item) => item.id !== folder.id && item.item_ids.includes(id)),
      );
      if (
        !folder ||
        JSON.stringify(review.expected_members) !== JSON.stringify(folder.item_ids) ||
        JSON.stringify(review.expected_shared) !== JSON.stringify(shared)
      )
        throw new Error('The folder contents changed. Review your choices again.');
      return {boundary: [], blockers: []};
    }
    if (method === 'POST' && path.endsWith('/assets/batch-delete/preview'))
      return {
        references: [
          {
            id: 'image',
            name: 'Image',
            role: 'source',
            branches: [
              {
                id: 'child',
                name: 'Child',
                visible: true,
                descendants: [{id: 'child', name: 'Child'}],
              },
            ],
          },
        ],
        versions: {hero: 'root-version', child: 'child-version'},
        folder_version: 'folder-version',
      };
    if (method === 'POST' && parts.length === 3) {
      if (folders.some((f) => f.name.toLowerCase() === body.name.toLowerCase()))
        throw new Error('Name already exists');
      folders.push({id: 'new', name: body.name, item_ids: []});
    } else if (method === 'PATCH') {
      folders.find((f) => f.id === parts[3])!.name = body.name;
    } else if (method === 'PUT') {
      for (const folder of folders) {
        folder.item_ids = folder.item_ids.filter((id) => id !== parts[4]);
        if (body.folder_ids.includes(folder.id)) folder.item_ids.push(parts[4]);
      }
    } else if (method === 'POST' && parts[4] === 'delete') {
      const target = folders.find((f) => f.id === parts[3])!;
      const shared = target.item_ids.filter((id) =>
        folders.some((f) => f.id !== target.id && f.item_ids.includes(id)),
      );
      if (
        JSON.stringify(body.expected_members) !== JSON.stringify(target.item_ids) ||
        JSON.stringify(body.expected_shared) !== JSON.stringify(shared)
      )
        throw new Error('The folder contents changed. Review your choices again.');
      if (blocked) throw new Error('Image is referenced');
      stores[scope] = folders.filter((f) => f.id !== parts[3]);
    } else if (method === 'DELETE') stores[scope] = folders.filter((f) => f.id !== parts[3]);
    return {ok: true};
  });
  const changed = vi.fn(async () => {});
  const renderBrowser = (
    scope = 'characters',
    items = scope === 'characters'
      ? [
          {id: 'a', name: 'Alpha'},
          {id: 'b', name: 'Beta'},
          {id: 'c', name: 'Gamma'},
        ]
      : [{id: 'image', name: 'Image'}],
  ) => (
    <FolderBrowser scope={scope} items={items} request={request} onContentsChanged={changed}>
      {(items, membership) => (
        <div>
          {items.map((item) => (
            <div key={item.id}>
              <span>{item.name}</span>
              {membership(item)}
            </div>
          ))}
        </div>
      )}
    </FolderBrowser>
  );
  return {
    calls,
    stores,
    changed,
    renderBrowser,
    block: () => {
      blocked = true;
    },
    unblock: () => {
      blocked = false;
    },
  };
}

describe('folder browser', () => {
  it('preserves rapid membership checkbox changes when updates are batched', async () => {
    const state = setup();
    render(<React.StrictMode>{state.renderBrowser()}</React.StrictMode>);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Alpha'}));
    const dialog = await screen.findByRole('dialog', {name: 'Folders for Alpha'});
    fireEvent.click(within(dialog).getByText('Add to another folder or remove memberships'));
    const first = within(dialog).getByLabelText('First');
    const second = within(dialog).getByLabelText('Second');

    act(() => {
      fireEvent.click(second);
      fireEvent.click(first);
    });

    expect(first).not.toBeChecked();
    expect(second).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Save'}));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: '/folders/characters/items/a',
        method: 'PUT',
        body: {folder_ids: ['two'], expected_folder_ids: ['one']},
      }),
    );
  });
  it('opens membership management from an accessible icon and restores focus', async () => {
    const state = setup();
    render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    const trigger = screen.getByRole('button', {name: 'Manage folders for Alpha'});
    expect(trigger).toHaveAttribute('title', 'Manage folders for Alpha');
    expect(trigger).toHaveTextContent('');
    expect(trigger.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    trigger.focus();
    fireEvent.click(trigger);
    expect(await screen.findByRole('dialog', {name: 'Folders for Alpha'})).toBeInTheDocument();
    fireEvent.keyDown(document, {key: 'Escape'});
    expect(trigger).toHaveFocus();
  });
  it('keeps keyboard handling in the linked-reference review over the folder dialog', async () => {
    const state = setup();
    render(state.renderBrowser('hero'));
    await screen.findByRole('option', {name: 'Gallery folder'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'gallery'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const folderDialog = await screen.findByRole('dialog', {name: 'Delete folder: Gallery folder'});
    fireEvent.click(within(folderDialog).getByLabelText('Delete selected contents as well'));
    fireEvent.click(within(folderDialog).getByRole('button', {name: 'Delete folder'}));

    const heading = await screen.findByRole('heading', {name: 'Review linked references'});
    const bulkDialog = heading.closest<HTMLElement>('[role="dialog"]')!;
    const radios = within(bulkDialog).getAllByRole('radio');
    const confirm = within(bulkDialog).getByRole('button', {
      name: 'Apply choices and delete selected images',
    });
    confirm.focus();
    fireEvent.keyDown(confirm, {key: 'Tab'});
    expect(radios[0]).toHaveFocus();

    fireEvent.keyDown(radios[0], {key: 'Escape'});
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', {name: 'Review linked references'}),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('dialog', {name: 'Delete folder: Gallery folder'})).toBeInTheDocument();
    expect(within(folderDialog).getByLabelText('Delete selected contents as well')).toBeChecked();
  });
  it('filters unfiled and folder views, persists multiple memberships and isolates scopes', async () => {
    const state = setup(),
      result = render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'unfiled'}});
    expect(screen.getByText('Gamma')).toBeTruthy();
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Gamma')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Alpha'}));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('Add to another folder or remove memberships'));
    const secondFolder = screen.getByLabelText('Second');
    fireEvent.click(secondFolder);
    await waitFor(() => expect(secondFolder).toBeChecked());
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: '/folders/characters/items/a',
        method: 'PUT',
        body: {folder_ids: ['one', 'two'], expected_folder_ids: ['one']},
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    result.unmount();
    render(state.renderBrowser());
    await screen.findByRole('option', {name: 'Second'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'two'}});
    expect(screen.getByText('Alpha')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Alpha'}));
    await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText('Move to folder'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: '/folders/characters/items/a',
        method: 'PUT',
        body: {folder_ids: ['one'], expected_folder_ids: ['one', 'two']},
      }),
    );
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
    result.unmount();
    cleanup();
    render(state.renderBrowser('hero'));
    await screen.findByRole('option', {name: 'Gallery folder'});
    expect(screen.queryByRole('option', {name: 'First'})).toBeNull();
  });
  it('restores focus when a dialog is dismissed with Escape', async () => {
    const state = setup();
    render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    const trigger = screen.getByRole('button', {name: 'New folder'});
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByLabelText('Folder name'));
    fireEvent.keyDown(document, {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it('creates and renames folders, reports name conflicts, and keeps contents by default', async () => {
    const state = setup();
    render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
    fireEvent.change(screen.getByLabelText('Folder name'), {target: {value: ' FIRST '}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Name already exists');
    fireEvent.change(screen.getByLabelText('Folder name'), {target: {value: ' New '}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await screen.findByRole('option', {name: 'New'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'new'}});
    fireEvent.click(screen.getByRole('button', {name: 'Rename folder'}));
    fireEvent.change(screen.getByLabelText('Folder name'), {target: {value: 'Renamed'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await screen.findByRole('option', {name: 'Renamed'});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: '/folders/characters/new',
        method: 'DELETE',
        body: undefined,
      }),
    );
  });
  it('requires an explicit choice for each shared item, retains unavailable members, and keeps review open on a blocker', async () => {
    const state = setup();
    state.block();
    render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
    const beta = within(dialog).getByRole('group', {name: /Beta/}),
      missing = within(dialog).getByRole('group', {name: /Unavailable item: missing/});
    expect(within(dialog).getByLabelText('Alpha')).toBeChecked();
    expect(within(beta).getByLabelText('Retain in other folders')).not.toBeChecked();
    expect(within(beta).getByLabelText('Delete this item')).not.toBeChecked();
    expect(within(missing).getByLabelText('Retain in other folders')).not.toBeChecked();
    expect(within(missing).getByLabelText('Delete this item')).toBeDisabled();
    expect(within(dialog).getByRole('button', {name: 'Delete folder'})).toBeDisabled();
    fireEvent.submit(within(dialog).getByRole('button', {name: 'Delete folder'}).closest('form')!);
    expect(state.calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    fireEvent.click(within(beta).getByLabelText('Delete this item'));
    expect(within(dialog).getByRole('button', {name: 'Delete folder'})).toBeDisabled();
    fireEvent.click(within(missing).getByLabelText('Retain in other folders'));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Image is referenced');
    const expected = {
      expected_members: ['a', 'b', 'missing'],
      expected_shared: ['b', 'missing'],
      delete_item_ids: ['a', 'b'],
      retain_item_ids: ['missing'],
    };
    expect(state.calls).toContainEqual({
      path: '/folders/characters/one/delete',
      method: 'POST',
      body: expected,
    });
    expect(state.stores.characters).toHaveLength(2);
    expect(state.changed).not.toHaveBeenCalled();
    fireEvent.click(within(beta).getByLabelText('Retain in other folders'));
    state.unblock();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() =>
      expect(state.calls.at(-2)?.body).toEqual({
        ...expected,
        delete_item_ids: ['a'],
        retain_item_ids: ['b', 'missing'],
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(state.changed).toHaveBeenCalled();
  });
  it('requires a new retain choice if a selected shared item becomes unavailable', async () => {
    const state = setup(),
      result = render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
    fireEvent.click(
      within(within(dialog).getByRole('group', {name: /Beta/})).getByLabelText('Delete this item'),
    );
    fireEvent.click(
      within(within(dialog).getByRole('group', {name: /Unavailable item: missing/})).getByLabelText(
        'Retain in other folders',
      ),
    );
    expect(within(dialog).getByRole('button', {name: 'Delete folder'})).toBeEnabled();
    result.rerender(
      state.renderBrowser('characters', [
        {id: 'a', name: 'Alpha'},
        {id: 'c', name: 'Gamma'},
      ]),
    );
    const unavailable = within(dialog).getByRole('group', {name: /Unavailable item: b/});
    expect(within(unavailable).getByLabelText('Delete this item')).toBeDisabled();
    expect(within(unavailable).getByLabelText('Retain in other folders')).not.toBeChecked();
    expect(within(dialog).getByRole('button', {name: 'Delete folder'})).toBeDisabled();
    fireEvent.click(within(unavailable).getByLabelText('Retain in other folders'));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: '/folders/characters/one/delete',
        method: 'POST',
        body: {
          expected_members: ['a', 'b', 'missing'],
          expected_shared: ['b', 'missing'],
          delete_item_ids: ['a'],
          retain_item_ids: ['b', 'missing'],
        },
      }),
    );
  });
  it('reloads a stale review and requires choices for the refreshed membership', async () => {
    const state = setup();
    render(state.renderBrowser());
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
    fireEvent.click(
      within(within(dialog).getByRole('group', {name: /Beta/})).getByLabelText('Delete this item'),
    );
    fireEvent.click(
      within(within(dialog).getByRole('group', {name: /Unavailable item: missing/})).getByLabelText(
        'Retain in other folders',
      ),
    );
    state.stores.characters[0].item_ids.push('c');
    state.stores.characters[1].item_ids.push('c');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('folder contents changed');
    expect(state.stores.characters).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole('button', {name: 'Reload review'}));
    await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull());
    expect(within(dialog).getByLabelText('Delete selected contents as well')).not.toBeChecked();
    fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
    const beta = within(dialog).getByRole('group', {name: /Beta/}),
      gamma = within(dialog).getByRole('group', {name: /Gamma/}),
      missing = within(dialog).getByRole('group', {name: /Unavailable item: missing/});
    expect(within(beta).getByLabelText('Delete this item')).not.toBeChecked();
    expect(within(dialog).getByRole('button', {name: 'Delete folder'})).toBeDisabled();
    fireEvent.click(within(beta).getByLabelText('Retain in other folders'));
    fireEvent.click(within(missing).getByLabelText('Retain in other folders'));
    fireEvent.click(within(gamma).getByLabelText('Delete this item'));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() =>
      expect(state.calls).toContainEqual({
        path: '/folders/characters/one/delete',
        method: 'POST',
        body: {
          expected_members: ['a', 'b', 'missing', 'c'],
          expected_shared: ['b', 'missing', 'c'],
          delete_item_ids: ['a', 'c'],
          retain_item_ids: ['b', 'missing'],
        },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  function render2(
    request: any,
    items = [
      {id: 'a', name: 'Alpha'},
      {id: 'b', name: 'Beta'},
    ],
    scope = 'characters',
    changed = vi.fn(async () => {}),
  ) {
    return render(
      <FolderBrowser scope={scope} items={items} request={request} onContentsChanged={changed}>
        {(shown, membership) => (
          <div>
            {shown.map((item) => (
              <div key={item.id}>
                <span>{item.name}</span>
                {membership(item)}
              </div>
            ))}
          </div>
        )}
      </FolderBrowser>,
    );
  }
  it('shows a retryable error when folders fail to load and disables folder actions until loaded', async () => {
    let fail = true;
    const request = vi.fn(async () => {
      if (fail) throw new Error('Server down');
      return [{id: 'one', name: 'First', item_ids: ['a']}];
    });
    render2(request);
    expect(await screen.findByRole('alert')).toHaveTextContent('Server down');
    expect(screen.getByRole('button', {name: 'New folder'})).toBeDisabled();
    expect(screen.getByLabelText('Folder view')).toBeDisabled();
    fail = false;
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByRole('option', {name: 'First'});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', {name: 'New folder'})).toBeEnabled();
  });
  it('treats a non-list folder response as a load failure', async () => {
    render2(vi.fn(async () => ({unexpected: true})));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('option', {name: 'First'})).toBeNull();
  });
  it('shows empty-state text for empty folders and an unfiled view with nothing unfiled', async () => {
    const request = vi.fn(async () => [
      {id: 'one', name: 'Empty', item_ids: []},
      {id: 'two', name: 'Full', item_ids: ['a', 'b']},
    ]);
    render2(request);
    await screen.findByRole('option', {name: 'Empty'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    expect(screen.getByText('No items in this folder view.')).toBeInTheDocument();
    expect(screen.queryByText('Alpha')).toBeNull();
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'unfiled'}});
    expect(screen.getByText('No items in this folder view.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'all'}});
    expect(screen.queryByText('No items in this folder view.')).toBeNull();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });
  it('ignores folder ids that no longer match any visible item in a folder view', async () => {
    render2(vi.fn(async () => [{id: 'one', name: 'Ghosts', item_ids: ['gone']}]));
    await screen.findByRole('option', {name: 'Ghosts'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.getByText('No items in this folder view.')).toBeInTheDocument();
  });
  it('disables saving blank folder names and sends trimmed names', async () => {
    const calls: any[] = [];
    const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
      calls.push({path, method, body});
      return method === 'GET' ? [] : {ok: true};
    });
    render2(request);
    await screen.findByRole('option', {name: 'All folders'});
    fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
    const save = screen.getByRole('button', {name: 'Save'});
    expect(save).toBeDisabled();
    const input = screen.getByLabelText('Folder name');
    expect(input).toHaveAttribute('maxlength', '120');
    fireEvent.change(input, {target: {value: '   '}});
    expect(save).toBeDisabled();
    fireEvent.change(input, {target: {value: '  Spaced  '}});
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: '/folders/characters',
        method: 'POST',
        body: {name: 'Spaced'},
      }),
    );
  });
  it('keeps the membership dialog open with an error when saving fails and does not refresh contents', async () => {
    const changed = vi.fn(async () => {});
    const request = vi.fn(async (path: string, method = 'GET') => {
      if (method === 'PUT') throw new Error('Choose folders from the same library.');
      return [{id: 'one', name: 'First', item_ids: []}];
    });
    render2(request, undefined, 'characters', changed);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Alpha'}));
    await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText('Move to folder'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose folders from the same library.',
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(changed).not.toHaveBeenCalled();
  });
  it('shows the multiple-folders placeholder, unfiles with an empty selection, and guides users without folders', async () => {
    const calls: any[] = [];
    const folders = [
      {id: 'one', name: 'First', item_ids: ['a']},
      {id: 'two', name: 'Second', item_ids: ['a']},
    ];
    const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
      calls.push({path, method, body});
      return method === 'GET' ? folders : {ok: true};
    });
    render2(request);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Alpha'}));
    await screen.findByRole('dialog');
    expect(screen.getByRole('option', {name: 'Multiple folders'})).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Move to folder'), {target: {value: ''}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: '/folders/characters/items/a',
        method: 'PUT',
        body: {folder_ids: [], expected_folder_ids: ['one', 'two']},
      }),
    );
    cleanup();
    render2(vi.fn(async () => []));
    await screen.findByRole('option', {name: 'All folders'});
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Alpha'}));
    await screen.findByRole('dialog');
    expect(screen.getByText('Create a folder to organize this item.')).toBeInTheDocument();
  });
  it('returns to All after deleting the selected folder and keeps contents when contents deletion is unchecked', async () => {
    const calls: any[] = [];
    let folders = [{id: 'one', name: 'First', item_ids: ['a']}];
    const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
      calls.push({path, method, body});
      if (method === 'DELETE') folders = [];
      return method === 'GET' ? folders : {ok: true};
    });
    render2(request);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Delete selected contents as well')).not.toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    expect((screen.getByLabelText('Folder view') as HTMLSelectElement).value).toBe('all');
    expect(screen.getByText('Alpha')).toBeInTheDocument();
  });
  it('lets users retain unshared members and never deletes unavailable unshared members', async () => {
    const calls: any[] = [];
    const folders = [{id: 'one', name: 'First', item_ids: ['a', 'b', 'gone']}];
    const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
      calls.push({path, method, body});
      if (path === '/projects/bulk-trash/preview') return {boundary: [], blockers: []};
      return method === 'GET' ? folders : {ok: true};
    });
    render2(request);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
    expect(within(dialog).getByLabelText('Alpha')).toBeChecked();
    expect(within(dialog).getByLabelText('Beta')).toBeChecked();
    expect(within(dialog).getByLabelText(/Unavailable item: gone/)).toBeDisabled();
    expect(within(dialog).getByLabelText(/Unavailable item: gone/)).not.toBeChecked();
    fireEvent.click(within(dialog).getByLabelText('Beta'));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: '/folders/characters/one/delete',
        method: 'POST',
        body: {
          expected_members: ['a', 'b', 'gone'],
          expected_shared: [],
          delete_item_ids: ['a'],
          retain_item_ids: ['b', 'gone'],
        },
      }),
    );
  });
  it('posts empty lists when deleting the contents of an empty folder', async () => {
    const calls: any[] = [];
    const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
      calls.push({path, method, body});
      return method === 'GET' ? [{id: 'one', name: 'Empty', item_ids: []}] : {ok: true};
    });
    render2(request);
    await screen.findByRole('option', {name: 'Empty'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Delete selected contents as well'));
    expect(within(dialog).getByText('This folder has no members.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete folder'}));
    await waitFor(() =>
      expect(calls).toContainEqual({
        path: '/folders/characters/one/delete',
        method: 'POST',
        body: {expected_members: [], expected_shared: [], delete_item_ids: [], retain_item_ids: []},
      }),
    );
  });
  it('reports a folder deleted elsewhere when opening or reloading a review', async () => {
    let folders = [{id: 'one', name: 'First', item_ids: ['a']}];
    const request = vi.fn(async () => folders);
    render2(request);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    folders = [];
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer exists');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('ignores Escape while a request is pending and blocks double submission', async () => {
    let release: () => void = () => {};
    let posts = 0;
    const request = vi.fn(async (path: string, method = 'GET') => {
      if (method === 'POST') {
        posts++;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return {ok: true};
      }
      return [];
    });
    render2(request);
    await screen.findByRole('option', {name: 'All folders'});
    fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
    fireEvent.change(screen.getByLabelText('Folder name'), {target: {value: 'Once'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
    fireEvent.keyDown(document, {key: 'Escape'});
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(posts).toBe(1);
    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts).toBe(1);
  });
  it('discards a slow response for a previous scope after switching scopes', async () => {
    let resolveSlow: (value: Folder[]) => void = () => {};
    const request = vi.fn((path: string) =>
      path.endsWith('/slow')
        ? new Promise<Folder[]>((resolve) => {
            resolveSlow = resolve;
          })
        : Promise.resolve([{id: 'fast', name: 'Fast folder', item_ids: []}]),
    );
    const items = [{id: 'a', name: 'Alpha'}],
      changed = vi.fn(async () => {});
    const child = (shown: any[]) => <div>{shown.length}</div>;
    const result = render(
      <FolderBrowser scope="slow" items={items} request={request} onContentsChanged={changed}>
        {child}
      </FolderBrowser>,
    );
    result.rerender(
      <FolderBrowser scope="fast" items={items} request={request} onContentsChanged={changed}>
        {child}
      </FolderBrowser>,
    );
    await screen.findByRole('option', {name: 'Fast folder'});
    resolveSlow([{id: 'slow', name: 'Slow folder', item_ids: []}]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('option', {name: 'Slow folder'})).toBeNull();
    expect(screen.getByRole('option', {name: 'Fast folder'})).toBeInTheDocument();
  });
  it('resets the selected view when the scope changes', async () => {
    const request = vi.fn(async (path: string) => [
      {id: path.includes('one') ? 'x' : 'y', name: 'Folder', item_ids: ['a']},
    ]);
    const items = [
        {id: 'a', name: 'Alpha'},
        {id: 'b', name: 'Beta'},
      ],
      changed = vi.fn(async () => {});
    const child = (shown: any[]) => (
      <div>
        {shown.map((item) => (
          <span key={item.id}>{item.name}</span>
        ))}
      </div>
    );
    const result = render(
      <FolderBrowser scope="one" items={items} request={request} onContentsChanged={changed}>
        {child}
      </FolderBrowser>,
    );
    await screen.findByRole('option', {name: 'Folder'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'x'}});
    expect(screen.queryByText('Beta')).toBeNull();
    result.rerender(
      <FolderBrowser scope="two" items={items} request={request} onContentsChanged={changed}>
        {child}
      </FolderBrowser>,
    );
    await waitFor(() =>
      expect((screen.getByLabelText('Folder view') as HTMLSelectElement).value).toBe('all'),
    );
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });
  it('url-encodes scope and folder identifiers', async () => {
    const calls: string[] = [];
    const request = vi.fn(async (path: string, method = 'GET') => {
      calls.push(method + ' ' + path);
      return method === 'GET' ? [{id: 'a/b', name: 'Odd', item_ids: []}] : {ok: true};
    });
    render2(request, [{id: 'i d', name: 'Item'}], 'scope/x');
    await screen.findByRole('option', {name: 'Odd'});
    fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Item'}));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await waitFor(() => expect(calls).toContain('PUT /folders/scope%2Fx/items/i%20d'));
  });

  it('ignores a post-mutation reload that resolves after the scope changed', async () => {
    let release: (value: Folder[]) => void = () => {};
    let loads = 0;
    const request = vi.fn((path: string, method = 'GET') => {
      if (method !== 'GET') return Promise.resolve({ok: true});
      if (path === '/folders/a') {
        loads++;
        return loads === 1
          ? Promise.resolve([{id: 'fa', name: 'A folder', item_ids: []}])
          : new Promise<Folder[]>((resolve) => {
              release = resolve;
            });
      }
      return Promise.resolve([{id: 'fb', name: 'B folder', item_ids: []}]);
    });
    const items = [{id: 'i', name: 'Item'}],
      changed = vi.fn(async () => {}),
      child = (shown: any[], membership: any) => (
        <div>
          {shown.map((item) => (
            <span key={item.id}>{membership(item)}</span>
          ))}
        </div>
      );
    const result = render(
      <FolderBrowser scope="a" items={items} request={request} onContentsChanged={changed}>
        {child}
      </FolderBrowser>,
    );
    await screen.findByRole('option', {name: 'A folder'});
    fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
    fireEvent.change(screen.getByLabelText('Folder name'), {target: {value: 'X'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    await waitFor(() => expect(loads).toBe(2));
    result.rerender(
      <FolderBrowser scope="b" items={items} request={request} onContentsChanged={changed}>
        {child}
      </FolderBrowser>,
    );
    await screen.findByRole('option', {name: 'B folder'});
    release([{id: 'late', name: 'Late A folder', item_ids: []}]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('option', {name: 'Late A folder'})).toBeNull();
    expect(screen.getByRole('option', {name: 'B folder'})).toBeInTheDocument();
  });
  it('does not apply a stale delete-review reload after the dialog was dismissed and reopened', async () => {
    const folders = [{id: 'one', name: 'First', item_ids: ['a']}];
    let slow: null | ((value: Folder[]) => void) = null;
    let hold = false;
    const request = vi.fn((_path: string) =>
      hold
        ? new Promise<Folder[]>((resolve) => {
            slow = resolve;
          })
        : Promise.resolve(structuredClone(folders)),
    );
    render2(request);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    const dialog = await screen.findByRole('dialog');
    hold = true;
    fireEvent.click(within(dialog).getByRole('button', {name: 'Reload review'}));
    expect(within(dialog).getByRole('button', {name: 'Cancel'})).toBeDisabled();
    expect(within(dialog).getByRole('button', {name: 'Delete folder'})).toBeDisabled();
    fireEvent.keyDown(document, {key: 'Escape'});
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    hold = false;
    slow!([{id: 'one', name: 'First', item_ids: ['a', 'b']}]);
    await waitFor(() => expect(within(dialog).getByRole('button', {name: 'Cancel'})).toBeEnabled());
  });
  it('shows a refresh error but keeps the mutation result when the follow-up refresh fails', async () => {
    let fail = false;
    let folders: Folder[] = [];
    const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
      if (method === 'POST') {
        folders = [{id: 'n', name: body.name, item_ids: []}];
        fail = true;
        return {ok: true};
      }
      if (fail) throw new Error('Refresh failed');
      return structuredClone(folders);
    });
    render2(request);
    await screen.findByRole('option', {name: 'All folders'});
    fireEvent.click(screen.getByRole('button', {name: 'New folder'}));
    fireEvent.change(screen.getByLabelText('Folder name'), {target: {value: 'N'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Refresh failed');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', {name: 'New folder'})).toBeDisabled();
    fail = false;
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await screen.findByRole('option', {name: 'N'});
  });
  it('prevents opening other folder actions while a delete review is loading', async () => {
    let release: (value: Folder[]) => void = () => {};
    let hold = false;
    const request = vi.fn((_path: string) =>
      hold
        ? new Promise<Folder[]>((resolve) => {
            release = resolve;
          })
        : Promise.resolve([{id: 'one', name: 'First', item_ids: ['a']}]),
    );
    render2(request);
    await screen.findByRole('option', {name: 'First'});
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    hold = true;
    fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
    expect(screen.getByRole('button', {name: 'Rename folder'})).toBeDisabled();
    expect(screen.getByRole('button', {name: 'New folder'})).toBeDisabled();
    expect(screen.getByRole('button', {name: 'Manage folders for Alpha'})).toBeDisabled();
    expect(screen.getByLabelText('Folder view')).toBeDisabled();
    hold = false;
    release([{id: 'one', name: 'First', item_ids: ['a']}]);
    await screen.findByRole('dialog');
  });
});

it('refreshes external memberships and preserves an open delete review', async () => {
  const folders: Folder[] = [{id: 'one', name: 'First', item_ids: ['a']}];
  const request = vi.fn(async () => structuredClone(folders));
  render(
    <FolderBrowser
      scope="characters"
      items={[
        {id: 'a', name: 'Alpha'},
        {id: 'b', name: 'Beta'},
      ]}
      request={request}
      onContentsChanged={async () => {}}
    >
      {(items, membership) => (
        <div>
          {items.map((i) => (
            <div key={i.id}>
              {i.name}
              {membership(i)}
            </div>
          ))}
        </div>
      )}
    </FolderBrowser>,
  );
  await screen.findByRole('option', {name: 'First'});
  folders[0].item_ids = ['b'];
  fireEvent.focus(window);
  await waitFor(() => {
    fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'one'}});
    expect(screen.queryByText('Alpha')).toBeNull();
  });
  fireEvent.click(screen.getByRole('button', {name: 'Manage folders for Beta'}));
  const membership = await screen.findByRole('dialog');
  expect(within(membership).getByLabelText('Move to folder')).toHaveValue('one');
  fireEvent.click(within(membership).getByRole('button', {name: 'Cancel'}));
  fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
  const review = await screen.findByRole('dialog');
  folders[0].item_ids = ['a'];
  fireEvent.focus(window);
  fireEvent.click(within(review).getByLabelText('Delete selected contents as well'));
  expect(within(review).getByLabelText('Beta')).toBeInTheDocument();
  expect(within(review).queryByLabelText('Alpha')).toBeNull();
});

it('reviews linked descendants before atomically deleting a character folder', async () => {
  const calls: {path: string; method: string; body: any}[] = [];
  let folders = [{id: 'folder', name: 'Family', item_ids: ['root']}];
  const request = vi.fn(async (path: string, method = 'GET', body?: any) => {
    calls.push({path, method, body});
    if (method === 'GET') return folders;
    if (path === '/projects/bulk-trash/preview')
      return {
        selected: [{id: 'root', name: 'Root'}],
        affected: [
          {id: 'root', name: 'Root', trashed: false},
          {id: 'child', name: 'Child', trashed: false},
        ],
        boundary: [
          {
            id: 'child',
            name: 'Child',
            parent_id: 'root',
            descendants: [],
            card_count: 0,
            reference_count: 0,
          },
        ],
        blockers: [],
        version: 'v1',
      };
    if (path === '/projects/bulk-trash/apply') folders = [];
    return {ok: true};
  });
  const changed = vi.fn(async () => {});
  render(
    <FolderBrowser
      scope="characters"
      items={[{id: 'root', name: 'Root'}]}
      request={request}
      onContentsChanged={changed}
    >
      {(items) => <div>{items.map((item) => item.name)}</div>}
    </FolderBrowser>,
  );
  await screen.findByRole('option', {name: 'Family'});
  fireEvent.change(screen.getByLabelText('Folder view'), {target: {value: 'folder'}});
  fireEvent.click(screen.getByRole('button', {name: 'Delete folder'}));
  const folderDialog = await screen.findByRole('dialog', {name: 'Delete folder: Family'});
  fireEvent.click(within(folderDialog).getByLabelText('Delete selected contents as well'));
  fireEvent.click(within(folderDialog).getByRole('button', {name: 'Delete folder'}));
  const bulkDialog = await screen.findByRole('dialog', {name: 'Move selected characters to trash'});
  expect(await within(bulkDialog).findByText(/Child/)).toBeInTheDocument();
  expect(within(bulkDialog).getByText(/The folder will also be deleted/)).toBeInTheDocument();
  const cancel = within(bulkDialog).getByRole('button', {name: 'Cancel'});
  const confirm = within(bulkDialog).getByRole('button', {name: 'Move to trash'});
  cancel.focus();
  fireEvent.keyDown(cancel, {key: 'Tab', shiftKey: true});
  expect(confirm).toHaveFocus();
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(calls.some((call) => call.path === '/projects/bulk-trash/apply')).toBe(true),
  );
  const applied = calls.find((call) => call.path === '/projects/bulk-trash/apply')!;
  expect(applied.body.folder_review).toMatchObject({
    folder_id: 'folder',
    delete_item_ids: ['root'],
  });
  expect(applied.body.detach_ids).toEqual(['child']);
});
