// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {CardExportOptionsDialog, ImageExport} from './ImageExport';
import {ImageViewer} from './ImageViewer';
import {downloadImageExport} from './imageExport';
import i18n, {InterfaceError} from '../../i18n/i18n';

vi.mock('./imageExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./imageExport')>()),
  downloadImageExport: vi.fn(),
}));
afterEach(async () => {
  cleanup();
  vi.resetAllMocks();
  await i18n.changeLanguage('en');
  i18n.removeResourceBundle('fr', 'translation');
});
function open() {
  const trigger = screen.getByRole('button', {name: 'Export options'});
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
  return screen.getByRole('dialog', {name: 'Download as…'});
}
describe('image export options', () => {
  it('resets card settings to the Studio default and saves the reset values', async () => {
    const options = {
      format: 'webp' as const,
      max_width: 512,
      max_height: 768,
      quality: 65,
      lossless: true,
      background: '#112233',
    };
    const studioDefault = {
      format: 'original' as const,
      max_width: null,
      max_height: null,
      quality: 90,
      lossless: false,
      background: '#ffffff',
    };
    const onSave = vi.fn().mockResolvedValue(undefined),
      onClose = vi.fn();
    render(
      <CardExportOptionsDialog
        title="Pose"
        options={options}
        resetOptions={studioDefault}
        onSave={onSave}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Reset to Studio default'}));
    expect(
      (
        screen.getByRole('radio', {
          name: 'Original format (PNG, JPEG or WebP only)',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect((screen.getByLabelText('Maximum width (px)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Maximum height (px)') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('slider') as HTMLInputElement).value).toBe('90');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('radio', {name: 'White'}) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', {name: 'Save export options'}));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(studioDefault));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it('offers one-time download and card settings as separate menu actions', () => {
    const configure = vi.fn();
    render(<ImageExport id="asset" onConfigureExport={configure} />);
    fireEvent.click(screen.getByRole('button', {name: 'Export options'}));
    const downloadAs = screen.getByRole('menuitem', {name: 'Download as…'});
    const exportOptions = screen.getByRole('menuitem', {name: 'Export options'});
    const original = screen.getByRole('menuitem', {name: 'Download original file'});
    expect(original.getAttribute('href')).toBe('/api/assets/asset/file?download=true');
    expect(document.activeElement).toBe(downloadAs);
    fireEvent.keyDown(downloadAs, {key: 'ArrowDown'});
    expect(document.activeElement).toBe(original);
    fireEvent.keyDown(original, {key: 'ArrowDown'});
    expect(document.activeElement).toBe(exportOptions);
    fireEvent.keyDown(exportOptions, {key: 'ArrowUp'});
    expect(document.activeElement).toBe(original);
    fireEvent.click(exportOptions);
    expect(configure).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', {name: 'Download as…'})).toBeNull();
  });
  it('resets one-time settings to their defaults', () => {
    render(<ImageExport id="asset" />);
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('radio', {name: 'WebP'}));
    fireEvent.change(within(dialog).getByLabelText('Maximum width (px)'), {target: {value: '512'}});
    fireEvent.change(within(dialog).getByRole('slider'), {target: {value: '37'}});
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Reset'}));
    expect(
      (
        within(dialog).getByRole('radio', {
          name: 'Original format (PNG, JPEG or WebP only)',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect((within(dialog).getByLabelText('Maximum width (px)') as HTMLInputElement).value).toBe(
      '',
    );
    expect((within(dialog).getByRole('slider') as HTMLInputElement).value).toBe('90');
    fireEvent.click(within(dialog).getByRole('radio', {name: 'JPEG'}));
    expect((within(dialog).getByRole('slider') as HTMLInputElement).value).toBe('90');
    expect((within(dialog).getByRole('radio', {name: 'White'}) as HTMLInputElement).checked).toBe(
      true,
    );
  });
  it('closes the one-time export dialog with its close button', () => {
    render(<ImageExport id="asset" />);
    open();
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    expect(screen.queryByRole('dialog', {name: 'Download as…'})).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Export options'}));
  });
  it('defaults to original format, exposes format-specific controls and validates optional bounds', async () => {
    render(<ImageExport id="asset" />);
    const dialog = open();
    const formatGroup = within(dialog).getByRole('group', {name: 'Format'});
    expect(
      within(dialog).getByText(
        'These choices apply to this download only. Your card settings stay the same.',
      ),
    ).toBeTruthy();
    expect(within(formatGroup).getAllByRole('radio')).toHaveLength(4);
    expect(
      (
        within(formatGroup).getByRole('radio', {
          name: 'Original format (PNG, JPEG or WebP only)',
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    fireEvent.click(within(formatGroup).getByRole('radio', {name: 'JPEG'}));
    expect((screen.getByRole('radio', {name: 'White'}) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('slider') as HTMLInputElement).value).toBe('90');
    fireEvent.click(within(formatGroup).getByRole('radio', {name: 'WebP'}));
    fireEvent.click(screen.getByRole('checkbox'));
    expect((screen.getByRole('slider') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('group', {name: 'JPEG background'})).toBeNull();
    fireEvent.click(
      within(formatGroup).getByRole('radio', {name: 'Original format (PNG, JPEG or WebP only)'}),
    );
    expect((screen.getByRole('slider') as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByRole('group', {name: 'JPEG background'})).toBeTruthy();
    for (const invalid of ['0', '8193', '1.5']) {
      fireEvent.change(screen.getByLabelText('Maximum width (px)'), {target: {value: invalid}});
      fireEvent.submit(dialog.querySelector('form')!);
      expect(screen.getByRole('alert').textContent).toContain('whole-number dimensions');
      expect(downloadImageExport).not.toHaveBeenCalled();
    }
    fireEvent.change(screen.getByLabelText('Maximum width (px)'), {target: {value: '512'}});
    fireEvent.change(screen.getByRole('slider'), {target: {value: '71'}});
    fireEvent.click(screen.getByRole('radio', {name: 'Custom'}));
    fireEvent.change(screen.getByLabelText('Custom JPEG background'), {target: {value: '#112233'}});
    fireEvent.click(screen.getByRole('button', {name: 'Export image'}));
    await waitFor(() =>
      expect(downloadImageExport).toHaveBeenCalledWith(
        'asset',
        {
          format: 'original',
          max_width: 512,
          max_height: null,
          quality: 71,
          lossless: true,
          background: '#112233',
        },
        expect.any(AbortSignal),
      ),
    );
  });
  it('submits original format defaults and closes after success', async () => {
    vi.mocked(downloadImageExport).mockResolvedValue();
    render(<ImageExport id="asset" />);
    open();
    fireEvent.click(screen.getByRole('button', {name: 'Export image'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(downloadImageExport).toHaveBeenCalledWith(
      'asset',
      {
        format: 'original',
        max_width: null,
        max_height: null,
        quality: 90,
        lossless: false,
        background: '#ffffff',
      },
      expect.any(AbortSignal),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Export options'})),
    );
  });
  it('uses saved options for primary downloads and initializes and resets one-time edits', async () => {
    const options = {
      format: 'webp' as const,
      max_width: 512,
      max_height: null,
      quality: 75,
      lossless: true,
      background: '#112233',
    };
    vi.mocked(downloadImageExport).mockResolvedValue();
    render(<ImageExport id="asset" options={options} />);
    fireEvent.click(screen.getByRole('button', {name: 'Download'}));
    await waitFor(() =>
      expect(downloadImageExport).toHaveBeenCalledWith('asset', options, expect.any(AbortSignal)),
    );
    const dialog = open();
    expect((within(dialog).getByRole('radio', {name: 'WebP'}) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((within(dialog).getByLabelText('Maximum width (px)') as HTMLInputElement).value).toBe(
      '512',
    );
    fireEvent.click(within(dialog).getByRole('radio', {name: 'JPEG'}));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Reset'}));
    expect((within(dialog).getByRole('radio', {name: 'WebP'}) as HTMLInputElement).checked).toBe(
      true,
    );
    fireEvent.click(within(dialog).getByRole('button', {name: 'Export image'}));
    await waitFor(() => expect(downloadImageExport).toHaveBeenCalledTimes(2));
    expect(downloadImageExport).toHaveBeenLastCalledWith('asset', options, expect.any(AbortSignal));
  });
  it('keeps settings and backend errors retryable and prevents duplicate submission', async () => {
    let reject: (error: Error) => void = () => {};
    vi.mocked(downloadImageExport)
      .mockImplementationOnce(
        () =>
          new Promise((_, no) => {
            reject = no;
          }),
      )
      .mockResolvedValue(undefined);
    render(<ImageExport id="asset" />);
    const dialog = open();
    fireEvent.change(screen.getByLabelText('Maximum height (px)'), {target: {value: '800'}});
    fireEvent.click(screen.getByRole('button', {name: 'Export image'}));
    fireEvent.submit(dialog.querySelector('form')!);
    expect(downloadImageExport).toHaveBeenCalledOnce();
    expect((screen.getByRole('button', {name: 'Export image'}) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      within(dialog)
        .getAllByRole('radio')
        .every((radio) => radio.matches(':disabled')),
    ).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('Preparing');
    await act(async () => reject(new Error('Server busy; retry shortly')));
    expect(screen.getByRole('alert').textContent).toBe('Server busy; retry shortly');
    expect((screen.getByLabelText('Maximum height (px)') as HTMLInputElement).value).toBe('800');
    fireEvent.click(screen.getByRole('button', {name: 'Export image'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(downloadImageExport).toHaveBeenCalledTimes(2);
  });
  it('isolates nested viewer focus, wraps Tab, restores focus and consumes Escape', () => {
    const close = vi.fn();
    const rendered = render(
      <ImageViewer id="asset" title="Pose" onClose={close} onClear={vi.fn()} onDelete={vi.fn()} />,
    );
    expect(screen.getByRole('link', {name: 'Download'}).getAttribute('href')).toBe(
      '/api/assets/asset/file?download=true',
    );
    const dialog = open();
    expect(rendered.container.inert).toBe(true);
    const first = within(dialog).getByRole('radio', {
        name: 'Original format (PNG, JPEG or WebP only)',
      }),
      closeButton = within(dialog).getByRole('button', {name: 'Close dialog'}),
      last = within(dialog).getByRole('button', {name: 'Export image'});
    expect(document.activeElement).toBe(first);
    closeButton.focus();
    fireEvent.keyDown(closeButton, {key: 'Tab', shiftKey: true});
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, {key: 'Tab'});
    expect(document.activeElement).toBe(closeButton);
    fireEvent.keyDown(first, {key: 'Escape'});
    expect(close).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', {name: 'Download as…'})).toBeNull();
    expect(rendered.container.inert).not.toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Export options'}));
  });
  it('aborts on close during pending work and keeps the dialog closed on completion', async () => {
    let finish: () => void = () => {};
    vi.mocked(downloadImageExport).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<ImageExport id="asset" />);
    open();
    fireEvent.click(screen.getByRole('button', {name: 'Export image'}));
    const signal = vi.mocked(downloadImageExport).mock.calls[0][2];
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(signal.aborted).toBe(true);
    await act(async () => finish());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('translates authored labels and InterfaceError messages', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {imageExport: {options: 'Options d’export', failed: 'Échec de l’export.'}},
      true,
      true,
    );
    await i18n.changeLanguage('fr');
    vi.mocked(downloadImageExport).mockRejectedValue(new InterfaceError('imageExport.failed'));
    render(<ImageExport id="asset" />);
    fireEvent.click(screen.getByRole('button', {name: 'Options d’export'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
    expect(screen.getByRole('dialog', {name: 'Download as…'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Export image'}));
    expect((await screen.findByRole('alert')).textContent).toBe('Échec de l’export.');
  });
});
