// @vitest-environment jsdom
/// <reference types="vite/client" />
import React from 'react';
import {afterEach, describe, expect, it, onTestFinished, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {GenerationControls, PromptPreview, VersionHistory} from './GenerationControls';
import {cardMainImage, generationSeries, generationVersions} from './versions';
import {App} from '../../main';
import generationStyles from '../../styles/generation-controls.css?raw';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});
const runs = [
  {
    id: 'r1',
    card_id: 'a',
    status: 'completed',
    message: 'Complete',
    outputs: ['i1'],
    selected: 'i1',
  },
  {
    id: 'r2',
    card_id: 'a',
    status: 'completed',
    message: 'Complete',
    outputs: ['i2'],
    selected: 'i2',
  },
  {
    id: 'r3',
    card_id: 'a',
    series_id: 'r3',
    status: 'completed',
    message: 'Complete',
    outputs: ['i3'],
    selected: 'i3',
  },
];
const assets = runs.map((run, i) => ({
  id: 'i' + (i + 1),
  role: 'output',
  name: 'Pose',
  path: 'image.png',
  run_id: run.id,
}));

describe('card version controls', () => {
  it('collapses unsuccessful attempts and shows local creation dates for versions and attempts', () => {
    const history = [
      {...runs[0], created: '2026-11-23T20:15:00'},
      {
        ...runs[1],
        id: 'failed',
        status: 'failed',
        outputs: [],
        message: 'Provider failed',
        created: '2026-11-23T21:16:00+00:00',
      },
      {
        ...runs[1],
        id: 'cancelled',
        status: 'cancelled',
        outputs: [],
        message: 'Cancelled locally',
        created: '2026-11-23T22:17:00Z',
      },
    ];
    render(
      <VersionHistory
        cardId="a"
        title="Pose"
        runs={history}
        assets={assets.slice(0, 1)}
        imageId="i1"
        busy={false}
        onMainImage={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Version history for Pose'}));
    const dialog = screen.getByRole('dialog');
    const details = within(dialog)
      .getByText('Failed and cancelled attempts (2)')
      .closest('details')!;
    expect(details.open).toBe(false);
    expect(details.contains(within(dialog).getByRole('heading', {name: /failed/}))).toBe(true);
    fireEvent.click(within(dialog).getByText('Failed and cancelled attempts (2)'));
    expect(details.open).toBe(true);
    expect(within(dialog).getByRole('heading', {name: /failed/})).toBeTruthy();
    expect(within(dialog).getByRole('heading', {name: /cancelled/})).toBeTruthy();
    const dates = Array.from(dialog.querySelectorAll('time'));
    expect(dates.map((date) => date.dateTime)).toEqual([
      '2026-11-23T20:15:00.000Z',
      '2026-11-23T22:17:00.000Z',
      '2026-11-23T21:16:00.000Z',
    ]);
    expect(dates[0].textContent).toBe(
      new Date('2026-11-23T20:15:00Z').toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    );
  });
  it('labels generation according to the displayed image, including cleared previews', () => {
    const props = {title: 'Pose', runs, busy: false, onGenerate: vi.fn(), onEdit: vi.fn()};
    const view = render(<GenerationControls {...props} runs={[]} />);
    expect(screen.getByRole('button', {name: 'Generate'})).toBeTruthy();
    view.rerender(<GenerationControls {...props} imageId="i1" />);
    expect(screen.getByRole('button', {name: 'Regenerate'})).toBeTruthy();
    view.rerender(<GenerationControls {...props} />);
    fireEvent.click(screen.getByRole('button', {name: 'Generate'}));
    expect(screen.getByRole('dialog', {name: 'Generate: Pose'})).toBeTruthy();
  });
  it('numbers versions within series and chooses the newest completed series, not the highest version', () => {
    const versions = generationVersions(assets, runs),
      series = generationSeries(runs);
    expect([...versions.values()]).toEqual([1, 2, 1]);
    expect([...series.values()]).toEqual([1, 1, 2]);
    expect(cardMainImage({id: 'a'}, runs, assets)).toBe('i3');
    expect(cardMainImage({id: 'a', main_image_id: 'i1'}, runs, assets)).toBe('i1');
    expect(
      cardMainImage(
        {id: 'a'},
        [...runs, {...runs[2], id: 'r4', series_id: 'r4', outputs: [], status: 'queued'}],
        assets,
      ),
    ).toBeUndefined();
    const editing = [
      ...runs,
      {...runs[0], id: 'edit', outputs: [], source_asset_id: 'i1', status: 'queued'},
    ];
    expect(cardMainImage({id: 'a'}, editing, assets)).toBe('i1');
    expect(
      cardMainImage({id: 'a', cleared_output_ids: ['i1', 'i2', 'i3']}, editing, assets),
    ).toBeUndefined();
    expect(
      generationVersions([{...assets[0], role: 'deleted'}, ...assets.slice(1)], runs).get('r2'),
    ).toBe(2);
  });
  it('shows thumbnails, unavailable versions, and non-destructive image selection', async () => {
    const onMainImage = vi.fn().mockResolvedValue(undefined);
    render(
      <VersionHistory
        cardId="a"
        title="Pose"
        runs={runs}
        assets={[{...assets[0], role: 'deleted'}, ...assets.slice(1)]}
        imageId="i3"
        busy={false}
        onMainImage={onMainImage}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Version history for Pose'}));
    const dialog = screen.getByRole('dialog', {name: 'Version history: Pose'});
    expect(within(dialog).getByText('Image unavailable')).toBeTruthy();
    expect(within(dialog).getAllByRole('img')).toHaveLength(2);
    expect(within(dialog).getByText(/pipeline result selections are unchanged/)).toBeTruthy();
    const choices = within(dialog).getAllByRole('button', {name: 'Use as main image'});
    expect(choices.filter((button) => (button as HTMLButtonElement).disabled)).toHaveLength(1);
    fireEvent.click(choices.find((button) => !(button as HTMLButtonElement).disabled)!);
    await waitFor(() => expect(onMainImage).toHaveBeenCalledWith('i2'));
    fireEvent.error(within(dialog).getByRole('img', {name: 'Series 1 v2'}));
    expect(within(dialog).getAllByText('Image unavailable')).toHaveLength(2);
  });
  it('confirms a new series and requests edit instructions for the displayed source image', async () => {
    const onGenerate = vi.fn().mockResolvedValue(undefined),
      onEdit = vi.fn().mockRejectedValue(new Error('Model does not support edits'));
    render(
      <GenerationControls
        title="Pose"
        runs={runs}
        imageId="i1"
        busy={false}
        onGenerate={onGenerate}
        onEdit={onEdit}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Regenerate'}));
    expect(onGenerate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').textContent).toContain('Previous series and images stay');
    fireEvent.click(screen.getByRole('button', {name: 'Start new series'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onGenerate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', {name: 'Edit image'}));
    expect((screen.getByRole('button', {name: 'Apply edit'}) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByRole('img').getAttribute('src')).toBe('/api/assets/i1/file');
    fireEvent.change(screen.getByLabelText('Edit instructions'), {
      target: {value: '  Change only the cloak  '},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Apply edit'}));
    expect((await screen.findByRole('alert')).textContent).toBe('Model does not support edits');
    expect(onEdit).toHaveBeenCalledWith('r1', 'i1', 'Change only the cloak');
  });
  it('preserves the displayed image on cancellation or failure and retries refresh without uploading', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('Invalid image')).mockResolvedValue('new');
    const refresh = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValue(undefined);
    render(
      <GenerationControls
        title="Pose"
        runs={runs}
        imageId="i1"
        busy={false}
        onGenerate={vi.fn()}
        onEdit={vi.fn()}
        imageUpload={{save, refresh}}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Regenerate'}));
    const dialog = within(screen.getByRole('dialog'));
    const input = dialog.getByLabelText('Upload image', {selector: 'input'});
    const file = new File(['image'], 'portrait.png', {type: 'image/png'});
    const uploadButton = dialog.getByRole('button', {name: 'Upload image'});
    expect(uploadButton).toBeEnabled();
    expect(uploadButton).toHaveAttribute('title', 'Upload image');
    expect(dialog.getByRole('button', {name: 'Expand image: Pose'})).not.toContainElement(
      uploadButton,
    );
    fireEvent.change(input, {target: {files: []}});
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(input, {target: {files: [file]}});
    expect(dialog.getByRole('status')).toHaveTextContent('Uploading image');
    expect(dialog.getByRole('button', {name: 'Start new series'})).toBeDisabled();
    expect(await dialog.findByRole('alert')).toHaveTextContent('Could not upload the image');
    expect(dialog.getByRole('img', {name: 'Current image: Pose'})).toHaveAttribute(
      'src',
      '/api/assets/i1/file',
    );

    fireEvent.change(input, {target: {files: [file]}});
    expect(await dialog.findByRole('alert')).toHaveTextContent('The image was saved');
    expect(dialog.getByRole('img')).toHaveAttribute('src', '/api/assets/new/file');
    fireEvent.click(dialog.getByRole('button', {name: 'Refresh card'}));
    expect(await dialog.findByText('Image uploaded as a new version.')).toHaveAttribute(
      'role',
      'status',
    );
    expect(save.mock.calls).toEqual([[file], [file]]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });
  it('reserves enough height for the upload button when the thumbnail is shallow', () => {
    const styles = document.createElement('style');
    styles.textContent = generationStyles;
    document.head.append(styles);
    onTestFinished(() => styles.remove());
    render(
      <GenerationControls
        title="Pose"
        runs={runs}
        imageId="i1"
        busy={false}
        onGenerate={vi.fn()}
        onEdit={vi.fn()}
        imageUpload={{save: vi.fn(), refresh: vi.fn()}}
      />,
    );

    fireEvent.click(screen.getByRole('button', {name: 'Regenerate'}));
    const upload = screen.getByRole('button', {name: 'Upload image'});
    const frame = upload.parentElement!;
    const controlStyle = getComputedStyle(upload);
    expect(controlStyle.position).toBe('absolute');
    expect(parseFloat(controlStyle.right)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(controlStyle.bottom)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(getComputedStyle(frame).minHeight)).toBeGreaterThanOrEqual(
      parseFloat(controlStyle.height) + parseFloat(controlStyle.bottom),
    );
  });

  it.each(['Escape', 'backdrop', 'close button'])(
    'dismisses the lightbox with %s and returns focus to the same image',
    (dismissal) => {
      // Emulate the native dialog methods that jsdom does not implement.
      const prototype = HTMLDialogElement.prototype;
      for (const [name, method] of Object.entries({
        showModal(this: HTMLDialogElement) {
          this.open = true;
          this.querySelector('button')?.focus();
        },
        close(this: HTMLDialogElement) {
          this.open = false;
        },
      })) {
        const original = Object.getOwnPropertyDescriptor(prototype, name);
        Object.defineProperty(prototype, name, {configurable: true, value: method});
        onTestFinished(() => {
          if (original) Object.defineProperty(prototype, name, original);
          else Reflect.deleteProperty(prototype, name);
        });
      }
      const save = vi.fn();
      render(
        <GenerationControls
          title="Pose"
          runs={runs}
          imageId="i1"
          busy={false}
          onGenerate={vi.fn()}
          onEdit={vi.fn()}
          imageUpload={{save, refresh: vi.fn()}}
        />,
      );

      fireEvent.click(screen.getByRole('button', {name: 'Regenerate'}));
      const guard = screen.getByRole('dialog', {name: 'Regenerate: Pose'});
      const expand = within(guard).getByRole('button', {name: 'Expand image: Pose'});
      const upload = within(guard).getByRole('button', {name: 'Upload image'});
      fireEvent.click(upload);
      expect(screen.queryByRole('dialog', {name: 'Expand image: Pose'})).toBeNull();

      fireEvent.click(expand);
      const lightbox = screen.getByRole('dialog', {name: 'Expand image: Pose'});
      const close = within(lightbox).getByRole('button', {name: 'Close image preview'});
      const image = within(lightbox).getByRole('img');
      expect(close).toHaveFocus();
      expect(image).toHaveAttribute('src', '/api/assets/i1/file');
      fireEvent.click(image);
      expect(lightbox).toBeInTheDocument();

      if (dismissal === 'Escape') {
        fireEvent.keyDown(close, {key: 'Escape'});
        expect(guard).toBeInTheDocument();
        const cancel = new Event('cancel', {cancelable: true});
        fireEvent(lightbox, cancel);
        expect(cancel.defaultPrevented).toBe(true);
      } else {
        fireEvent.click(dismissal === 'backdrop' ? lightbox : close);
      }

      expect(lightbox).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', {name: 'Regenerate: Pose'})).toBe(guard);
      expect(expand).toHaveFocus();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it('warns that editing an existing image uses its original inactive model', () => {
    const source = {
      ...runs[0],
      snapshot: {model: 'old', card: {provider: 'openai', model_override: 'old'}},
    };
    const availability = {
      models: [
        {id: 'old', label: 'Old model', catalogued: true, active: false},
        {id: 'new', label: 'New model', catalogued: true, active: true},
      ],
      modelsLoaded: true,
      openaiConfigured: false,
    };
    render(
      <GenerationControls
        title="Pose"
        runs={[source]}
        imageId="i1"
        busy={false}
        onEdit={vi.fn()}
        availability={availability}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Edit image'}));
    expect(
      screen.getByText(/This image was generated with Old model, which is now inactive/),
    ).toHaveTextContent('Editing it will still try to use that model');
    expect(screen.getByText(/OpenAI is not configured/)).toBeTruthy();
  });
  it('does not claim an unknown historical model is unavailable', () => {
    const source = {...runs[0], snapshot: {model: 'custom', card: {provider: 'openai'}}};
    render(
      <GenerationControls
        title="Pose"
        runs={[source]}
        imageId="i1"
        busy={false}
        onEdit={vi.fn()}
        availability={{models: [], modelsLoaded: true, openaiConfigured: true}}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Edit image'}));
    expect(screen.getByText(/custom, which is not in the model catalog/)).toHaveTextContent(
      'availability cannot be verified',
    );
  });
  it('reveals the full prompt on hover and keyboard focus without opening a modal', () => {
    render(<PromptPreview prompt={'Long prompt '.repeat(60)} />);
    const button = screen.getByRole('button', {name: 'Read full prompt'});
    fireEvent.mouseEnter(button.parentElement!);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('tooltip').parentElement).toBe(document.body);
    fireEvent.keyDown(button, {key: 'Escape'});
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('persists main image changes and sends distinct generation and edit requests through the app', async () => {
    const cards = [
      {
        id: 'a',
        title: 'Pose',
        prompt: 'Original prompt',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
        main_image_id: undefined as string | undefined,
      },
    ];
    const requests: {url: string; body: unknown}[] = [];
    const projectRuns: ((typeof runs)[number] & {
      origin?: 'upload';
      active_run_ids_at_upload?: string[];
    })[] = [
      {
        ...runs[0],
        id: 'blocked',
        status: 'blocked',
        outputs: [],
        message: 'Parent did not complete',
      },
      ...runs,
    ];
    const projectAssets = [...assets];
    let refreshProject: (() => void) | undefined;
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        set onmessage(handler: () => void) {
          refreshProject = handler;
        }
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: {body?: string | FormData} = {}) => {
        let data: unknown = {};
        if (url === '/api/presets') data = {};
        else if (
          url === '/api/primitive-presets' ||
          url === '/api/primitive-presets?include_archived=true'
        )
          data = [];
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
            assets: projectAssets,
            runs: projectRuns,
          };
        else if (url === '/api/projects/p/open') data = {last_opened_at: '2026-01-01'};
        else if (url === '/api/projects/p/cards/a/image' && opts.body instanceof FormData) {
          requests.push({url, body: opts.body});
          projectRuns.push({
            ...runs[2],
            id: 'upload-run',
            outputs: ['uploaded'],
            message: '',
            origin: 'upload',
            active_run_ids_at_upload: ['running'],
          });
          projectAssets.push({...assets[2], id: 'uploaded', run_id: 'upload-run'});
          cards[0].main_image_id = 'uploaded';
          data = {asset_id: 'uploaded'};
        } else {
          const body = typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined;
          requests.push({url, body});
          if (url.endsWith('/main-image')) cards[0].main_image_id = body.asset_id;
        }
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    expect(screen.getByRole('img', {name: /^completed$/i})).toBeVisible();
    expect(screen.queryByText('Parent did not complete')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Version history for Pose'}));
    fireEvent.click(screen.getAllByRole('button', {name: 'Use as main image'})[1]);
    const closeHistory = screen.getByRole('button', {name: 'Close version history'});
    await waitFor(() => expect(closeHistory).toBeEnabled());
    expect(cards[0].main_image_id).toBe('i1');
    fireEvent.click(closeHistory);
    await waitFor(() =>
      expect(screen.getByRole('img', {name: 'Pose'})).toHaveAttribute('src', '/api/assets/i1/file'),
    );
    fireEvent.click(screen.getByRole('button', {name: 'View image for Pose'}));
    const viewer = await screen.findByRole('dialog', {name: 'Image: Pose'});
    const historyTrigger = within(viewer).getByRole('button', {name: 'Version history for Pose'});
    expect(historyTrigger.closest('.image-viewer-title')?.querySelector('h2')?.textContent).toBe(
      'Pose',
    );
    expect(historyTrigger.textContent).toBe('v1');
    const editGroup = within(viewer).getByRole('button', {name: 'Edit image'}).parentElement!;
    expect(editGroup.parentElement?.nextElementSibling).toBe(
      within(viewer).getByRole('link', {name: 'Download'}).parentElement,
    );
    expect(within(viewer).queryByRole('button', {name: 'Regenerate'})).toBeNull();
    fireEvent.click(within(viewer).getByRole('button', {name: 'Version history for Pose'}));
    fireEvent.keyDown(screen.getByRole('dialog', {name: 'Version history: Pose'}), {key: 'Escape'});
    expect(screen.getByRole('dialog', {name: 'Image: Pose'})).toBeTruthy();
    fireEvent.click(within(viewer).getByRole('button', {name: 'Edit image'}));
    fireEvent.keyDown(screen.getByRole('dialog', {name: 'Edit image: Pose'}), {key: 'Escape'});
    expect(screen.getByRole('dialog', {name: 'Image: Pose'})).toBeTruthy();
    fireEvent.click(within(viewer).getByRole('button', {name: 'Edit image'}));
    fireEvent.change(screen.getByLabelText('Edit instructions'), {
      target: {value: 'Change only the cloak'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Apply edit'}));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', {name: 'Edit image: Pose'})).toBeNull(),
    );
    expect(requests[1]).toEqual({
      url: '/api/runs/r1/revise',
      body: {asset_id: 'i1', feedback: 'Change only the cloak', request_only: true},
    });
    fireEvent.click(within(viewer).getByRole('button', {name: 'Close image'}));
    fireEvent.click(screen.getByRole('button', {name: 'Regenerate'}));
    fireEvent.click(screen.getByRole('button', {name: 'Start new series'}));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', {name: 'Regenerate: Pose'})).toBeNull(),
    );
    expect(requests[2]).toEqual({url: '/api/projects/p/cards/a/generate', body: undefined});

    const ongoingRun = {
      ...runs[2],
      id: 'running',
      status: 'running',
      outputs: [],
      message: 'Rendering',
    };
    projectRuns.push(ongoingRun);
    fireEvent.click(screen.getByRole('button', {name: 'Regenerate'}));
    const guard = within(screen.getByRole('dialog', {name: 'Regenerate: Pose'}));
    const upload = new File(['image'], 'portrait.png', {type: 'image/png'});
    const uploadInput = guard.getByLabelText('Upload image', {selector: 'input'});
    expect(uploadInput).toBeEnabled();
    fireEvent.change(uploadInput, {target: {files: [upload]}});
    await guard.findByText('Image uploaded as a new version.');
    expect((requests[3].body as FormData).get('file')).toEqual(upload);
    expect(guard.getByRole('img')).toHaveAttribute('src', '/api/assets/uploaded/file');
    fireEvent.click(guard.getByRole('button', {name: 'Cancel'}));
    expect(screen.getByRole('img', {name: 'Pose'})).toHaveAttribute(
      'src',
      '/api/assets/uploaded/file',
    );
    expect(screen.getByText('Rendering')).toBeVisible();
    ongoingRun.status = 'failed';
    ongoingRun.message = 'Generation provider failed';
    refreshProject?.();
    expect(await screen.findByText('Generation provider failed')).toBeVisible();
    expect(screen.getByRole('img', {name: /^failed$/i})).toBeVisible();
    expect(screen.getByRole('img', {name: 'Pose'})).toHaveAttribute(
      'src',
      '/api/assets/uploaded/file',
    );

    ongoingRun.status = 'interrupted';
    ongoingRun.message = 'Worker restarted. Retry explicitly.';
    refreshProject?.();
    expect(await screen.findByText('Worker restarted. Retry explicitly.')).toBeVisible();
    expect(screen.getByRole('img', {name: /^interrupted$/i})).toBeVisible();
    expect(screen.getByRole('img', {name: 'Pose'})).toHaveAttribute(
      'src',
      '/api/assets/uploaded/file',
    );

    ongoingRun.status = 'completed';
    ongoingRun.message = 'Complete';
    refreshProject?.();
    await screen.findByRole('img', {name: /^completed$/i});
    expect(screen.queryByText('Parent did not complete')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Edit image'}));
    const edit = within(screen.getByRole('dialog', {name: 'Edit image: Pose'}));
    expect(edit.getByRole('img')).toHaveAttribute('src', '/api/assets/uploaded/file');
    fireEvent.change(edit.getByLabelText('Edit instructions'), {target: {value: 'Add a cloak'}});
    fireEvent.click(edit.getByRole('button', {name: 'Apply edit'}));
    await waitFor(() =>
      expect(requests[4]).toEqual({
        url: '/api/runs/upload-run/revise',
        body: {asset_id: 'uploaded', feedback: 'Add a cloak', request_only: true},
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: 'Version history for Pose'}));
    const history = within(screen.getByRole('dialog', {name: 'Version history: Pose'}));
    expect(history.getByRole('heading', {name: /Uploaded image/})).toBeVisible();
    expect(history.getByRole('img', {name: 'Series 1 v1'})).toHaveAttribute(
      'src',
      '/api/assets/i1/file',
    );
  });
});
