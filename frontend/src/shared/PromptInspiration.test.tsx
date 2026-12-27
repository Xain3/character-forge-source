// @vitest-environment jsdom
import {useState} from 'react';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {type Inspiration, PromptImages, PromptInspiration} from './PromptInspiration';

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
  mockImagePreparation();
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

function mockImagePreparation() {
  vi.stubGlobal('createImageBitmap', async () => ({width: 1, height: 1, close: vi.fn()}));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,abc');
}

function InspirationPicker({enabled = true}: {enabled?: boolean}) {
  const [value, change] = useState<Inspiration>({fields: []});
  const [busy, setBusy] = useState(false);
  return (
    <PromptImages.Provider value={enabled}>
      <PromptInspiration
        project={null}
        value={value}
        change={change}
        busy={busy}
        setBusy={setBusy}
      />
    </PromptImages.Provider>
  );
}

it('uses the reference tile to add, replace and remove one local image', async () => {
  mockImagePreparation();
  render(<InspirationPicker />);
  fireEvent.click(document.querySelector('summary')!);
  const select = (label: string) =>
    fireEvent.change(screen.getByLabelText(label), {
      target: {files: [new File(['image'], 'image.png', {type: 'image/png'})]},
    });
  select('Add image');
  const current = await screen.findByRole('img', {name: 'Uploaded reference'});
  expect(current.getAttribute('src')).toBe('data:image/jpeg;base64,abc');
  expect(screen.queryByLabelText('Add image')).toBeNull();
  vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementationOnce(() => {
    throw new Error();
  });
  select('Replace image');
  await screen.findByRole('alert');
  expect(current.getAttribute('src')).toBe('data:image/jpeg;base64,abc');
  vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockReturnValueOnce(
    'data:image/jpeg;base64,def',
  );
  select('Replace image');
  await waitFor(() => expect(current.getAttribute('src')).toBe('data:image/jpeg;base64,def'));
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Remove image'}));
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByLabelText('Add image')).toBeTruthy();
});

it('keeps the image controls unavailable when the model disables images', () => {
  render(<InspirationPicker enabled={false} />);
  fireEvent.click(document.querySelector('summary')!);
  expect(screen.getByText('Image input is disabled for this prompt model.')).toBeTruthy();
  expect(screen.queryByLabelText('Add image')).toBeNull();
});
