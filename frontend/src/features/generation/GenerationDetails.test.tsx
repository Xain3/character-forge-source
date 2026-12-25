// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {assetGenerationRun, GenerationDetails} from './GenerationDetails';
import {VersionHistory} from './GenerationControls';
import {App} from '../../main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});
const run = {
  id: 'r1',
  card_id: 'c1',
  title: 'Portrait',
  status: 'completed',
  message: 'Complete',
  outputs: ['i1'],
  selected: 'i1',
  created: '2026-11-23T20:15:00Z',
  revision_of: 'original',
  source_asset_id: 'previous',
  snapshot: {
    references: [
      {id: 'layout', role: 'composition'},
      {id: 'palette', role: 'style'},
      {id: 'identity', role: 'character1'},
    ],
    prompt: 'Change only the cloak to blue',
    card: {prompt: 'Original portrait', parameters: {quality: 'high'}},
    feedback: 'Change only the cloak to blue',
    model: 'saved-model',
  },
};
const asset = {id: 'i1', role: 'output', name: 'Portrait', path: 'image.png', run_id: 'r1'};

describe('saved generation details', () => {
  it('shows effective and original prompts and read-only complete metadata with keyboard dismissal', () => {
    render(<GenerationDetails title="Portrait" run={run} asset={asset} />);
    const trigger = screen.getByRole('button', {name: 'Generation details for Portrait'});
    fireEvent.click(trigger);
    expect(screen.getByRole('menu').parentElement).toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('menuitem', {name: 'View prompt'}));
    fireEvent.keyDown(document.activeElement!, {key: 'ArrowDown'});
    expect(document.activeElement).toBe(screen.getByRole('menuitem', {name: 'View Metadata'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View prompt'}));
    const prompt = screen.getByRole('dialog', {name: 'Prompt: Portrait'});
    expect(
      within(prompt).getByRole('heading', {name: 'Request prompt'}).nextElementSibling?.textContent,
    ).toBe(run.snapshot.prompt);
    expect(
      within(prompt).getByRole('heading', {name: 'Card prompt'}).nextElementSibling?.textContent,
    ).toBe('Original portrait');
    expect(within(prompt).getByRole('heading', {name: 'Edit instructions'})).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', {name: 'View Metadata'}));
    const metadata = screen.getByRole('dialog', {name: 'Metadata: Portrait'});
    expect(
      within(metadata).getByText('Composition reference').parentElement?.textContent,
    ).toContain('layout');
    expect(within(metadata).getByText('Style reference').parentElement?.textContent).toContain(
      'palette',
    );
    expect(within(metadata).getByText('Character reference').parentElement?.textContent).toContain(
      'identity',
    );
    expect(JSON.parse(metadata.querySelector('pre')!.textContent!)).toEqual({asset, run});
    expect(within(metadata).queryByRole('textbox')).toBeNull();
    const close = within(metadata).getByRole('button', {name: 'Close generation details'});
    fireEvent.keyDown(close, {key: 'Tab', shiftKey: true});
    expect(document.activeElement).toBe(metadata.querySelector('[tabindex="0"]'));
    fireEvent.keyDown(document.activeElement!, {key: 'Tab'});
    expect(document.activeElement).toBe(close);
  });
  it('reports absent or legacy prompt data without inventing a prompt', () => {
    const view = render(<GenerationDetails title="Import" asset={{id: 'import'}} />);
    fireEvent.click(screen.getByRole('button', {name: 'Generation details for Import'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View prompt'}));
    expect(screen.getByText('No saved prompt is available for this asset.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close generation details'}));
    fireEvent.click(screen.getByRole('button', {name: 'Generation details for Import'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View Metadata'}));
    expect(screen.getByText('No generation run is associated with this asset.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close generation details'}));
    view.rerender(
      <GenerationDetails
        title="Import"
        run={{id: 'legacy', snapshot: {card: {prompt: 'Legacy card text'}}}}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Generation details for Import'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View prompt'}));
    expect(screen.getByText('Legacy card text')).toBeTruthy();
    expect(screen.queryByRole('heading', {name: 'Request prompt'})).toBeNull();
  });
  it('resolves finished image provenance and safely handles missing or cyclic sources', () => {
    const token = {id: 'token', source_id: asset.id},
      nested = {id: 'nested', source_id: 'token'};
    expect(assetGenerationRun(nested, [asset, token, nested], [run])).toBe(run);
    expect(assetGenerationRun({id: 'missing', run_id: 'absent'}, [asset], [run])).toBeUndefined();
    expect(
      assetGenerationRun(
        {id: 'a', source_id: 'b'},
        [
          {id: 'b', source_id: 'a'},
          {id: 'a', source_id: 'b'},
        ],
        [run],
      ),
    ).toBeUndefined();
  });
  it('keeps version history open when the saved prompt dialog is dismissed, including unavailable images', () => {
    render(
      <VersionHistory
        cardId="c1"
        title="Portrait"
        runs={[run]}
        assets={[{...asset, role: 'deleted'}]}
        busy={false}
        onMainImage={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Version history for Portrait'}));
    fireEvent.click(screen.getByRole('button', {name: /Generation details for Series 1/}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View prompt'}));
    expect(screen.getByText('Original portrait')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', {name: 'Close generation details'}), {
      key: 'Escape',
    });
    expect(screen.getByRole('dialog', {name: 'Version history: Portrait'})).toBeTruthy();
    expect(screen.getByText('Image unavailable')).toBeTruthy();
  });
  it('wires gallery menus to each asset and the original generation for finished tokens', async () => {
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    const token = {
      id: 'token',
      name: 'Finished token',
      role: 'finished',
      path: 'token.png',
      source_id: 'i1',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: unknown = [];
        if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/image-tags/assets?include_trashed=false')
          data = [asset, token].map((item) => ({...item, project_id: 'p'}));
        else if (url === '/api/projects/p')
          data = {
            id: 'p',
            name: 'Hero',
            instructions: '',
            cards: [],
            assets: [asset, token],
            runs: [run],
          };
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: /Asset gallery/}));
    fireEvent.click(
      await screen.findByRole('button', {name: 'Generation details for Finished token'}),
    );
    fireEvent.click(screen.getByRole('menuitem', {name: 'View prompt'}));
    expect(screen.getByRole('dialog', {name: 'Prompt: Finished token'})).toBeTruthy();
    expect(screen.getByText('Original portrait')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close generation details'}));
    fireEvent.click(screen.getByRole('button', {name: 'Generation details for Portrait'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'View Metadata'}));
    expect(JSON.parse(screen.getByRole('dialog').querySelector('pre')!.textContent!)).toEqual({
      asset,
      run,
    });
  });
  it('confirms gallery deletion, reports a rejected deletion, and refreshes the gallery', async () => {
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal('confirm', confirm);
    let present = true;
    let reject = true;
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      let data: unknown = [];
      if (url === '/api/assets/imported' && options?.method === 'DELETE') {
        if (reject) return {ok: false, json: async () => ({detail: 'Image is in use'})};
        present = false;
        data = {ok: true};
      } else if (url === '/api/settings')
        data = {instructions: '', comfyui_url: '', openai_model: null};
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/image-tags/assets?include_trashed=false')
        data = present ? [{id: 'imported', name: 'Imported', role: 'source', project_id: 'p'}] : [];
      else if (url === '/api/projects/p')
        data = {
          id: 'p',
          name: 'Hero',
          instructions: '',
          cards: [],
          runs: [],
          assets: present
            ? [{id: 'imported', name: 'Imported', role: 'source', path: 'image.png'}]
            : [],
        };
      return {ok: true, json: async () => data};
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: /Asset gallery/}));
    await screen.findByRole('button', {name: 'Generation details for Imported'});
    const openMenu = () =>
      fireEvent.click(screen.getByRole('button', {name: 'Generation details for Imported'}));
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image'}));
    expect(confirm).toHaveBeenCalledWith('Permanently delete Imported? This cannot be undone.');
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/assets/imported')).toBe(false);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image'}));
    expect(await screen.findByText('Image is in use')).toBeTruthy();
    expect(screen.getByRole('heading', {name: 'Imported'})).toBeTruthy();
    reject = false;
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image'}));
    await waitFor(() => expect(screen.queryByRole('heading', {name: 'Imported'})).toBeNull());
  });

  it.each(['folders', 'project'])(
    'keeps a deleted image hidden when the %s refresh fails',
    async (failure) => {
      vi.stubGlobal(
        'EventSource',
        class {
          close() {}
        },
      );
      vi.stubGlobal(
        'confirm',
        vi.fn(() => true),
      );
      let deleted = false;
      let failRefresh = true;
      const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
        if (url === '/api/assets/imported' && options?.method === 'DELETE') {
          deleted = true;
          return {ok: true, json: async () => ({ok: true})};
        }
        if (
          deleted &&
          failRefresh &&
          ((failure === 'folders' && url === '/api/folders/p') ||
            (failure === 'project' && url === '/api/projects/p'))
        ) {
          failRefresh = false;
          return {ok: false, json: async () => ({detail: 'Refresh failed'})};
        }
        let data: unknown = [];
        if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
        else if (url === '/api/image-tags/assets?include_trashed=false')
          data = deleted
            ? []
            : [{id: 'imported', name: 'Imported', role: 'source', project_id: 'p'}];
        else if (url === '/api/projects/p')
          data = {
            id: 'p',
            name: 'Hero',
            instructions: '',
            cards: [],
            runs: [],
            assets: deleted
              ? []
              : [{id: 'imported', name: 'Imported', role: 'source', path: 'image.png'}],
          };
        return {ok: true, json: async () => data};
      });
      vi.stubGlobal('fetch', fetchMock);
      render(<App />);
      fireEvent.click(await screen.findByRole('button', {name: /Asset gallery/}));
      fireEvent.click(await screen.findByRole('button', {name: 'Generation details for Imported'}));
      fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image'}));
      expect(await screen.findByText('Refresh failed')).toBeTruthy();
      expect(screen.queryByRole('heading', {name: 'Imported'})).toBeNull();
      fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
      await waitFor(() => expect(screen.queryByText('Refresh failed')).toBeNull());
      expect(screen.queryByRole('heading', {name: 'Imported'})).toBeNull();
      expect(
        fetchMock.mock.calls.filter(
          ([url, options]) => url === '/api/assets/imported' && options?.method === 'DELETE',
        ),
      ).toHaveLength(1);
    },
  );

  it('refreshes a stale gallery after the image was deleted elsewhere', async () => {
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    let remoteDeleted = false;
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/assets/imported' && options?.method === 'DELETE') {
        remoteDeleted = true;
        return {
          ok: false,
          json: async () => ({detail: 'Only gallery images can be deleted here.'}),
        };
      }
      let data: unknown = [];
      if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/image-tags/assets?include_trashed=false')
        data = remoteDeleted
          ? []
          : [{id: 'imported', name: 'Imported', role: 'source', project_id: 'p'}];
      else if (url === '/api/projects/p')
        data = {
          id: 'p',
          name: 'Hero',
          instructions: '',
          cards: [],
          runs: [],
          assets: remoteDeleted
            ? []
            : [{id: 'imported', name: 'Imported', role: 'source', path: 'image.png'}],
        };
      return {ok: true, json: async () => data};
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: /Asset gallery/}));
    fireEvent.click(await screen.findByRole('button', {name: 'Generation details for Imported'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image'}));
    expect(await screen.findByText('Only gallery images can be deleted here.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('heading', {name: 'Imported'})).toBeNull());
  });

  it('does not restore a deleted image when an older project refresh finishes late', async () => {
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    const image = {id: 'imported', name: 'Imported', role: 'source', path: 'image.png'};
    let deleted = false;
    let holdRefresh = false;
    let releaseRefresh!: (value: {ok: boolean; json: () => Promise<unknown>}) => void;
    const oldRefresh = new Promise<{ok: boolean; json: () => Promise<unknown>}>((resolve) => {
      releaseRefresh = resolve;
    });
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/assets/imported' && options?.method === 'DELETE') {
        deleted = true;
        return {ok: true, json: async () => ({ok: true})};
      }
      if (deleted && url === '/api/folders/p')
        return {ok: false, json: async () => ({detail: 'Refresh failed'})};
      if (holdRefresh && url === '/api/projects/p') return oldRefresh;
      let data: unknown = [];
      if (url === '/api/settings') data = {instructions: '', comfyui_url: '', openai_model: null};
      else if (url === '/api/projects') data = [{id: 'p', name: 'Hero'}];
      else if (url === '/api/image-tags/assets?include_trashed=false')
        data = deleted ? [] : [{...image, project_id: 'p'}];
      else if (url === '/api/projects/p')
        data = {id: 'p', name: 'Hero', instructions: '', cards: [], runs: [], assets: [image]};
      return {ok: true, json: async () => data};
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: /Asset gallery/}));
    expect(await screen.findByRole('heading', {name: 'Imported'})).toBeTruthy();
    const projectRequests = fetchMock.mock.calls.filter(
      ([url]) => url === '/api/projects/p',
    ).length;
    holdRefresh = true;
    fireEvent(window, new Event('storage'));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/projects/p')).toHaveLength(
        projectRequests + 1,
      ),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Generation details for Imported'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image'}));
    expect(await screen.findByText('Refresh failed')).toBeTruthy();
    await act(async () => {
      releaseRefresh({
        ok: true,
        json: async () => ({
          id: 'p',
          name: 'Hero',
          instructions: '',
          cards: [],
          runs: [],
          assets: [image],
        }),
      });
      await oldRefresh;
    });
    expect(screen.queryByRole('heading', {name: 'Imported'})).toBeNull();
  });
});
