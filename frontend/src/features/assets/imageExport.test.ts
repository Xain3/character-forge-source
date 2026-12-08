// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {downloadImageExport, downloadProjectExport, type ImageExportOptions} from './imageExport';
import {InterfaceError, interfaceError} from '../../i18n/i18n';

const options: ImageExportOptions = {
  format: 'png',
  max_width: null,
  max_height: null,
  quality: 90,
  lossless: false,
  background: '#ffffff',
};
let click: ReturnType<typeof vi.spyOn>;
let downloaded: {name: string; href: string; connected: boolean}[];
beforeEach(() => {
  downloaded = [];
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal(
    'URL',
    Object.assign(class {}, {
      createObjectURL: vi.fn(() => 'blob:export'),
      revokeObjectURL: vi.fn(),
    }),
  );
  click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloaded.push({name: this.download, href: this.href, connected: this.isConnected});
  });
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function response(type = 'image/png', disposition: string | null = null) {
  return {
    ok: true,
    headers: new Headers({
      'Content-Type': type,
      ...(disposition ? {'Content-Disposition': disposition} : {}),
    }),
    blob: vi.fn(async () => new Blob(['image'], {type})),
  };
}
describe('image export download', () => {
  it.each([
    ['image/png', 'attachment; filename="plain.png"', 'plain.png'],
    [
      'image/jpeg',
      `attachment; filename="fallback.jpg"; filename*=UTF-8''caf%C3%A9.jpg`,
      'café.jpg',
    ],
    ['image/webp; charset=binary', 'attachment; filename=unquoted.webp', 'unquoted.webp'],
    ['image/png', 'attachment; filename="escaped\\"quote.png"', 'escaped"quote.png'],
    ['image/jpeg', `attachment; filename="fallback.jpg"; filename*=UTF-8''%ZZ`, 'fallback.jpg'],
    ['image/webp', null, 'image.webp'],
  ])('downloads %s using its attachment filename', async (type, header, name) => {
    vi.mocked(fetch).mockResolvedValue(response(type, header) as unknown as Response);
    const controller = new AbortController();
    await downloadImageExport('a/b', options, controller.signal);
    expect(fetch).toHaveBeenCalledWith(
      '/api/assets/a%2Fb/export',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(options),
        signal: controller.signal,
      }),
    );
    expect(downloaded).toEqual([{name, href: 'blob:export', connected: true}]);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export');
  });
  it('handles a long malformed escaped attachment filename without backtracking', async () => {
    const malformed = 'attachment; filename="' + '\\!'.repeat(20_000);
    vi.mocked(fetch).mockResolvedValue(response('image/png', malformed) as unknown as Response);
    await downloadImageExport('a', options, new AbortController().signal);
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector('a[download]')).toBeNull();
  });
  it('rejects unexpected content types before allocating a URL', async () => {
    vi.mocked(fetch).mockResolvedValue(response('text/html') as unknown as Response);
    await expect(
      downloadImageExport('a', options, new AbortController().signal),
    ).rejects.toMatchObject({key: 'imageExport.invalidResponse'});
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('preserves backend detail and reports busy without detail', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({detail: 'Unsupported source; choose PNG.'}),
    } as Response);
    await expect(downloadImageExport('a', options, new AbortController().signal)).rejects.toThrow(
      'Unsupported source; choose PNG.',
    );
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({}),
    } as Response);
    await expect(
      downloadImageExport('a', options, new AbortController().signal),
    ).rejects.toMatchObject({key: 'imageExport.busy'});
  });
  it('localizes network and browser download failures and still cleans up', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('network secret'));
    try {
      await downloadImageExport('a', options, new AbortController().signal);
    } catch (error) {
      expect(error).toBeInstanceOf(InterfaceError);
      expect(interfaceError(error)).toBe('Could not export the image. Please retry.');
    }
    vi.mocked(fetch).mockResolvedValue(response() as unknown as Response);
    click.mockImplementation(() => {
      throw new Error('browser failure');
    });
    await expect(
      downloadImageExport('a', options, new AbortController().signal),
    ).rejects.toBeInstanceOf(InterfaceError);
    expect(document.querySelector('a[download]')).toBeNull();
    vi.runOnlyPendingTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export');
  });
  it('does not download after cancellation while reading the response', async () => {
    const controller = new AbortController();
    const result = response();
    result.blob.mockImplementation(async () => {
      controller.abort();
      return new Blob();
    });
    vi.mocked(fetch).mockResolvedValue(result as unknown as Response);
    await downloadImageExport('a', options, controller.signal);
    expect(click).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('posts per-card options and downloads the project ZIP', async () => {
    const controller = new AbortController();
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      headers: new Headers({
        'Content-Type': 'application/zip',
        'Content-Disposition':
          "attachment; filename*=UTF-8''Caf%C3%A9_2026-11-25_01-00-33Z_1-card.zip",
      }),
      blob: vi.fn(async () => new Blob(['archive'], {type: 'application/zip'})),
    } as unknown as Response);
    const cardOptions = {pose: options};
    await downloadProjectExport(
      'project/id',
      cardOptions,
      controller.signal,
      ['portrait'],
      ['image-1'],
    );
    expect(fetch).toHaveBeenCalledWith(
      '/api/projects/project%2Fid/export',
      expect.objectContaining({
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          card_options: cardOptions,
          excluded_card_ids: ['portrait'],
          included_asset_ids: ['image-1'],
        }),
        signal: controller.signal,
      }),
    );
    expect(downloaded).toEqual([
      {name: 'Café_2026-11-25_01-00-33Z_1-card.zip', href: 'blob:export', connected: true},
    ]);
  });
  it('rejects a project export response that is not a ZIP', async () => {
    vi.mocked(fetch).mockResolvedValue(response('text/html') as unknown as Response);
    await expect(
      downloadProjectExport('project', {}, new AbortController().signal),
    ).rejects.toMatchObject({key: 'workspace.projectExportInvalidResponse'});
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('explicitly excludes unassigned assets only when requested', async () => {
    vi.mocked(fetch).mockResolvedValue(response('application/zip') as unknown as Response);
    await downloadProjectExport(
      'p',
      {pose: options},
      new AbortController().signal,
      ['other'],
      ['image'],
      false,
    );
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual({
      card_options: {pose: options},
      excluded_card_ids: ['other'],
      included_asset_ids: ['image'],
      include_unassigned: false,
    });
  });
});
