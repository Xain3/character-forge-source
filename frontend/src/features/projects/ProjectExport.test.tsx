// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {ProjectExport, ProjectExportDialog} from './ProjectExport';
import {defaultExportOptions, downloadProjectExport} from '../assets/imageExport';

vi.mock('../assets/imageExport', async (importOriginal) => {
  const original = await importOriginal<typeof import('../assets/imageExport')>();
  return {...original, downloadProjectExport: vi.fn().mockResolvedValue(undefined)};
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('project asset export', () => {
  it('searches cards and preserves selection while filtering', () => {
    const cards = [
      {id: 'pose', title: 'Pose', tags: ['hero']},
      {id: 'portrait', title: 'Portrait', model_override: 'Painter'},
    ];
    render(<ProjectExport projectId="p" cards={cards} assets={[]} runs={[]} />);
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));

    const search = screen.getByRole('searchbox', {name: 'Filter cards'});
    fireEvent.change(search, {target: {value: 'Painter'}});
    expect(screen.queryByRole('checkbox', {name: 'Pose'})).toBeNull();
    expect((screen.getByRole('checkbox', {name: 'Portrait'}) as HTMLInputElement).checked).toBe(
      true,
    );
    fireEvent.change(search, {target: {value: 'hero'}});
    expect((screen.getByRole('checkbox', {name: 'Pose'}) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('checkbox', {name: 'Portrait'})).toBeNull();

    fireEvent.change(search, {target: {value: ''}});
    expect((screen.getByRole('checkbox', {name: 'Pose'}) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', {name: 'Portrait'}) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it.each(['original', 'webp', 'jpeg'] as const)(
    'inherits %s Studio defaults while preserving card overrides and one-time edits',
    async (format) => {
      const defaults = {
        ...defaultExportOptions,
        format,
        max_height: 768,
        quality: 75,
        lossless: true,
        background: '#abcdef',
      };
      const override = {...defaultExportOptions, format: 'png' as const, max_width: 512};
      const cards = [
        {id: 'pose', title: 'Pose'},
        {id: 'portrait', title: 'Portrait', export_options: null},
        {id: 'token', title: 'Token', export_options: override},
      ];
      render(
        <ProjectExport
          projectId="p"
          cards={cards}
          assets={[]}
          runs={[]}
          defaultOptions={defaults}
        />,
      );
      function open() {
        fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
        fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
      }
      open();
      expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(format);
      expect((screen.getByLabelText('Portrait export format') as HTMLSelectElement).value).toBe(
        format,
      );
      expect((screen.getByLabelText('Token export format') as HTMLSelectElement).value).toBe('png');
      expect(
        (screen.getByLabelText('Maximum height for Pose (px)') as HTMLInputElement).value,
      ).toBe('768');
      fireEvent.change(screen.getByLabelText('Pose export format'), {target: {value: 'jpeg'}});
      fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
      open();
      expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(format);
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', {name: 'Export assets'}),
      );
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
      expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({
        pose: defaults,
        portrait: defaults,
        token: override,
      });
      expect(cards[0]).toEqual({id: 'pose', title: 'Pose'});
      expect(defaults.format).toBe(format);
    },
  );

  describe('selected card export', () => {
    const saved = {...defaultExportOptions, format: 'jpeg' as const, max_width: 600, quality: 71};
    const defaults = {...defaultExportOptions, format: 'webp' as const, max_height: 900};
    const cards = [
      {id: 'a', title: 'Pose', main_image_id: 'old', export_options: saved},
      {id: 'b', title: 'Preview'},
      {id: 'c', title: 'Other'},
    ];
    const runs = [
      {id: 'r1', card_id: 'a', outputs: ['old', 'new']},
      {id: 'r2', card_id: 'b', outputs: ['prior']},
      {id: 'r3', card_id: 'b', outputs: [], status: 'running', preview: 'live'},
      {id: 'r4', card_id: 'c', outputs: ['other']},
    ];
    const assets = [
      {id: 'old', name: 'Old', role: 'output', run_id: 'r1'},
      {id: 'new', name: 'New', role: 'output', run_id: 'r1'},
      {id: 'finished', name: 'Token', role: 'finished', source_id: 'old'},
      {id: 'prior', name: 'Prior', role: 'output', run_id: 'r2'},
      {id: 'other', name: 'Other', role: 'output', run_id: 'r4'},
      {id: 'unassigned', name: 'Unassigned', role: 'finished'},
    ];
    function open() {
      return render(
        <ProjectExportDialog
          projectId="p"
          cards={cards}
          assets={assets}
          runs={runs}
          defaultOptions={defaults}
          selectedIds={['a', 'b']}
          onClose={vi.fn()}
          onRestoreFocus={vi.fn()}
        />,
      );
    }
    it('preselects only displayed saved images, allows changes and applies temporary shared overrides', async () => {
      open();
      expect(screen.queryByRole('row', {name: /Other/})).toBeNull();
      const pose = screen.getByRole('row', {name: /Pose/}),
        preview = screen.getByRole('row', {name: /Preview/});
      expect(within(preview).getByText('No image selected')).toBeTruthy();
      expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe('jpeg');
      expect((screen.getByLabelText('Preview export format') as HTMLSelectElement).value).toBe(
        'webp',
      );
      fireEvent.click(within(pose).getByText('Versions (1 / 3)'));
      fireEvent.click(within(preview).getByText('Versions (0 / 1)'));
      const old = screen.getByRole('checkbox', {name: /Old.*Shown on card/}) as HTMLInputElement;
      expect(old.checked).toBe(true);
      expect((screen.getByRole('checkbox', {name: /Prior/}) as HTMLInputElement).checked).toBe(
        false,
      );
      fireEvent.click(old);
      fireEvent.click(screen.getByRole('checkbox', {name: /Token/}));
      fireEvent.click(screen.getByRole('checkbox', {name: /Prior/}));
      fireEvent.change(screen.getByLabelText('Shared format'), {target: {value: 'png'}});
      fireEvent.click(screen.getByLabelText('Override size for all cards'));
      fireEvent.change(screen.getByLabelText('Shared maximum width (px)'), {
        target: {value: '256'},
      });
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
      expect(vi.mocked(downloadProjectExport).mock.calls[0]).toEqual([
        'p',
        {
          a: {...saved, format: 'png', max_width: 256, max_height: null},
          b: {...defaults, format: 'png', max_width: 256, max_height: null},
        },
        expect.any(AbortSignal),
        ['c'],
        ['finished', 'prior'],
        false,
      ]);
      expect(saved).toEqual({...defaultExportOptions, format: 'jpeg', max_width: 600, quality: 71});
    });
    it('allows deselecting cards within a selected-card export subset', async () => {
      open();
      fireEvent.click(screen.getByText('Versions (0 / 1)'));
      fireEvent.click(screen.getByRole('checkbox', {name: /Prior/}));
      fireEvent.click(screen.getByRole('checkbox', {name: 'Pose'}));
      expect(screen.queryByRole('row', {name: /Pose/})).toBeNull();
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
      expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({b: defaults});
      expect(vi.mocked(downloadProjectExport).mock.calls[0][3]).toEqual(['a', 'c']);
      expect(vi.mocked(downloadProjectExport).mock.calls[0][4]).toEqual(['prior']);
      expect(vi.mocked(downloadProjectExport).mock.calls[0][5]).toBe(false);
    });
    it('disables per-card size validation when shared size override is active', async () => {
      open();
      const poseWidth = screen.getByLabelText('Maximum width for Pose (px)') as HTMLInputElement;
      fireEvent.change(poseWidth, {target: {value: '0'}});
      fireEvent.click(screen.getByLabelText('Override size for all cards'));
      fireEvent.change(screen.getByLabelText('Shared maximum width (px)'), {
        target: {value: '512'},
      });
      expect(poseWidth.disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
      expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({
        a: {...saved, max_width: 512, max_height: null},
        b: {...defaults, max_width: 512, max_height: null},
      });
    });
    it('uses shared format to drive per-card option visibility and enabled states', () => {
      open();
      const previewRow = screen.getByRole('row', {name: /Preview/});
      fireEvent.click(within(previewRow).getByText('More'));
      fireEvent.click(
        within(previewRow).getByLabelText('Lossless WebP (WebP only; ignores quality)'),
      );
      expect(
        (within(previewRow).getByLabelText(/Lossy quality:/) as HTMLInputElement).disabled,
      ).toBe(true);
      fireEvent.change(screen.getByLabelText('Shared format'), {target: {value: 'jpeg'}});
      if (!within(previewRow).queryByLabelText('JPEG background'))
        fireEvent.click(within(previewRow).getByText('More'));
      expect(
        (within(previewRow).getByLabelText(/Lossy quality:/) as HTMLInputElement).disabled,
      ).toBe(false);
      expect(
        within(previewRow).queryByLabelText('Lossless WebP (WebP only; ignores quality)'),
      ).toBeNull();
      expect(within(previewRow).getByLabelText('JPEG background')).toBeTruthy();
    });
    it('disables empty downloads and keeps selections and overrides after an error for retry', async () => {
      vi.mocked(downloadProjectExport)
        .mockRejectedValueOnce(new Error('Unavailable image'))
        .mockResolvedValueOnce(undefined);
      open();
      fireEvent.click(screen.getByRole('button', {name: 'Only latest versions'}));
      fireEvent.click(screen.getByRole('button', {name: 'Only currently shown'}));
      const pose = screen.getByRole('row', {name: /Pose/});
      fireEvent.click(within(pose).getByText('Versions (1 / 3)'));
      fireEvent.click(screen.getByRole('checkbox', {name: /Old/}));
      expect(
        (screen.getByRole('button', {name: 'Download ZIP'}) as HTMLButtonElement).disabled,
      ).toBe(true);
      expect(within(pose).getByText('No image selected')).toBeTruthy();
      fireEvent.click(screen.getByRole('checkbox', {name: /New/}));
      fireEvent.change(screen.getByLabelText('Shared format'), {target: {value: 'webp'}});
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      expect((await screen.findByRole('alert')).textContent).toContain('Unavailable image');
      expect((screen.getByRole('checkbox', {name: /New/}) as HTMLInputElement).checked).toBe(true);
      expect((screen.getByLabelText('Shared format') as HTMLSelectElement).value).toBe('webp');
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledTimes(2));
      expect(vi.mocked(downloadProjectExport).mock.calls[1][4]).toEqual(['new']);
    });
    it('excludes a deselected card and its images from the request', async () => {
      open();
      fireEvent.click(screen.getByText('Versions (0 / 1)'));
      fireEvent.click(screen.getByRole('checkbox', {name: /Prior/}));
      fireEvent.click(screen.getByRole('checkbox', {name: 'Pose'}));
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
      const call = vi.mocked(downloadProjectExport).mock.calls[0];
      expect(call[1]).toEqual({b: defaults});
      expect(call[3]).toEqual(['a', 'c']);
      expect(call[4]).toEqual(['prior']);
      expect(call[5]).toBe(false);
    });
    it('retains a selected image after refresh so the server can report it unavailable and the user can retry', async () => {
      vi.mocked(downloadProjectExport)
        .mockRejectedValueOnce(new Error('Unavailable image: old'))
        .mockResolvedValueOnce(undefined);
      const props = {
        projectId: 'p',
        cards,
        assets,
        runs,
        defaultOptions: defaults,
        selectedIds: ['a', 'b'],
        onClose: vi.fn(),
        onRestoreFocus: vi.fn(),
      };
      const view = render(<ProjectExportDialog {...props} />);
      view.rerender(
        <ProjectExportDialog {...props} assets={assets.filter((asset) => asset.id !== 'old')} />,
      );
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      expect((await screen.findByRole('alert')).textContent).toContain('Unavailable image: old');
      expect(vi.mocked(downloadProjectExport).mock.calls[0][4]).toEqual(['old']);
      fireEvent.click(screen.getByText('Versions (1 / 3)'));
      fireEvent.click(screen.getByRole('checkbox', {name: /Old/}));
      fireEvent.click(screen.getByRole('checkbox', {name: /New/}));
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledTimes(2));
      expect(vi.mocked(downloadProjectExport).mock.calls[1][4]).toEqual(['new']);
    });
    it('reconciles added and deleted cards while retaining deleted-card images for retry', async () => {
      vi.mocked(downloadProjectExport)
        .mockRejectedValueOnce(new Error('Unavailable image: old'))
        .mockResolvedValueOnce(undefined);
      const props = {
        projectId: 'p',
        cards,
        assets,
        runs,
        defaultOptions: defaults,
        selectedIds: ['a', 'b'],
        onClose: vi.fn(),
        onRestoreFocus: vi.fn(),
      };
      const view = render(<ProjectExportDialog {...props} />);
      view.rerender(
        <ProjectExportDialog {...props} cards={[cards[1], cards[2], {id: 'd', title: 'Added'}]} />,
      );
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      expect((await screen.findByRole('alert')).textContent).toContain('Unavailable image: old');
      const first = vi.mocked(downloadProjectExport).mock.calls[0];
      expect(first[1]).toEqual({b: defaults});
      expect(first[3]).toEqual(['c', 'd']);
      expect(first[4]).toEqual(['old']);
      fireEvent.click(screen.getByText('Versions (1 / 3)'));
      fireEvent.click(screen.getByRole('checkbox', {name: /Old/}));
      fireEvent.click(screen.getByText('Versions (0 / 1)'));
      fireEvent.click(screen.getByRole('checkbox', {name: /Prior/}));
      fireEvent.click(screen.getByRole('button', {name: 'Download ZIP'}));
      await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledTimes(2));
      const retry = vi.mocked(downloadProjectExport).mock.calls[1];
      expect(retry[1]).toEqual({b: defaults});
      expect(retry[3]).toEqual(['c', 'd']);
      expect(retry[4]).toEqual(['prior']);
    });
  });
  it('uses Original format when no Studio defaults or card override are supplied', () => {
    render(
      <ProjectExport projectId="p" cards={[{id: 'pose', title: 'Pose'}]} assets={[]} runs={[]} />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
    expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(
      'original',
    );
  });
  it('excludes unchecked cards for one export and restores their settings when rechecked', async () => {
    const cards = [
      {id: 'pose', title: 'Pose'},
      {id: 'portrait', title: 'Portrait'},
    ];
    render(<ProjectExport projectId="p" cards={cards} assets={[]} runs={[]} />);
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
    const pose = screen.getByRole('checkbox', {name: 'Pose'}) as HTMLInputElement;
    expect(pose.checked).toBe(true);
    fireEvent.change(screen.getByLabelText('Maximum width for Pose (px)'), {
      target: {value: '300'},
    });
    fireEvent.click(pose);
    expect(screen.queryByLabelText('Maximum width for Pose (px)')).toBeNull();
    fireEvent.click(pose);
    expect((screen.getByLabelText('Maximum width for Pose (px)') as HTMLInputElement).value).toBe(
      '300',
    );
    fireEvent.change(screen.getByLabelText('Maximum width for Pose (px)'), {target: {value: '0'}});
    fireEvent.click(pose);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {name: 'Export assets'}),
    );
    await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({
      portrait: defaultExportOptions,
    });
    expect(vi.mocked(downloadProjectExport).mock.calls[0][3]).toEqual(['pose']);
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
    expect((screen.getByRole('checkbox', {name: 'Pose'}) as HTMLInputElement).checked).toBe(true);
  });
  it('keeps the original archive as the default and batches one-time settings per card', async () => {
    const cards = [
      {
        id: 'pose',
        title: 'Pose',
        export_options: {
          format: 'png' as const,
          max_width: null,
          max_height: null,
          quality: 90,
          lossless: false,
          background: '#ffffff',
        },
      },
      {
        id: 'portrait',
        title: 'Portrait',
        export_options: {
          format: 'jpeg' as const,
          max_width: 512,
          max_height: null,
          quality: 80,
          lossless: false,
          background: '#112233',
        },
      },
    ];
    const assets = [
      {id: 'pose-output', role: 'output', run_id: 'pose-run'},
      {id: 'pose-finished', role: 'finished', source_id: 'pose-output'},
    ];
    const runs = [{id: 'pose-run', card_id: 'pose'}];
    render(<ProjectExport projectId="p" cards={cards} assets={assets} runs={runs} />);

    const original = screen.getByRole('link', {name: 'Export assets'});
    expect(original.getAttribute('href')).toBe('/api/projects/p/export');
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));

    const dialog = screen.getByRole('dialog', {name: 'Export assets as…'});
    expect(within(dialog).getByText('2 images')).toBeTruthy();
    expect((within(dialog).getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(
      'png',
    );
    expect(
      (within(dialog).getByLabelText('Portrait export format') as HTMLSelectElement).value,
    ).toBe('jpeg');
    expect(
      (within(dialog).getByLabelText('Maximum width for Portrait (px)') as HTMLInputElement).value,
    ).toBe('512');

    const poseRow = within(dialog).getByRole('row', {name: /Pose/});
    fireEvent.change(within(poseRow).getByLabelText('Pose export format'), {
      target: {value: 'webp'},
    });
    fireEvent.change(within(poseRow).getByLabelText('Maximum width for Pose (px)'), {
      target: {value: '300'},
    });
    fireEvent.click(within(poseRow).getByText('More'));
    fireEvent.click(within(poseRow).getByLabelText('Lossless WebP (WebP only; ignores quality)'));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Export assets'}));

    await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadProjectExport).mock.calls[0][0]).toBe('p');
    expect(vi.mocked(downloadProjectExport).mock.calls[0][1]).toEqual({
      pose: {
        format: 'webp',
        max_width: 300,
        max_height: null,
        quality: 90,
        lossless: true,
        background: '#ffffff',
      },
      portrait: {
        format: 'jpeg',
        max_width: 512,
        max_height: null,
        quality: 80,
        lossless: false,
        background: '#112233',
      },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('selects individual images and switches between latest and shown versions', async () => {
    const cards = [
      {id: 'pose', title: 'Pose', main_image_id: 'old-1'},
      {id: 'empty', title: 'Empty'},
    ];
    const runs = [
      {id: 'r1', card_id: 'pose', outputs: ['old-1', 'old-2']},
      {id: 'r2', card_id: 'pose', outputs: ['new-1'], series_id: 'r2'},
    ];
    const assets = [
      {id: 'old-1', name: 'Old one', role: 'output', run_id: 'r1'},
      {id: 'old-2', name: 'Old two', role: 'output', run_id: 'r1'},
      {id: 'old-f', name: 'Old token', role: 'finished', source_id: 'old-1'},
      {id: 'new-1', name: 'New one', role: 'output', run_id: 'r2'},
    ];
    render(<ProjectExport projectId="p" cards={cards} assets={assets} runs={runs} />);
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
    fireEvent.click(screen.getByText('Versions (4 / 4)'));
    const old = screen.getByRole('checkbox', {
      name: /v1 · Old one.*Shown on card/,
    }) as HTMLInputElement;
    const newest = screen.getByRole('checkbox', {
      name: /S2 · v1 · New one.*Latest/,
    }) as HTMLInputElement;
    expect(within(old.closest('label')!).getByText('Shown on card').tagName).toBe('STRONG');
    expect(within(newest.closest('label')!).getByText('Latest').tagName).toBe('STRONG');
    fireEvent.click(screen.getByRole('button', {name: 'Only latest versions'}));
    expect(old.checked).toBe(false);
    expect(newest.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: 'Only currently shown'}));
    expect(old.checked).toBe(true);
    expect(newest.checked).toBe(false);
    fireEvent.click(newest);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {name: 'Export assets'}),
    );
    await waitFor(() => expect(downloadProjectExport).toHaveBeenCalledOnce());
    expect(vi.mocked(downloadProjectExport).mock.calls[0][4]).toEqual(['old-1', 'new-1']);
  });
  it('treats a finished image as the latest version even when its generated source was deleted', () => {
    const cards = [{id: 'pose', title: 'Pose'}];
    const runs = [
      {id: 'r1', card_id: 'pose', outputs: ['old']},
      {id: 'r2', card_id: 'pose', outputs: []},
    ];
    const assets = [
      {id: 'old', role: 'output', run_id: 'r1'},
      {id: 'deleted', role: 'deleted', run_id: 'r2'},
      {id: 'token', name: 'Token', role: 'finished', source_id: 'deleted'},
    ];
    render(<ProjectExport projectId="p" cards={cards} assets={assets} runs={runs} />);
    fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
    fireEvent.click(screen.getByText('Versions (2 / 2)'));
    fireEvent.click(screen.getByRole('button', {name: 'Only latest versions'}));
    expect(
      (screen.getByRole('checkbox', {name: /Token.*Latest/}) as HTMLInputElement).checked,
    ).toBe(true);
    expect((screen.getByRole('checkbox', {name: /old/}) as HTMLInputElement).checked).toBe(false);
  });
});
