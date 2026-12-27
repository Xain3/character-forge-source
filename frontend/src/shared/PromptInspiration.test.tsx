// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {PromptImages, PromptInspiration} from './PromptInspiration';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('offers a reused image once and loads the original for prompt inspiration', async () => {
  const link = {
    id: 'link',
    asset_id: 'image',
    name: 'Crescent',
    path: 'image.png',
    role: 'character',
  };
  const project = {
    id: 'p',
    name: 'Mira',
    instructions: '',
    cards: [],
    runs: [],
    assets: [],
    reference_links: [link, {...link, id: 'second', role: 'style'}],
  };
  const change = vi.fn();
  const fetchImage = vi.fn().mockResolvedValue({blob: async () => new Blob()});
  vi.stubGlobal('fetch', fetchImage);
  vi.stubGlobal('createImageBitmap', async () => ({width: 1, height: 1, close: vi.fn()}));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,abc');
  render(
    <PromptImages.Provider value={true}>
      <PromptInspiration
        project={project}
        value={{fields: []}}
        change={change}
        busy={false}
        setBusy={vi.fn()}
      />
    </PromptImages.Provider>,
  );
  fireEvent.click(document.querySelector('summary')!);
  const image = screen.getByRole('img', {name: /Crescent/});
  expect(image.getAttribute('src')).toBe('/api/assets/image/file');
  fireEvent.click(image);
  expect(fetchImage).toHaveBeenCalledWith('/api/assets/image/file');
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith({fields: [], image: 'abc', preview: 'image'}),
  );
});
