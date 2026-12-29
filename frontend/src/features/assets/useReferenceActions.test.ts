// @vitest-environment jsdom
import {act, cleanup, renderHook} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {useReferenceActions} from './useReferenceActions';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const file = new File(['image'], 'image.png');
const asset = {id: 'image', name: file.name, path: file.name, role: 'character'};

function setup(version?: string) {
  const request = vi.fn(async (_url: string, _options: RequestInit) => ({ok: true, status: 204}));
  vi.stubGlobal('fetch', request);
  const save = vi.fn(async (): Promise<string | undefined> => 'saved');
  const active = vi.fn(() => 'child');
  const {result} = renderHook(() =>
    useReferenceActions({
      project: {
        id: 'child',
        name: 'Child',
        variant: {mode: 'linked', parent_id: 'root'},
        linked_version: version,
        instructions: '',
        cards: [],
        assets: [asset],
        runs: [],
      },
      projects: [],
      settings: {
        instructions: '',
        comfyui_url: '',
        openai_model: null,
        open_character_on_startup: false,
      },
      providers: [],
      workflows: [],
      saveBeforeNavigation: save,
      getActiveProject: active,
      refresh: vi.fn(),
      setBusy: vi.fn(),
      setNotice: vi.fn(),
    }),
  );
  return {result, request, save, active};
}

it('uses saved or displayed versions directly for uploads, removals and reuse', async () => {
  const {result, request, save} = setup('displayed');
  await result.current.upload('character', file);
  save.mockResolvedValueOnce(undefined);
  await result.current.removeReference({...asset, linked: {inherited: true, origin_id: 'link'}});
  await result.current.removeReference(asset);
  act(() => result.current.selectReference(asset));
  const selection = result.current.referenceSelection;
  if (!selection) throw new Error('Expected a reference selection');
  await selection.onConfirm('character', null, []);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/api/projects/child/assets',
    '/api/projects/child/linked-items/references/visibility',
    '/api/projects/child/linked-references/image/remove',
    '/api/projects/child/assets/image/reference',
  ]);
  expect((request.mock.calls[0][1].body as FormData).get('expected_version')).toBe('saved');
  expect(
    request.mock.calls.slice(1).map(([, options]) => JSON.parse(String(options.body))),
  ).toEqual([
    {expected_version: 'displayed', origin_id: 'link', hidden: true},
    {expected_version: 'saved'},
    expect.objectContaining({expected_version: 'saved'}),
  ]);
});

it('does not fetch a newer version or submit after navigation during a save', async () => {
  const {result, request, save, active} = setup();
  save.mockResolvedValueOnce(undefined);
  await expect(result.current.upload('character', file)).rejects.toThrow();
  save.mockImplementationOnce(async () => {
    active.mockReturnValue('other');
    return 'saved';
  });
  await result.current.removeReference(asset);
  expect(request).not.toHaveBeenCalled();
});
