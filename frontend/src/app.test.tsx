// @vitest-environment jsdom
import React from 'react';
import {describe, it, expect, vi, afterEach} from 'vitest';
import {render, screen, fireEvent, waitFor, cleanup, act, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {App} from './main';
import diagnosticsI18n from './i18n/diagnosticsI18n';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});
describe('character workspace', () => {
  async function readySampleButton(name: string) {
    return waitFor(() => {
      const button = screen.getByRole('button', {name});
      expect(button).toBeEnabled();
      return button;
    });
  }

  it('shows the sample-character toggle only in developer mode and refreshes the library after seeding', async () => {
    const requests: {url: string; method?: string}[] = [];
    let seeded = false;
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        requests.push({url, method: options.method});
        const data =
          url === '/api/developer/sample-characters/toggle'
            ? ((seeded = !seeded),
              {
                seeded,
                count: seeded ? 10 : 0,
                changed: 10,
                total: 10,
                project_ids: seeded ? ['p'] : [],
                version: seeded ? 'seeded' : 'empty',
              })
            : url === '/api/developer/sample-characters'
              ? {
                  seeded,
                  count: seeded ? 10 : 0,
                  total: 10,
                  project_ids: seeded ? ['p'] : [],
                  version: seeded ? 'seeded' : 'empty',
                }
              : url === '/api/settings'
                ? {
                    instructions: '',
                    comfyui_url: '',
                    openai_model: null,
                    open_character_on_startup: true,
                  }
                : url === '/api/presets'
                  ? {}
                  : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App developerMode />);
    fireEvent.click(await screen.findByRole('button', {name: 'Open developer tools'}));
    fireEvent.click(await readySampleButton('Seed 10 sample characters'));
    await screen.findByText('Added 10 sample characters.');
    expect(requests).toContainEqual({
      url: '/api/developer/sample-characters/toggle',
      method: 'POST',
    });
    expect(requests.some((request) => request.url === '/api/projects')).toBe(true);

    fireEvent.click(await readySampleButton('Permanently remove 10 seeded sample characters'));
    await screen.findByText('Permanently removed 10 sample characters.');
    await screen.findByRole('button', {name: 'Seed 10 sample characters'});

    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    await screen.findByRole('heading', {name: 'Studio settings'});
    expect(screen.queryByText('Sample characters')).not.toBeInTheDocument();

    cleanup();
    render(<App />);
    expect(screen.queryByRole('button', {name: 'Open developer tools'})).not.toBeInTheDocument();
  });
  it('does not reuse opening history when developer samples are removed and reseeded', async () => {
    const id = 'developer-sample-test';
    let seeded = false,
      opened = false;
    const status = () => ({
      seeded,
      count: seeded ? 1 : 0,
      total: 10,
      project_ids: seeded ? [id] : [],
      version: seeded ? 'seeded' : 'empty',
    });
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: any = [];
        if (url === '/api/frontend-config') data = {developer_mode: true};
        else if (url === '/api/settings')
          data = {startup_page: 'home', comfyui_url: '', openai_model: null, instructions: ''};
        else if (url === '/api/presets') data = {};
        else if (url === '/api/developer/sample-characters') data = status();
        else if (url === '/api/developer/sample-characters/toggle') {
          seeded = !seeded;
          opened = false;
          data = {...status(), changed: 1};
        } else if (url === '/api/projects')
          data = seeded
            ? [{id, name: 'Sample', ...(opened ? {last_opened_at: '2026-01-01T00:00:00Z'} : {})}]
            : [];
        else if (url === '/api/projects/' + id + '/open') {
          opened = true;
          data = {id, last_opened_at: '2026-01-01T00:00:00Z'};
        } else if (url === '/api/projects/' + id)
          data = {id, name: 'Sample', instructions: '', cards: [], assets: [], runs: []};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App developerMode />);
    fireEvent.click(await screen.findByRole('button', {name: 'Open developer tools'}));
    fireEvent.click(await readySampleButton('Seed 10 sample characters'));
    await screen.findByText('Added 1 sample character.');
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Open Sample'}));
    await screen.findByRole('heading', {name: 'Sample'});
    await waitFor(() => expect(opened).toBe(true));
    fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
    fireEvent.click(screen.getByRole('button', {name: 'Open developer tools'}));
    fireEvent.click(await readySampleButton('Permanently remove 1 seeded sample character'));
    await screen.findByText('Permanently removed 1 sample character.');
    fireEvent.click(await readySampleButton('Seed 10 sample characters'));
    await screen.findByText('Added 1 sample character.');
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    fireEvent.click(screen.getByRole('button', {name: 'Expand sidebar'}));
    expect(
      within(screen.getByRole('complementary')).queryByRole('button', {name: 'S Sample'}),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'Open Sample'})).toBeInTheDocument();
  });
  it('keeps focus in developer tools and restores it on close', async () => {
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url === '/api/developer/sample-characters'
            ? {seeded: false, count: 0, total: 10, project_ids: [], version: 'empty'}
            : url === '/api/settings'
              ? {
                  instructions: '',
                  comfyui_url: '',
                  openai_model: null,
                  open_character_on_startup: false,
                }
              : url === '/api/presets'
                ? {}
                : [],
      })),
    );
    render(<App developerMode />);
    const trigger = screen.getByRole('button', {name: 'Open developer tools'});
    trigger.focus();
    fireEvent.click(trigger);
    const close = screen.getByRole('button', {name: 'Close dialog'});
    const seed = await readySampleButton('Seed 10 sample characters');
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, {key: 'Tab', shiftKey: true});
    expect(seed).toHaveFocus();
    fireEvent.keyDown(document, {key: 'Tab'});
    expect(close).toHaveFocus();
    fireEvent.keyDown(document, {key: 'Escape'});
    expect(trigger).toHaveFocus();
  });
  it('checks a sample layout draft before removing the active character', async () => {
    const id = 'developer-sample-test';
    let exists = true;
    const requests: string[] = [];
    const detail = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 0,
      revision: 1,
      cards: [],
      revisions: [{revision: 1, cards: []}],
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        if (options.method === 'POST') requests.push(url);
        let data: any = {};
        if (url === '/api/developer/sample-characters')
          data = {seeded: true, count: 1, total: 10, project_ids: [id], version: 'one'};
        else if (url === '/api/developer/sample-characters/toggle') {
          exists = false;
          data = {
            seeded: false,
            count: 0,
            total: 10,
            project_ids: [],
            version: 'empty',
            changed: 1,
          };
        } else if (url === '/api/projects') data = exists ? [{id, name: 'Sample'}] : [];
        else if (url === '/api/projects/' + id)
          data = {id, name: 'Sample', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/card-templates') data = [detail];
        else if (url === '/api/card-templates/basic') data = detail;
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: null,
            open_character_on_startup: true,
          };
        else if (url === '/api/workflows' || url === '/api/providers' || url === '/api/saved-cards')
          data = [];
        return {ok: true, json: async () => data};
      }),
    );
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    render(<App developerMode />);
    await screen.findByRole('heading', {name: 'Sample'});
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Unsaved'}});
    fireEvent.click(screen.getByRole('button', {name: 'Open developer tools'}));
    fireEvent.click(
      await screen.findByRole('button', {name: 'Permanently remove 1 seeded sample character'}),
    );
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Discard unsaved draft changes?'));
    expect(requests).not.toContain('/api/developer/sample-characters/toggle');
    fireEvent.click(
      screen.getByRole('button', {name: 'Permanently remove 1 seeded sample character'}),
    );
    await screen.findByText('Permanently removed 1 sample character.');
    expect(requests).toContain('/api/developer/sample-characters/toggle');
    expect(screen.queryByRole('heading', {name: 'Sample'})).not.toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(4);
    confirm.mockRestore();
  });
  it.each([false, true])(
    'shows the developer indicator only when enabled: %s',
    async (developerMode) => {
      vi.stubGlobal(
        'EventSource',
        class {
          close() {}
          onmessage: any;
        },
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          const data =
            url === '/api/settings'
              ? {
                  instructions: '',
                  comfyui_url: '',
                  openai_model: null,
                  open_character_on_startup: true,
                }
              : url === '/api/presets'
                ? {}
                : [];
          return {ok: true, json: async () => data};
        }),
      );
      render(<App developerMode={developerMode} />);
      expect(screen.queryByText('Normal mode')).not.toBeInTheDocument();
      if (developerMode) expect(screen.getByText('Developer mode')).toBeInTheDocument();
      else expect(screen.queryByText('Developer mode')).not.toBeInTheDocument();
    },
  );
  it('refreshes developer mode on focus and ignores older responses', async () => {
    let mode = false;
    let resolveOld: (value: any) => void = () => {};
    let delay = false;
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/frontend-config') {
          const data = {developer_mode: mode};
          if (delay) {
            delay = false;
            return new Promise((resolve) => {
              resolveOld = () => resolve({ok: true, json: async () => data});
            });
          }
          return {ok: true, json: async () => data};
        }
        const data =
          url === '/api/settings'
            ? {
                instructions: '',
                comfyui_url: '',
                openai_model: null,
                open_character_on_startup: false,
              }
            : url === '/api/presets'
              ? {}
              : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App developerMode />);
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText('Developer mode')).not.toBeInTheDocument());
    mode = true;
    delay = true;
    fireEvent.focus(window);
    mode = false;
    fireEvent.focus(window);
    await act(async () => {
      resolveOld(null);
    });
    expect(screen.queryByText('Developer mode')).not.toBeInTheDocument();
    mode = true;
    fireEvent.focus(window);
    await screen.findByText('Developer mode');
  });
  it('refreshes developer mode when the event stream reconnects', async () => {
    const sources: {onopen: (() => void) | null}[] = [];
    let mode = true;
    vi.stubGlobal(
      'EventSource',
      class {
        onopen: (() => void) | null = null;
        onmessage: any;
        constructor() {
          sources.push(this);
        }
        close() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const data =
          url === '/api/frontend-config'
            ? {developer_mode: mode}
            : url === '/api/presets'
              ? {}
              : url === '/api/settings'
                ? {
                    instructions: '',
                    comfyui_url: '',
                    openai_model: null,
                    open_character_on_startup: true,
                  }
                : url === '/api/projects'
                  ? [{id: 'p', name: 'Thalia'}]
                  : url === '/api/projects/p'
                    ? {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []}
                    : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App developerMode />);
    await screen.findByRole('heading', {name: 'Thalia'});
    await waitFor(() => expect(sources[0]?.onopen).toBeTruthy());
    mode = false;
    act(() => {
      sources[0].onopen?.();
    });
    await waitFor(() => expect(screen.queryByText('Developer mode')).not.toBeInTheDocument());
    mode = true;
    act(() => {
      sources[0].onopen?.();
    });
    await screen.findByText('Developer mode');
  });
  it('keeps the last known mode if a background configuration refresh fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const data =
          url === '/api/frontend-config'
            ? {developer_mode: 'false'}
            : url === '/api/settings'
              ? {
                  instructions: '',
                  comfyui_url: '',
                  openai_model: null,
                  open_character_on_startup: false,
                }
              : url === '/api/presets'
                ? {}
                : [];
        return {ok: true, json: async () => data};
      }),
    );
    try {
      render(<App developerMode />);
      fireEvent.focus(window);
      await waitFor(() => expect(log).toHaveBeenCalled());
      expect(screen.getByText('Developer mode')).toBeInTheDocument();
    } finally {
      log.mockRestore();
    }
  });
  it('warns when a generated card keeps an inactive model and allows choosing an active one', async () => {
    const card = {
      id: 'c',
      title: 'Pose',
      prompt: 'Pose prompt',
      provider: 'openai',
      parameters: {n: 2},
      workflow_id: null,
      parent_id: null,
      model_override: 'old',
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const data =
          url === '/api/presets'
            ? {}
            : url === '/api/settings'
              ? {
                  instructions: '',
                  comfyui_url: '',
                  openai_model: 'active',
                  open_character_on_startup: true,
                }
              : url === '/api/projects'
                ? [{id: 'p', name: 'Thalia'}]
                : url === '/api/projects/p'
                  ? {
                      id: 'p',
                      name: 'Thalia',
                      instructions: '',
                      cards: [card],
                      assets: [
                        {id: 'image', role: 'output', name: 'Pose', path: 'image.png', run_id: 'r'},
                      ],
                      runs: [
                        {
                          id: 'r',
                          card_id: 'c',
                          status: 'completed',
                          message: 'Complete',
                          outputs: ['image'],
                          selected: 'image',
                          snapshot: {model: 'old', card: {provider: 'openai'}},
                        },
                      ],
                    }
                  : url === '/api/providers'
                    ? [
                        {
                          id: 'openai',
                          name: 'OpenAI Images',
                          configured: true,
                          default_model: 'active',
                          models: [
                            {
                              id: 'old',
                              label: 'Old model',
                              catalogued: true,
                              active: false,
                              capabilities: {},
                              parameters: {},
                            },
                            {
                              id: 'active',
                              label: 'Active model',
                              catalogued: true,
                              active: true,
                              capabilities: {},
                              parameters: {},
                            },
                          ],
                        },
                      ]
                    : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Pose'}));
    const dialog = screen.getByRole('dialog', {name: 'Card settings'});
    expect(within(dialog).getByText(/Old model is inactive/)).toBeTruthy();
    fireEvent.click(within(dialog).getByText('Advanced'));
    const select = within(dialog).getByLabelText('OpenAI model override');
    expect(select).toHaveValue('old');
    fireEvent.change(select, {target: {value: 'active'}});
    expect(within(dialog).queryByText(/Old model is inactive/)).toBeNull();
  });
  it.each(['original', 'webp', 'jpeg'])(
    'passes the %s Studio default to batch exports',
    async (format) => {
      const override = {
        format: 'png',
        max_width: 512,
        max_height: null,
        quality: 80,
        lossless: false,
        background: '#112233',
      };
      const cards = [
        {
          id: 'pose',
          title: 'Pose',
          prompt: '',
          provider: 'openai',
          parameters: {},
          workflow_id: null,
          parent_id: null,
        },
        {
          id: 'token',
          title: 'Token',
          prompt: '',
          provider: 'openai',
          parameters: {},
          workflow_id: null,
          parent_id: null,
          export_options: override,
        },
      ];
      const requests: {url: string; options: any}[] = [];
      vi.stubGlobal(
        'EventSource',
        class {
          close() {}
          onmessage: any;
        },
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, options: any = {}) => {
          requests.push({url, options});
          if (url === '/api/projects/p/export' && options.method === 'POST')
            return {ok: false, status: 503, json: async () => ({detail: 'Export busy'})};
          const data =
            url === '/api/presets'
              ? {}
              : url === '/api/settings'
                ? {open_character_on_startup: true, default_export_format: format}
                : url === '/api/projects'
                  ? [{id: 'p', name: 'Thalia'}]
                  : url === '/api/projects/p'
                    ? {id: 'p', name: 'Thalia', instructions: '', cards, assets: [], runs: []}
                    : [];
          return {ok: true, json: async () => data};
        }),
      );
      render(<App />);
      await screen.findByRole('heading', {name: 'Thalia'});
      fireEvent.click(screen.getByRole('button', {name: 'More export actions'}));
      fireEvent.click(screen.getByRole('menuitem', {name: 'Export assets as…'}));
      expect((screen.getByLabelText('Pose export format') as HTMLSelectElement).value).toBe(format);
      expect((screen.getByLabelText('Token export format') as HTMLSelectElement).value).toBe('png');
      fireEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', {name: 'Export assets'}),
      );
      expect((await screen.findByRole('alert')).textContent).toBe('Export busy');
      const request = requests.find(
        (request) => request.url === '/api/projects/p/export' && request.options.method === 'POST',
      )!;
      expect(JSON.parse(request.options.body)).toEqual({
        card_options: {
          pose: {
            format,
            max_width: null,
            max_height: null,
            quality: 90,
            lossless: false,
            background: '#ffffff',
          },
          token: override,
        },
        excluded_card_ids: [],
        included_asset_ids: [],
      });
      expect(requests.some((request) => request.options.method === 'PUT')).toBe(false);
    },
  );
  it('groups the original gallery download with its export options', async () => {
    const requests: {url: string; options: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        requests.push({url, options});
        if (url === '/api/image-tags/assets?include_trashed=false')
          return {
            ok: true,
            json: async () => [
              {id: 'source', name: 'Artwork.png', role: 'source', project_id: 'p'},
            ],
          };
        if (url === '/api/assets/source/export')
          return {
            ok: false,
            status: 503,
            json: async () => ({detail: 'Export capacity reached; please retry.'}),
          };
        const data =
          url === '/api/presets'
            ? {}
            : url === '/api/settings'
              ? {
                  instructions: '',
                  comfyui_url: '',
                  openai_model: null,
                  open_character_on_startup: true,
                }
              : url === '/api/projects'
                ? [{id: 'p', name: 'Thalia'}]
                : url === '/api/projects/p'
                  ? {
                      id: 'p',
                      name: 'Thalia',
                      instructions: '',
                      cards: [],
                      assets: [{id: 'source', name: 'Artwork.png', role: 'source'}],
                      runs: [],
                    }
                  : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
    const link = await screen.findByRole('link', {name: 'Download Artwork.png'});
    expect(link.getAttribute('href')).toBe('/api/assets/source/file?download=true');
    const trigger = screen.getByRole('button', {name: 'Export options'});
    expect(link.parentElement?.classList.contains('image-download')).toBe(true);
    expect(link.nextElementSibling).toBe(trigger);
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('menuitem', {name: 'Download as…'})).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
    const dialog = screen.getByRole('dialog', {name: 'Download as…'});
    expect(requests.some((request) => request.url.endsWith('/export'))).toBe(false);
    const jpeg = within(dialog).getByRole('radio', {name: 'JPEG'});
    fireEvent.click(jpeg);
    fireEvent.change(within(dialog).getByLabelText('Maximum width (px)'), {target: {value: '300'}});
    fireEvent.click(within(dialog).getByRole('button', {name: 'Export image'}));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Export capacity reached; please retry.',
    );
    const request = requests.find((request) => request.url === '/api/assets/source/export')!;
    expect(JSON.parse(request.options.body)).toEqual({
      format: 'jpeg',
      max_width: 300,
      max_height: null,
      quality: 90,
      lossless: false,
      background: '#ffffff',
    });
    fireEvent.keyDown(jpeg, {key: 'Escape'});
    expect(document.activeElement).toBe(trigger);
    expect(link.getAttribute('href')).toBe('/api/assets/source/file?download=true');
  });
  it('persists the Studio default and applies it to images without card overrides', async () => {
    let settings = {
      instructions: '',
      comfyui_url: 'http://localhost:8188',
      openai_model: null,
      open_character_on_startup: true,
      default_export_format: 'original',
    };
    const requests: {url: string; options: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        requests.push({url, options});
        if (url === '/api/image-tags/assets?include_trashed=false')
          return {
            ok: true,
            json: async () => [
              {id: 'source', name: 'Artwork.png', role: 'source', project_id: 'p'},
            ],
          };
        if (url === '/api/settings' && options.method === 'PUT')
          settings = JSON.parse(options.body);
        if (url === '/api/assets/source/export')
          return {ok: false, status: 503, json: async () => ({detail: 'Export busy'})};
        const data =
          url === '/api/presets'
            ? {}
            : url === '/api/settings'
              ? settings
              : url === '/api/projects'
                ? [{id: 'p', name: 'Thalia'}]
                : url === '/api/projects/p'
                  ? {
                      id: 'p',
                      name: 'Thalia',
                      instructions: '',
                      cards: [],
                      assets: [{id: 'source', name: 'Artwork.png', role: 'source'}],
                      runs: [],
                    }
                  : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const settingsDialog = screen.getByRole('dialog', {name: 'Studio settings'});
    const format = (await within(settingsDialog).findByLabelText(
      'Default export format',
    )) as HTMLSelectElement;
    expect(format.value).toBe('original');
    fireEvent.change(format, {target: {value: 'webp'}});
    fireEvent.submit(settingsDialog.querySelector('form')!);
    await waitFor(() => expect(settings.default_export_format).toBe('webp'));
    await waitFor(() => expect(screen.queryByRole('dialog', {name: 'Studio settings'})).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
    fireEvent.click(await screen.findByRole('button', {name: 'Download Artwork.png'}));
    await screen.findByText('Export busy');
    expect(
      JSON.parse(
        requests.find((request) => request.url === '/api/assets/source/export')!.options.body,
      ).format,
    ).toBe('webp');
    fireEvent.click(screen.getByRole('button', {name: 'Export options'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
    expect(screen.getByRole('radio', {name: 'WebP'})).toBeChecked();
  });
  it('saves and restores the template card count position', async () => {
    let settings = {
      instructions: '',
      comfyui_url: 'http://localhost:8188',
      openai_model: null,
      open_character_on_startup: true,
      template_count_placement: 'right',
    };
    const basic = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 0,
      revision: 1,
      cards: [],
      revisions: [],
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        if (url === '/api/settings' && options.method === 'PUT')
          settings = JSON.parse(options.body);
        const data =
          url === '/api/settings'
            ? settings
            : url === '/api/presets'
              ? {}
              : url === '/api/projects'
                ? [{id: 'p', name: 'Thalia'}]
                : url === '/api/projects/p'
                  ? {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []}
                  : url === '/api/card-templates'
                    ? [basic]
                    : url === '/api/card-templates/basic'
                      ? basic
                      : [];
        return {ok: true, json: async () => data};
      }),
    );
    const view = render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    const list = await screen.findByRole('navigation', {name: 'Available card sets'});
    expect(list).not.toHaveClass('count-below');
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const dialog = screen.getByRole('dialog', {name: 'Studio settings'});
    fireEvent.change(within(dialog).getByLabelText('Card count position in sets'), {
      target: {value: 'below'},
    });
    fireEvent.submit(dialog.querySelector('form')!);
    await waitFor(() => expect(settings.template_count_placement).toBe('below'));
    await waitFor(() => expect(list).toHaveClass('count-below'));
    view.unmount();
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    expect(await screen.findByRole('navigation', {name: 'Available card sets'})).toHaveClass(
      'count-below',
    );
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const reopened = screen.getByRole('dialog', {name: 'Studio settings'});
    expect(within(reopened).getByLabelText('Card count position in sets')).toHaveValue('below');
    fireEvent.change(within(reopened).getByLabelText('Card count position in sets'), {
      target: {value: 'right'},
    });
    fireEvent.submit(reopened.querySelector('form')!);
    await waitFor(() =>
      expect(screen.getByRole('navigation', {name: 'Available card sets'})).not.toHaveClass(
        'count-below',
      ),
    );
  });
  it('opens and persists export settings for a card from the download menu', async () => {
    const requests: {url: string; options: any}[] = [];
    let card = {
      id: 'c',
      created: '2026-01-01',
      title: 'Pose',
      prompt: 'Pose prompt',
      provider: 'openai',
      parameters: {n: 1},
      workflow_id: null,
      parent_id: null,
      model_override: null,
      tags: [],
      export_options: {
        format: 'png',
        max_width: null,
        max_height: null,
        quality: 90,
        lossless: false,
        background: '#ffffff',
      },
    };
    const projectData = () => ({
      id: 'p',
      name: 'Thalia',
      instructions: '',
      cards: [card],
      assets: [{id: 'output', name: 'Pose.png', role: 'output', path: 'output.png', run_id: 'r'}],
      runs: [
        {
          id: 'r',
          card_id: 'c',
          title: 'Pose',
          status: 'completed',
          message: 'Done',
          outputs: ['output'],
          selected: 'output',
          snapshot: {},
        },
      ],
    });
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        requests.push({url, options});
        if (url === '/api/presets') return {ok: true, json: async () => ({})};
        if (url === '/api/settings')
          return {
            ok: true,
            json: async () => ({
              instructions: '',
              comfyui_url: '',
              openai_model: null,
              open_character_on_startup: true,
            }),
          };
        if (url === '/api/projects')
          return {ok: true, json: async () => [{id: 'p', name: 'Thalia'}]};
        if (url === '/api/projects/p') return {ok: true, json: async () => projectData()};
        if (url === '/api/image-tags/assets?include_trashed=false')
          return {
            ok: true,
            json: async () => projectData().assets.map((asset) => ({...asset, project_id: 'p'})),
          };
        if (url === '/api/providers') return {ok: true, json: async () => []};
        if (url === '/api/assets/output/export')
          return {ok: false, status: 503, json: async () => ({detail: 'Export busy'})};
        if (url === '/api/projects/p/cards/c/export-options' && options.method === 'PUT') {
          card = {...card, export_options: JSON.parse(options.body)};
          return {ok: true, json: async () => card};
        }
        return {ok: true, json: async () => []};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
    fireEvent.click(await screen.findByRole('button', {name: 'Export options'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
    const oneTimeDialog = screen.getByRole('dialog', {name: 'Download as…'});
    fireEvent.click(within(oneTimeDialog).getByRole('radio', {name: 'JPEG'}));
    fireEvent.click(within(oneTimeDialog).getByRole('button', {name: 'Cancel'}));
    fireEvent.click(screen.getByRole('button', {name: 'Export options'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export options'}));
    const dialog = screen.getByRole('dialog', {name: 'Export options for Pose'});
    expect(within(dialog).getByRole('radio', {name: 'PNG'})).toBeChecked();
    fireEvent.click(within(dialog).getByRole('radio', {name: 'JPEG'}));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Cancel'}));
    expect(
      requests.some(
        (request) =>
          request.url === '/api/projects/p/cards/c/export-options' &&
          request.options.method === 'PUT',
      ),
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', {name: 'Export options'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Export options'}));
    const reopened = screen.getByRole('dialog', {name: 'Export options for Pose'});
    expect(within(reopened).getByRole('radio', {name: 'PNG'})).toBeChecked();
    fireEvent.click(within(reopened).getByRole('radio', {name: 'WebP'}));
    fireEvent.change(within(reopened).getByLabelText('Maximum width (px)'), {
      target: {value: '512'},
    });
    fireEvent.click(within(reopened).getByRole('button', {name: 'Save export options'}));
    await waitFor(() => expect(reopened).not.toBeInTheDocument());
    expect(card.export_options).toEqual({
      format: 'webp',
      max_width: 512,
      max_height: null,
      quality: 90,
      lossless: false,
      background: '#ffffff',
    });
    const saveRequest = requests.find(
      (request) =>
        request.url === '/api/projects/p/cards/c/export-options' &&
        request.options.method === 'PUT',
    );
    expect(saveRequest).toBeTruthy();
    expect(JSON.parse(saveRequest!.options.body)).toEqual(card.export_options);
    expect(
      requests.some(
        (request) => request.url === '/api/projects/p/cards/c' && request.options.method === 'PUT',
      ),
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', {name: 'Download Pose.png'}));
    expect((await screen.findByRole('alert')).textContent).toBe('Export busy');
    expect(
      JSON.parse(
        requests.find((request) => request.url === '/api/assets/output/export')!.options.body,
      ),
    ).toEqual(card.export_options);
    fireEvent.click(screen.getByRole('button', {name: 'Export options'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Download as…'}));
    const updatedDialog = screen.getByRole('dialog', {name: 'Download as…'});
    expect(within(updatedDialog).getByRole('radio', {name: 'WebP'})).toBeChecked();
    expect(
      (within(updatedDialog).getByLabelText('Maximum width (px)') as HTMLInputElement).value,
    ).toBe('512');
    fireEvent.click(within(updatedDialog).getByRole('button', {name: 'Cancel'}));
    fireEvent.click(screen.getByRole('button', {name: /Generation cards/}));
    fireEvent.click(screen.getByRole('button', {name: 'View image for Pose'}));
    const viewer = await screen.findByRole('dialog', {name: /Pose/});
    fireEvent.click(within(viewer).getByRole('button', {name: 'Download'}));
    await waitFor(() =>
      expect(
        requests.filter((request) => request.url === '/api/assets/output/export'),
      ).toHaveLength(2),
    );
    expect(
      JSON.parse(
        requests.filter((request) => request.url === '/api/assets/output/export')[1].options.body,
      ),
    ).toEqual(card.export_options);
  });
  it('preserves card edits across export saving and saves with the refreshed concurrency token', async () => {
    const requests: {url: string; options: any}[] = [];
    let version = 'before-export';
    let card = {
      id: 'c',
      created: '2026-01-01',
      title: 'Pose',
      prompt: 'Pose prompt',
      provider: 'openai',
      parameters: {n: 1},
      workflow_id: null,
      parent_id: null,
      model_override: null,
      tags: [],
      export_options: {
        format: 'png',
        max_width: null,
        max_height: null,
        quality: 90,
        lossless: false,
        background: '#ffffff',
      },
    };
    const projectData = () => ({
      id: 'p',
      name: 'Thalia',
      instructions: '',
      cards: [{...card, edit_version: version}],
      assets: [],
      runs: [],
    });
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: any = {}) => {
        requests.push({url, options});
        if (url === '/api/presets') return {ok: true, json: async () => ({})};
        if (url === '/api/settings')
          return {
            ok: true,
            json: async () => ({
              instructions: '',
              comfyui_url: '',
              openai_model: null,
              open_character_on_startup: true,
            }),
          };
        if (url === '/api/projects')
          return {ok: true, json: async () => [{id: 'p', name: 'Thalia'}]};
        if (url === '/api/projects/p') return {ok: true, json: async () => projectData()};
        if (url === '/api/providers') return {ok: true, json: async () => []};
        if (url === '/api/projects/p/cards/c/export-options' && options.method === 'PUT') {
          const {base_version, ...export_options} = JSON.parse(options.body);
          if (base_version !== version)
            return {ok: false, json: async () => ({detail: 'Concurrent card edit'})};
          version = 'after-export';
          card = {...card, export_options};
          return {ok: true, json: async () => ({...card, edit_version: version})};
        }
        if (url === '/api/projects/p/cards/c' && options.method === 'PUT') {
          const {base_version, ...draft} = JSON.parse(options.body);
          if (base_version !== version)
            return {ok: false, json: async () => ({detail: 'Concurrent card edit'})};
          card = {...card, ...draft};
          version = 'after-card-save';
          return {ok: true, json: async () => card};
        }
        return {ok: true, json: async () => []};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Pose'}));
    const cardDialog = screen.getByRole('dialog', {name: 'Card settings'});
    const cardTitle = within(cardDialog).getByLabelText('Card title') as HTMLInputElement;
    fireEvent.change(cardTitle, {target: {value: 'Unsaved title'}});
    fireEvent.change(within(cardDialog).getByLabelText('Message prompt'), {
      target: {value: 'Unsaved prompt'},
    });
    const generationSettings = within(cardDialog).getByRole('region', {
      name: 'Model and AI generation',
    });
    const otherSettings = within(cardDialog).getByRole('region', {name: 'Other settings'});
    const advanced = within(generationSettings).getByText('Advanced', {selector: 'summary'});
    const form = cardDialog.querySelector('form')!;
    expect(form.lastElementChild?.classList.contains('form-actions')).toBe(true);
    expect(within(generationSettings).getByLabelText('Message prompt')).toBeTruthy();
    expect(
      generationSettings.compareDocumentPosition(otherSettings) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const editExportOptions = within(otherSettings).getByRole('button', {
      name: 'Edit export options',
    });
    expect(
      advanced.compareDocumentPosition(editExportOptions) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(cardDialog).getByText('PNG · Original dimensions')).toBeTruthy();
    expect(within(cardDialog).queryByRole('group', {name: 'Format'})).toBeNull();
    fireEvent.click(editExportOptions);
    const exportDialog = screen.getByRole('dialog', {name: 'Export options for Unsaved title'});
    fireEvent.click(within(exportDialog).getByRole('radio', {name: 'WebP'}));
    fireEvent.change(within(exportDialog).getByLabelText('Maximum width (px)'), {
      target: {value: '512'},
    });
    fireEvent.click(within(exportDialog).getByRole('button', {name: 'Save export options'}));
    await waitFor(() => expect(exportDialog).not.toBeInTheDocument());
    expect(card.export_options.format).toBe('webp');
    expect(within(cardDialog).getByText('WebP · Up to 512 px wide')).toBeTruthy();
    expect(card.title).toBe('Pose');
    expect(cardTitle.value).toBe('Unsaved title');
    expect(
      requests.some(
        (request) => request.url === '/api/projects/p/cards/c' && request.options.method === 'PUT',
      ),
    ).toBe(false);
    fireEvent.click(within(cardDialog).getByRole('button', {name: 'Save card'}));
    await waitFor(() => expect(screen.queryByRole('dialog', {name: 'Card settings'})).toBeNull());
    const submitted = JSON.parse(
      requests.find(
        (request) => request.url === '/api/projects/p/cards/c' && request.options.method === 'PUT',
      )!.options.body,
    );
    expect(submitted.base_version).toBe('after-export');
    expect(submitted.title).toBe('Unsaved title');
    expect(submitted.prompt).toBe('Unsaved prompt');
    expect(card.title).toBe('Unsaved title');
    expect(card.prompt).toBe('Unsaved prompt');
    expect(card.export_options.format).toBe('webp');
    expect(card.export_options.max_width).toBe(512);
  });
  it.each([
    ['last_opened', 'second', 'Second'],
    ['last_edited', 'second', 'First'],
    ['last_opened', 'deleted', 'First'],
  ])(
    'selects the correct startup character for %s with remembered ID %s',
    async (startup_page, lastId, title) => {
      window.localStorage.setItem('character-forge:last-character', lastId);
      const projects = [
        {id: 'first', name: 'First', created: '2026-01-01', last_edited_at: '2026-11-23T12:00:00'},
        {
          id: 'second',
          name: 'Second',
          created: '2026-01-02',
          last_opened_at: '2026-11-20T12:00:00',
          last_edited_at: '2026-11-22T12:00:00',
        },
      ];
      vi.stubGlobal(
        'EventSource',
        class {
          close() {}
          onmessage: any;
        },
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          let data: any = {};
          if (url === '/api/presets') data = {};
          else if (url === '/api/workflows' || url === '/api/providers') data = [];
          else if (url === '/api/settings')
            data = {
              instructions: '',
              comfyui_url: '',
              openai_model: null,
              open_character_on_startup: true,
              startup_page,
            };
          else if (url === '/api/projects') data = projects;
          else if (url.endsWith('/open')) data = {last_opened_at: '2026-11-24T12:00:00'};
          else if (url.startsWith('/api/projects/'))
            data = {
              ...projects.find((p) => url.endsWith('/' + p.id)),
              instructions: '',
              cards: [],
              assets: [],
              runs: [],
            };
          return {ok: true, json: async () => data};
        }),
      );
      const first = render(<App />);
      await screen.findByRole('heading', {name: title});
      await waitFor(() =>
        expect((screen.getByLabelText('Default OpenAI model') as HTMLSelectElement).disabled).toBe(
          false,
        ),
      );
      fireEvent.click(screen.getByRole('button', {name: 'S Second'}));
      await screen.findByRole('heading', {name: 'Second'});
      await waitFor(() =>
        expect(window.localStorage.getItem('character-forge:last-character')).toBe('second'),
      );
      first.unmount();
      render(<App />);
      await screen.findByRole('heading', {
        name: startup_page === 'last_edited' ? 'First' : 'Second',
      });
    },
  );
  it('navigates home and respects the saved startup preference', async () => {
    let settings = {
      instructions: '',
      comfyui_url: 'http://localhost:8188',
      openai_model: null as string | null,
      open_character_on_startup: true,
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        let data: any = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows') data = [];
        else if (url === '/api/providers')
          data = [
            {
              id: 'openai',
              configured: true,
              default_model: 'flare',
              models: [
                {
                  id: 'flare',
                  label: 'Flare',
                  catalogued: true,
                  active: true,
                  capabilities: {},
                  parameters: {},
                },
              ],
            },
          ];
        else if (url === '/api/settings') {
          if (opts.method === 'PUT') settings = JSON.parse(opts.body);
          data = settings;
        } else if (url === '/api/projects')
          data = [{id: 'p', name: 'Thalia', last_opened_at: '2026-01-01'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/projects/p/open') data = {last_opened_at: '2026-01-01'};
        return {ok: true, json: async () => data};
      }),
    );
    const first = render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
    expect(screen.getByRole('heading', {name: /One character/})).toBeTruthy();
    expect(document.querySelector('.project-list')).toHaveClass('sidebar-collapsed');
    expect(screen.queryByRole('button', {name: 'T Thalia'})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Expand sidebar'}));
    fireEvent.click(screen.getByRole('button', {name: 'T Thalia'}));
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
    expect(screen.getByRole('button', {name: 'Expand sidebar'})).toBeInTheDocument();
    expect(document.querySelector('.project-list')).toHaveClass('sidebar-collapsed');
    fireEvent.click(screen.getByRole('button', {name: 'Expand sidebar'}));
    fireEvent.click(screen.getByRole('button', {name: 'T Thalia'}));
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    expect((screen.getByLabelText('Interface language') as HTMLSelectElement).value).toBe('en');
    expect(screen.queryByLabelText('Frontend diagnostic language')).toBeNull();
    expect(screen.queryByLabelText('Backend language')).toBeNull();
    fireEvent.change(screen.getByLabelText('Interface language'), {target: {value: 'en'}});
    expect(window.localStorage.getItem('character-forge:frontend-language')).toBe('en');
    fireEvent.change(screen.getByLabelText('On startup'), {target: {value: 'home'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save settings'}));
    await waitFor(() => expect(settings.open_character_on_startup).toBe(false));
    expect(settings).not.toHaveProperty('backend_locale');
    expect(settings).not.toHaveProperty('frontend_locale');
    expect(settings).not.toHaveProperty('diagnostic_locale');
    first.unmount();
    render(<App />);
    await screen.findByRole('button', {name: 'Expand sidebar'});
    expect(screen.queryByRole('heading', {name: 'Thalia'})).toBeNull();
    expect(screen.getByRole('heading', {name: /One character/})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Expand sidebar'}));
    fireEvent.click(screen.getByRole('button', {name: 'T Thalia'}));
    await screen.findByRole('heading', {name: 'Thalia'});
  });
  it('does not reopen a character when an in-flight refresh completes after going home', async () => {
    const eventSources: {onmessage: (() => void) | null}[] = [];
    let resolveProject: (value: any) => void = () => {};
    let delayed = false;
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: (() => void) | null = null;
        constructor() {
          eventSources.push(this);
        }
        close() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: any = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: null,
            open_character_on_startup: true,
          };
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/projects/p') {
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []};
          if (delayed)
            return new Promise((resolve) => {
              resolveProject = () => resolve({ok: true, json: async () => data});
            });
        }
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    delayed = true;
    await waitFor(() => expect(eventSources[0]?.onmessage).toBeTruthy());
    eventSources[0].onmessage?.();
    fireEvent.click(screen.getByRole('link', {name: 'Character Forge home'}));
    await act(async () => {
      resolveProject(null);
    });
    expect(screen.getByRole('heading', {name: /One character/})).toBeTruthy();
    expect(screen.queryByRole('heading', {name: 'Thalia'})).toBeNull();
  });
  it('logs failed background refreshes in the frontend diagnostic language', async () => {
    const eventSources: {onmessage: (() => void) | null}[] = [];
    let fail = false;
    const failure = new Error('network unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    diagnosticsI18n.addResourceBundle(
      'fr',
      'translation',
      {projectRefreshFailed: 'Erreur de mise à jour.'},
      true,
      true,
    );
    vi.stubGlobal(
      'EventSource',
      class {
        onmessage: (() => void) | null = null;
        constructor() {
          eventSources.push(this);
        }
        close() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/projects/p' && fail) throw failure;
        const data =
          url === '/api/presets'
            ? {}
            : url === '/api/settings'
              ? {
                  instructions: '',
                  comfyui_url: '',
                  openai_model: null,
                  open_character_on_startup: true,
                }
              : url === '/api/projects'
                ? [{id: 'p', name: 'Thalia'}]
                : url === '/api/projects/p'
                  ? {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []}
                  : [];
        return {ok: true, json: async () => data};
      }),
    );
    try {
      await diagnosticsI18n.changeLanguage('fr');
      render(<App />);
      await screen.findByRole('heading', {name: 'Thalia'});
      await waitFor(() => expect(eventSources[0]?.onmessage).toBeTruthy());
      fail = true;
      eventSources[0].onmessage?.();
      await waitFor(() => expect(log).toHaveBeenCalledWith('Erreur de mise à jour.', failure));
    } finally {
      await diagnosticsI18n.changeLanguage('en');
      diagnosticsI18n.removeResourceBundle('fr', 'translation');
      log.mockRestore();
    }
  });
  it('saves and applies card templates', async () => {
    const cards = [
      {
        id: 'a',
        title: 'Pose',
        prompt: 'Pose prompt',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
    ];
    const templates = [{id: 'basic', name: 'Basic', builtin: true, card_count: 8}];
    const requests: {url: string; method: string; body: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const method = opts.method || 'GET';
        const body = opts.body ? JSON.parse(opts.body) : null;
        requests.push({url, method, body});
        let data: any = {};
        if (url === '/api/presets') data = {Pose: 'Pose prompt'};
        else if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards, assets: [], runs: []};
        else if (url === '/api/projects/p/cards/batch-template' && method === 'POST') {
          data = {id: 'saved', name: body.name, builtin: false, card_count: 1};
          templates.push(data);
        } else if (url === '/api/card-templates') data = templates;
        else if (url === '/api/card-templates/basic')
          data = {...templates[0], revision: 1, cards: [], revisions: []};
        else if (url === '/api/card-templates/saved')
          data = {
            ...templates[1],
            revision: 1,
            cards: [cards[0]],
            revisions: [{revision: 1, cards: [cards[0]]}],
          };
        else if (url === '/api/projects/p/card-templates/saved') {
          cards.push({...cards[0], id: 'b', title: 'Copied pose'});
          data = [];
        }
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByLabelText('Select Pose'));
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards as new card set'}));
    fireEvent.change(screen.getByLabelText('Card set name'), {target: {value: 'My cards'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save card set'}));
    await waitFor(() =>
      expect(
        requests.find(
          (r) => r.url === '/api/projects/p/cards/batch-template' && r.method === 'POST',
        )?.body,
      ).toEqual({name: 'My cards', card_ids: ['a'], parent_policy: 'require_selected'}),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    expect(await screen.findByRole('button', {name: 'Basic (8 cards)'})).toBeTruthy();
    expect(screen.queryByLabelText('Save current cards as a layout template')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'My cards (1 card)'}));
    await screen.findByText('Pose prompt');
    await waitFor(() =>
      expect(
        screen.getByRole('button', {name: 'Select cards from set for character'}),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Select cards from set for character'}));
    fireEvent.click(screen.getByRole('button', {name: 'Add to character'}));
    await screen.findByRole('heading', {name: 'Copied pose'});
    expect(
      requests.some((r) => r.url === '/api/projects/p/card-templates/saved' && r.method === 'POST'),
    ).toBe(true);
  });
  it('protects layout drafts when leaving the tab or switching characters', async () => {
    const detail = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 0,
      revision: 1,
      cards: [],
      revisions: [{revision: 1, cards: []}],
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: any = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows' || url === '/api/providers' || url === '/api/saved-cards')
          data = [];
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects')
          data = [
            {id: 'p', name: 'Thalia', last_opened_at: '2026-01-02'},
            {id: 'q', name: 'Other', last_opened_at: '2026-01-01'},
          ];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/projects/q')
          data = {id: 'q', name: 'Other', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/card-templates') data = [detail];
        else if (url === '/api/card-templates/basic') data = detail;
        return {ok: true, json: async () => data};
      }),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Unsaved'}});
    fireEvent.click(screen.getByRole('button', {name: 'Saved cards'}));
    expect((screen.getByLabelText('Draft name') as HTMLInputElement).value).toBe('Unsaved');
    await waitFor(() =>
      expect(
        (screen.getByRole('button', {name: 'New blank draft'}) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', {name: 'O Other'}));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('heading', {name: 'Thalia'})).toBeTruthy();
    expect((screen.getByLabelText('Draft name') as HTMLInputElement).value).toBe('Unsaved');
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/projects/q/open'),
    ).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', {name: 'View all'}));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
    expect(screen.getByRole('heading', {name: 'Thalia'})).toBeTruthy();
    expect((screen.getByLabelText('Draft name') as HTMLInputElement).value).toBe('Unsaved');
  });
  it('protects a layout draft when storage refresh tries to navigate home', async () => {
    const detail = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 0,
      revision: 1,
      cards: [],
      revisions: [{revision: 1, cards: []}],
    };
    let projectExists = true;
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: any = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows' || url === '/api/providers' || url === '/api/saved-cards')
          data = [];
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: null,
            open_character_on_startup: true,
          };
        else if (url === '/api/projects') data = projectExists ? [{id: 'p', name: 'Thalia'}] : [];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/card-templates') data = [detail];
        else if (url === '/api/card-templates/basic') data = detail;
        return {ok: true, json: async () => data};
      }),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    fireEvent.click(await screen.findByRole('button', {name: 'New blank draft'}));
    fireEvent.change(screen.getByLabelText('Draft name'), {target: {value: 'Unsaved'}});
    projectExists = false;
    act(() => {
      window.dispatchEvent(new Event('storage'));
    });
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Discard unsaved draft changes?'));
    expect(screen.getByRole('heading', {name: 'Thalia'})).toBeTruthy();
    expect((screen.getByLabelText('Draft name') as HTMLInputElement).value).toBe('Unsaved');
  });
  it('hides inactive OpenAI models in the layout draft editor', async () => {
    const templateCard = {
      id: 'a',
      title: 'Pose',
      prompt: '',
      provider: 'openai',
      parameters: {},
      workflow_id: null,
      parent_id: null,
      model_override: null,
      tags: [],
      export_options: null,
    };
    const detail = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 1,
      revision: 1,
      cards: [templateCard],
      revisions: [{revision: 1, cards: [templateCard]}],
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: any = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows') data = [];
        else if (url === '/api/providers')
          data = [
            {
              id: 'openai',
              name: 'OpenAI Images',
              configured: true,
              default_model: 'active-model',
              models: [
                {
                  id: 'active-model',
                  label: 'Active model',
                  catalogued: true,
                  active: true,
                  capabilities: {},
                  parameters: {},
                },
                {
                  id: 'inactive-model',
                  label: 'Inactive model',
                  catalogued: true,
                  active: false,
                  capabilities: {},
                  parameters: {},
                },
              ],
            },
          ];
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: 'active-model',
            open_character_on_startup: true,
          };
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/card-templates') data = [detail];
        else if (url === '/api/card-templates/basic') data = detail;
        else if (url === '/api/saved-cards') data = [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Card sets'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Copy Basic to draft'}));
    const modelSelect = screen.getByLabelText('OpenAI model override');
    expect(within(modelSelect).getByRole('option', {name: 'Active model'})).toBeTruthy();
    expect(within(modelSelect).queryByRole('option', {name: 'Inactive model'})).toBeNull();
  });
  it('saves individual cards with an explicit connection choice and adds them unconnected', async () => {
    const cards = [
      {
        id: 'a',
        title: 'Parent',
        prompt: 'Parent',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'b',
        title: 'Child',
        prompt: 'Child',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: 'a',
      },
    ];
    let saved: {
      id: string;
      card: (typeof cards)[number];
      connection_metadata: {parent_card: {title: string}} | null;
    }[] = [];
    const requests: {url: string; method: string; body: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const method = opts.method || 'GET';
        const body = opts.body ? JSON.parse(opts.body) : null;
        requests.push({url, method, body});
        let data: any = [];
        if (url === '/api/presets') data = {};
        else if (url === '/api/settings')
          data = {instructions: '', comfyui_url: '', openai_model: null};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards, assets: [], runs: []};
        else if (url === '/api/projects/p/cards/batch-save' && method === 'POST') {
          for (const id of body.card_ids) {
            const source = cards.find((card) => card.id === id)!;
            saved.push({
              id: String(saved.length + 1),
              card: {...source, parent_id: null},
              connection_metadata:
                body.include_connection && source.parent_id
                  ? {parent_card: {title: 'Parent'}}
                  : null,
            });
          }
          data = saved;
        } else if (url === '/api/saved-cards') data = saved;
        else if (url === '/api/saved-cards/2' && method === 'DELETE') {
          saved = saved.filter((item) => item.id !== '2');
          data = {ok: true};
        } else if (url === '/api/projects/p/saved-cards/1') {
          cards.push({...saved[0].card, id: 'copy', title: 'Copied child'});
          data = {};
        }
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Saved cards'}));
    await screen.findByText('No saved cards yet.');
    fireEvent.click(screen.getByRole('button', {name: 'Add from character'}));
    const picker = within(screen.getByRole('dialog', {name: 'Add from character'}));
    expect(picker.getByText('0 cards selected')).toBeInTheDocument();
    fireEvent.change(picker.getByRole('searchbox'), {target: {value: 'child'}});
    expect(picker.queryByRole('checkbox', {name: 'Parent'})).toBeNull();
    fireEvent.click(picker.getByRole('checkbox', {name: 'Child'}));
    expect(picker.queryByRole('alert')).toBeNull();
    fireEvent.click(
      screen.getByLabelText('Include connection metadata (connections are not restored)'),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Add'}));
    await screen.findByText(/Connection to Parent saved as metadata only; not restored/);
    expect(requests.find((r) => r.url === '/api/projects/p/cards/batch-save')?.body).toEqual({
      card_ids: ['b'],
      include_connection: true,
    });
    const reopen = screen.getByRole('button', {name: 'Add from character'});
    await waitFor(() => expect(reopen).toHaveFocus());
    fireEvent.click(reopen);
    fireEvent.click(screen.getByRole('checkbox', {name: 'Child'}));
    fireEvent.click(screen.getByRole('button', {name: 'Add'}));
    await waitFor(() =>
      expect(screen.getAllByRole('button', {name: 'Delete saved card'})).toHaveLength(2),
    );
    expect(
      requests.filter((r) => r.url === '/api/projects/p/cards/batch-save')[1].body
        .include_connection,
    ).toBe(false);
    fireEvent.click(screen.getAllByRole('button', {name: 'Delete saved card'})[1]);
    await waitFor(() =>
      expect(screen.getAllByRole('button', {name: 'Delete saved card'})).toHaveLength(1),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Add to Thalia'}));
    await screen.findByRole('heading', {name: 'Copied child'});
    expect(
      requests.some((r) => r.url === '/api/projects/p/saved-cards/1' && r.method === 'POST'),
    ).toBe(true);
  });
  it('adds selected template cards and creates a saved card from scratch', async () => {
    const first = {
      id: 'a',
      title: 'First',
      prompt: 'First prompt',
      provider: 'openai',
      parameters: {},
      workflow_id: null,
      parent_id: null,
    };
    const second = {...first, id: 'b', title: 'Second'};
    const detail = {
      id: 'basic',
      name: 'Basic',
      builtin: true,
      card_count: 2,
      revision: 1,
      cards: [first, second],
      revisions: [{revision: 1, cards: [first, second]}],
    };
    const custom = {
      ...detail,
      id: 'custom',
      name: 'Custom',
      builtin: false,
      revision: 2,
      cards: [second],
      revisions: [...detail.revisions, {revision: 2, cards: [second]}],
    };
    const requests: {url: string; method: string; body: any}[] = [];
    let saved: any[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const method = opts.method || 'GET',
          body = opts.body ? JSON.parse(opts.body) : null;
        requests.push({url, method, body});
        let data: any = [];
        if (url === '/api/presets') data = {};
        else if (url === '/api/settings') data = {open_character_on_startup: true};
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets: [], runs: []};
        else if (url === '/api/card-templates') data = [detail, custom];
        else if (url === '/api/card-templates/basic') data = detail;
        else if (url === '/api/card-templates/custom') data = custom;
        else if (url === '/api/card-templates/custom/saved-cards') {
          saved = body.card_ids.map((id: string) => ({id, card: id === 'a' ? first : second}));
          data = saved;
        } else if (url === '/api/saved-cards/drafts') {
          saved.push({id: 'new', card: body.card});
          data = {id: 'new', revision: 1};
        } else if (url.startsWith('/api/saved-cards')) data = saved;
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Saved cards'}));
    await screen.findByText('No saved cards yet.');
    fireEvent.click(screen.getByRole('button', {name: 'Add from card set'}));
    const picker = await screen.findByRole('dialog', {name: 'Add from card set'});
    fireEvent.click(within(picker).getByRole('checkbox', {name: 'First'}));
    fireEvent.change(within(picker).getByLabelText('Card set'), {target: {value: 'custom'}});
    await waitFor(() => expect(screen.getByLabelText('Inspect revision')).toHaveValue('2'));
    expect(screen.getByText('0 cards selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', {name: 'Second'}));
    fireEvent.change(screen.getByLabelText('Inspect revision'), {target: {value: '1'}});
    expect(screen.getByRole('checkbox', {name: 'Second'})).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', {name: 'First'}));
    fireEvent.change(screen.getByRole('searchbox', {name: 'Filter cards'}), {
      target: {value: 'second'},
    });
    fireEvent.click(screen.getByRole('checkbox', {name: 'Second'}));
    expect(screen.getByText('2 cards selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: 'Add'}));
    await screen.findByRole('heading', {name: 'First'});
    expect(requests.find((r) => r.url === '/api/card-templates/custom/saved-cards')?.body).toEqual({
      card_ids: ['a', 'b'],
      revision: 1,
    });
    await waitFor(() =>
      expect(screen.getByRole('button', {name: 'Add from card set'})).toHaveFocus(),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Create new'}));
    const editor = screen.getByRole('dialog');
    fireEvent.change(within(editor).getByLabelText('Card title'), {target: {value: 'Original'}});
    fireEvent.change(within(editor).getByLabelText('Message prompt'), {
      target: {value: 'New prompt'},
    });
    fireEvent.click(within(editor).getByRole('button', {name: 'Save as new card'}));
    await screen.findByRole('heading', {name: 'Original'});
    expect(requests.find((r) => r.url === '/api/saved-cards/drafts')?.body.card).toMatchObject({
      title: 'Original',
      prompt: 'New prompt',
      parent_id: null,
    });
  });
  it('keeps template failures in the creation dialog without falling back to blank', async () => {
    let attempts = 0;
    const posts: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: RequestInit) => {
        if (url === '/api/card-templates') {
          if (!attempts++) return {ok: false, json: async () => ({detail: 'Offline'})};
          return {
            ok: true,
            json: async () => [{id: 'custom', name: 'Portraits', builtin: false, card_count: 1}],
          };
        }
        if (url === '/api/projects' && opts.method === 'POST') {
          posts.push(JSON.parse(String(opts.body)));
          return {ok: false, json: async () => ({detail: 'Template not found'})};
        }
        return {ok: true, json: async () => (url === '/api/settings' ? {} : [])};
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: 'Create your first character'}));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Character name'), {target: {value: 'Nova'}});
    fireEvent.change(dialog.getByLabelText(/Display name/), {target: {value: ' Star  Light '}});
    const choice = dialog.getByLabelText('Start with');
    const submit = dialog.getByRole('button', {name: 'Create character'});
    fireEvent.change(choice, {target: {value: 'template'}});
    expect(await dialog.findByRole('alert')).toHaveTextContent('Offline');
    expect(submit).toBeDisabled();
    fireEvent.click(dialog.getByRole('button', {name: 'Retry'}));
    fireEvent.change(await dialog.findByLabelText('Layout template'), {target: {value: 'custom'}});
    fireEvent.click(submit);
    expect(await dialog.findByRole('alert')).toHaveTextContent('Template not found');
    expect(posts).toEqual([
      {name: 'Nova', display_name: 'Star Light', instructions: '', template_id: 'custom'},
    ]);
    fireEvent.change(choice, {target: {value: 'blank'}});
    expect(submit).toBeEnabled();
    expect(dialog.queryByLabelText('Layout template')).not.toBeInTheDocument();
  });
  it.each(['blank', 'template'])('runs a pipeline after a %s start', async (start) => {
    let exists = false;
    const cards: unknown[] = [];
    const requests: {url: string; method: string; body: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const method = opts.method || 'GET';
        const body = opts.body ? JSON.parse(opts.body) : null;
        requests.push({url, method, body});
        let data: any = {};
        if (url === '/api/card-templates')
          return {
            ok: true,
            json: async () => [
              {id: 'basic', name: 'Basic', builtin: true, card_count: 8},
              {id: 'custom', name: 'Basic', builtin: false, card_count: 1},
            ],
          };
        if (url === '/api/presets') data = {Pose: 'A dynamic pose'};
        else if (url === '/api/workflows') data = [];
        else if (url === '/api/providers') data = [{id: 'openai', configured: false}];
        else if (url === '/api/settings')
          data = {instructions: 'Preserve identity', comfyui_url: 'http://localhost:8188'};
        else if (url === '/api/projects' && method === 'POST') {
          exists = true;
          if (body.template_id === 'custom') {
            cards.push({id: 'template-card', title: 'Portrait', provider: 'openai'});
          }
          data = {id: 'p', name: body.name};
        } else if (url === '/api/projects') data = exists ? [{id: 'p', name: 'Thalia'}] : [];
        else if (url === '/api/projects/p/cards') {
          data = {...body, id: 'c'};
          cards.push(data);
        } else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards, assets: [], runs: []};
        else if (url === '/api/projects/p/runs') data = [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: 'Create your first character'}));
    fireEvent.change(screen.getByLabelText('Character name'), {target: {value: 'Thalia'}});
    const choice = screen.getByLabelText('Start with') as HTMLSelectElement;
    expect(choice.value).toBe('blank');
    if (start === 'template') {
      fireEvent.change(choice, {target: {value: 'template'}});
      expect(screen.getByRole('button', {name: 'Create character'})).toBeDisabled();
      expect(await screen.findByRole('option', {name: 'Basic — 1 card'})).toHaveValue('custom');
      expect(screen.getByRole('option', {name: 'Basic (built-in) — 8 cards'})).toHaveValue('basic');
      fireEvent.change(screen.getByLabelText('Layout template'), {target: {value: 'custom'}});
    }
    fireEvent.click(screen.getByRole('button', {name: 'Create character'}));
    await screen.findByRole('heading', {name: 'Thalia'});
    expect(
      requests.filter((r) => r.url === '/api/projects' && r.method === 'POST').map((r) => r.body),
    ).toEqual([
      {name: 'Thalia', instructions: '', ...(start === 'template' ? {template_id: 'custom'} : {})},
    ]);
    if (start === 'blank') {
      expect(screen.queryByRole('heading', {name: 'Portrait'})).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', {name: /Add a generation card/}));
      fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    }
    await screen.findByRole('heading', {name: start === 'template' ? 'Portrait' : 'Pose'});
    const expectedCardId = start === 'template' ? 'template-card' : 'c';
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    await waitFor(() =>
      expect(
        requests.some(
          (r) =>
            r.url.endsWith('/runs') &&
            r.body.pipeline &&
            r.body.card_ids.length === 1 &&
            r.body.card_ids[0] === expectedCardId,
        ),
      ).toBe(true),
    );
  });
  it('labels generated versions in the gallery and on cards', async () => {
    const cards = [
      {
        id: 'a',
        title: 'Pose',
        prompt: 'Pose',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
      {
        id: 'b',
        title: 'Portrait',
        prompt: 'Portrait',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
      },
    ];
    const runs = [
      {
        id: 'r2',
        card_id: 'a',
        outputs: ['i3'],
        selected: 'i3',
        status: 'completed',
        message: 'Complete',
        revision_of: 'r1',
      },
      {
        id: 'r1',
        card_id: 'a',
        outputs: ['i1', 'i2'],
        selected: 'i1',
        status: 'completed',
        message: 'Complete',
      },
      {
        id: 'r3',
        card_id: 'b',
        outputs: ['i4'],
        selected: 'i4',
        status: 'completed',
        message: 'Complete',
      },
      {id: 'r4', card_id: 'a', outputs: [], status: 'queued', message: 'Queued'},
    ];
    const assets = [
      {id: 'i1', role: 'output', name: 'Pose', run_id: 'r1'},
      {id: 'i2', role: 'output', name: 'Pose', run_id: 'r1'},
      {id: 'i3', role: 'output', name: 'Pose', run_id: 'r2'},
      {id: 'i4', role: 'output', name: 'Portrait', run_id: 'r3'},
    ];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        let data: any = {};
        if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: null,
            open_character_on_startup: true,
          };
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/image-tags') data = [];
        else if (url === '/api/image-tags/assets?include_trashed=false')
          data = assets.map((asset) => ({...asset, project_id: 'p'}));
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards, assets, runs};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Pose'}));
    expect(screen.getByRole('heading', {name: 'Card settings'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    const pose = screen.getByRole('heading', {name: 'Pose'}).closest('article')!;
    const portrait = screen.getByRole('heading', {name: 'Portrait'}).closest('article')!;
    expect(within(pose).getByText('v2')).toBeTruthy();
    expect(within(pose).getByRole('img', {name: 'Pose'}).getAttribute('src')).toBe(
      '/api/assets/i3/file',
    );
    expect(
      within(portrait).getByRole('button', {name: 'Version history for Portrait'}).textContent,
    ).toBe('v1');
    fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
    expect(await screen.findAllByText('v1')).toHaveLength(3);
    expect(screen.getAllByText('v2')).toHaveLength(1);
  });
  it('opens the card image and clears its preview without removing gallery images', async () => {
    const cards = [
      {
        id: 'a',
        title: 'Pose',
        prompt: 'Pose',
        provider: 'openai',
        parameters: {},
        workflow_id: null,
        parent_id: null,
        cleared_output_ids: [] as string[],
      },
    ];
    const runs = [
      {
        id: 'r',
        card_id: 'a',
        outputs: ['i'],
        selected: 'i',
        status: 'completed',
        message: 'Complete',
      },
    ];
    const assets = [{id: 'i', role: 'output', name: 'Pose', run_id: 'r'}];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        let data: any = {};
        if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: null,
            open_character_on_startup: true,
          };
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/image-tags') data = [];
        else if (url === '/api/image-tags/assets?include_trashed=false')
          data = assets.map((asset) => ({...asset, project_id: 'p'}));
        else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards, assets, runs};
        else if (url === '/api/projects/p/cards/a/preview/clear')
          cards[0].cleared_output_ids = JSON.parse(opts.body).output_ids;
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole('button', {name: 'View image for Pose'}));
    const viewer = await screen.findByRole('dialog', {name: 'Image: Pose'});
    fireEvent.click(within(viewer).getByRole('button', {name: 'More'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Clear preview'}));
    fireEvent.click(screen.getByRole('button', {name: 'Clear preview'}));
    await waitFor(() => expect(screen.queryByRole('dialog', {name: 'Image: Pose'})).toBeNull());
    expect(screen.queryByRole('button', {name: 'View image for Pose'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: /Asset gallery/}));
    expect((await screen.findByRole('img', {name: 'Pose'})).getAttribute('src')).toBe(
      '/api/assets/i/file',
    );
  });
  it('submits the branch choice when removing a card reference with linked descendants', async () => {
    const preview = '/api/projects/p/references/ref/preservation';
    const apply = '/api/projects/p/references/ref/preserve-and-remove';
    const fetch = vi.fn(async (url: string, _options?: RequestInit) => {
      const responses: Record<string, unknown> = {
        '/api/projects': [{id: 'p', name: 'Thalia'}],
        '/api/projects/p': {
          id: 'p',
          name: 'Thalia',
          linked_children: 1,
          cards: [{id: 'card', title: 'Pose', provider: 'openai', prompt: ''}],
          assets: [{id: 'ref', name: 'Study', role: 'style', card_id: 'card', path: 'image.png'}],
          runs: [],
        },
        '/api/settings': {open_character_on_startup: true},
        [preview]: {
          dependents: [{id: 'child', name: 'Child'}],
          versions: {p: 'v1', child: 'v2'},
          branches: [{id: 'child', name: 'Child', visible: true}],
        },
      };
      return {ok: true, json: async () => responses[url] ?? []};
    });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
      },
    );
    render(<App />);

    fireEvent.click(await screen.findByRole('button', {name: 'Remove Study from this card'}));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Child', {selector: 'legend'})).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => url === preview)).toBe(true);
    expect(fetch.mock.calls.some(([url]) => url === '/api/assets/ref/reference')).toBe(false);
    expect(fetch.mock.calls.some(([url]) => url === apply)).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', {name: 'Apply choices and remove'}));

    await waitFor(() => {
      const request = fetch.mock.calls.find(([url]) => url === apply)?.[1];
      expect(request?.method).toBe('POST');
      expect(JSON.parse(String(request?.body))).toEqual({
        expected_versions: {p: 'v1', child: 'v2'},
        confirmed: true,
        choices: {child: 'preserve'},
      });
    });
  });
  it('shows a failed initial request as an actionable error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ok: false, json: async () => ({detail: 'Backend unavailable'})})),
    );
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('Backend unavailable');
  });
  it('edits the studio model from the top bar and supports per-card overrides', async () => {
    let settings = {
      instructions: 'Preserve identity',
      comfyui_url: 'http://localhost:8188',
      openai_model: null as string | null,
    };
    const cards: unknown[] = [];
    const requests: {url: string; method: string; body: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const method = opts.method || 'GET';
        const body = opts.body ? JSON.parse(opts.body) : null;
        requests.push({url, method, body});
        let data: any = {};
        if (url === '/api/presets') data = {Pose: 'A dynamic pose'};
        else if (url === '/api/workflows') data = [];
        else if (url === '/api/providers')
          data = [
            {
              id: 'openai',
              configured: true,
              default_model: 'env-model',
              models: [
                {
                  id: 'gpt-image-2.6-flare',
                  label: 'GPT Image 2.6 Flare',
                  alias: 'Fast',
                  catalogued: true,
                  status: 'current',
                  active: true,
                  capabilities: {
                    text_to_image: true,
                    image_editing: true,
                    output_formats: ['png', 'webp'],
                  },
                  parameters: {
                    n: {
                      type: 'integer',
                      default: 2,
                      description:
                        'Number of images to generate (Character Forge limits this to 4).',
                    },
                    quality: {type: 'enum', default: 'auto', values: ['auto', 'high']},
                    output_format: {type: 'enum', default: 'webp', values: ['png', 'jpeg', 'webp']},
                    output_compression: {
                      type: 'integer',
                      default: 100,
                      minimum: 0,
                      maximum: 100,
                      requires: {parameter: 'output_format', values: ['jpeg', 'webp']},
                    },
                  },
                },
                {
                  id: 'gpt-image-1.5',
                  label: 'GPT Image 1.5',
                  catalogued: true,
                  status: 'deprecated',
                  active: false,
                  capabilities: {},
                  parameters: {},
                },
                {
                  id: 'env-model',
                  label: 'env-model',
                  catalogued: false,
                  capabilities: {},
                  parameters: {},
                },
              ],
              custom_model_parameters: {n: {type: 'integer', default: 2}},
            },
          ];
        else if (url === '/api/settings') {
          if (method === 'PUT') settings = body;
          data = settings;
        } else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (url === '/api/projects/p/cards') {
          data = {...body, id: 'c'};
          cards.push(data);
        } else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards, assets: [], runs: []};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    const shortcut = screen.getByRole('combobox', {
      name: 'Default OpenAI model',
    }) as HTMLSelectElement;
    expect(Array.from(shortcut.options).map((option) => option.value)).not.toContain(
      'gpt-image-1.5',
    );
    expect(Array.from(shortcut.options).map((option) => option.value)).toContain(
      'gpt-image-2.6-flare',
    );
    expect(shortcut.selectedOptions[0].textContent).toContain('env-model');
    fireEvent.change(shortcut, {target: {value: 'gpt-image-2.6-flare'}});
    await waitFor(() => expect(shortcut.value).toBe('gpt-image-2.6-flare'));
    expect(
      requests.find((r) => r.url === '/api/settings' && r.method === 'PUT')?.body.openai_model,
    ).toBe('gpt-image-2.6-flare');
    fireEvent.change(shortcut, {target: {value: ''}});
    await waitFor(() => expect(shortcut.value).toBe(''));
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const model = within(screen.getByRole('dialog', {name: 'Studio settings'})).getByLabelText(
      'Default OpenAI model',
    ) as HTMLSelectElement;
    expect(model.value).toBe('env-model');
    expect(Array.from(model.options).map((option) => option.value)).toEqual([
      'gpt-image-2.6-flare',
      'env-model',
    ]);
    expect(model.options[0].textContent).toBe('Fast');
    expect(
      screen.getByText(
        'Choose an active model as the studio default. Individual cards can override this model.',
      ),
    ).toBeTruthy();
    fireEvent.change(model, {target: {value: 'gpt-image-2.6-flare'}});
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    expect(shortcut.selectedOptions[0].textContent).toContain('env-model');
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    const reopenedModel = within(
      screen.getByRole('dialog', {name: 'Studio settings'}),
    ).getByLabelText('Default OpenAI model') as HTMLSelectElement;
    expect(reopenedModel.value).toBe('env-model');
    fireEvent.change(reopenedModel, {target: {value: 'gpt-image-2.6-flare'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save settings'}));
    await waitFor(() => expect(shortcut.value).toBe('gpt-image-2.6-flare'));
    expect(
      requests.filter((r) => r.url === '/api/settings' && r.method === 'PUT').at(-1)?.body
        .openai_model,
    ).toBe('gpt-image-2.6-flare');
    fireEvent.click(screen.getByRole('button', {name: /Add a generation card/}));
    expect(screen.getByRole('heading', {name: 'Create a new card'})).toBeTruthy();
    const modelReminder = screen.getByText('Model:').closest('.card-model-info')!;
    expect(modelReminder.textContent).toContain('Fast');
    expect(modelReminder.textContent).not.toContain('Status');
    expect(screen.getByRole('button', {name: 'Model capabilities'}).getAttribute('title')).toBe(
      new Intl.ListFormat('en', {style: 'narrow', type: 'unit'}).format([
        'Text-to-image',
        'Image editing',
        `Formats: ${new Intl.ListFormat('en').format(['png', 'webp'])}`,
      ]),
    );
    fireEvent.click(screen.getByText('Other parameters'));
    const imageCount = screen.getByLabelText('n (integer)') as HTMLInputElement;
    expect(imageCount.value).toBe('2');
    expect((screen.getByLabelText('output_format (enum)') as HTMLSelectElement).value).toBe('webp');
    expect((screen.getByLabelText('output_compression (integer)') as HTMLInputElement).value).toBe(
      '100',
    );
    expect(screen.getByRole('button', {name: 'n information'}).getAttribute('title')).toBe(
      'Number of images to generate (Character Forge limits this to 4).',
    );
    expect(screen.queryByRole('button', {name: 'quality information'})).toBeNull();
    expect(screen.getByText('Advanced').closest('details')?.open).toBe(false);
    expect(
      (screen.getByLabelText('Generation backend override') as HTMLSelectElement).closest('details')
        ?.open,
    ).toBe(false);
    fireEvent.click(screen.getByText('Advanced'));
    const backendOverride = screen.getByLabelText(
      'Generation backend override',
    ) as HTMLSelectElement;
    expect(backendOverride.value).toBe('');
    expect(backendOverride.selectedOptions[0].textContent).toBe(
      'Use model default (OpenAI Images)',
    );
    fireEvent.change(backendOverride, {target: {value: 'comfyui'}});
    expect(screen.getByLabelText('Workflow')).toBeTruthy();
    expect(screen.queryByLabelText('n (integer)')).toBeNull();
    fireEvent.change(backendOverride, {target: {value: ''}});
    expect(screen.queryByLabelText('Workflow')).toBeNull();
    expect(screen.getByLabelText('n (integer)')).toBeTruthy();
    const modelOverride = screen.getByLabelText('OpenAI model override') as HTMLSelectElement;
    expect(modelOverride.tagName).toBe('SELECT');
    expect(modelOverride.options[0].textContent).toContain('Use studio default (Fast)');
    fireEvent.change(modelOverride, {target: {value: 'gpt-image-2.6-flare'}});
    expect(screen.getByText('Model:').closest('.card-model-info')?.textContent).toContain(
      'Override',
    );
    expect(screen.getByRole('button', {name: 'Model capabilities'}).getAttribute('title')).toBe(
      new Intl.ListFormat('en', {style: 'narrow', type: 'unit'}).format([
        'Text-to-image',
        'Image editing',
        `Formats: ${new Intl.ListFormat('en').format(['png', 'webp'])}`,
      ]),
    );
    expect((screen.getByLabelText('quality (enum)') as HTMLSelectElement).value).toBe('auto');
    expect((screen.getByLabelText('output_compression (integer)') as HTMLInputElement).value).toBe(
      '100',
    );
    fireEvent.change(screen.getByLabelText('output_format (enum)'), {target: {value: 'png'}});
    expect(screen.queryByLabelText('output_compression (integer)')).toBeNull();
    fireEvent.change(screen.getByLabelText('output_format (enum)'), {target: {value: 'webp'}});
    expect(screen.getByLabelText('output_compression (integer)')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('n (integer)'), {target: {value: '3'}});
    expect(screen.getByLabelText('Additional parameters (JSON)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(requests.find((r) => r.url === '/api/projects/p/cards')?.body.model_override).toBe(
        'gpt-image-2.6-flare',
      ),
    );
    expect(requests.find((r) => r.url === '/api/projects/p/cards')?.body.parameters.n).toBe(3);
    expect(
      requests.find((r) => r.url === '/api/projects/p/cards')?.body.parameters.output_format,
    ).toBe('webp');
  });
  it('offers explained reference image slots and preserves upload behavior and limits', async () => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL() {
          return 'blob:reference';
        }
        static revokeObjectURL() {}
      },
    );
    let assets = [
      {id: 's', role: 'source', name: 'source.png', path: 's.png'},
      {id: 'c', role: 'character', name: 'character.png', path: 'c.png'},
    ];
    const requests: {url: string; method: string; body: any}[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: any;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        const method = opts.method || 'GET';
        requests.push({url, method, body: opts.body});
        let data: any = {};
        if (url === '/api/presets') data = {};
        else if (url === '/api/workflows' || url === '/api/providers') data = [];
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: '',
            openai_model: null,
            reference_limits: {source: 1, character: 3, style: 1, composition: 1},
            total_reference_limit: 5,
          };
        else if (url === '/api/projects') data = [{id: 'p', name: 'Thalia'}];
        else if (
          url.startsWith('/api/assets/') &&
          url.endsWith('/reference') &&
          method === 'DELETE'
        ) {
          const id = url.split('/')[3];
          assets = assets.filter((a) => a.id !== id);
        } else if (url === '/api/projects/p/assets') {
          const role = opts.body.get('role');
          assets = [
            ...assets,
            {id: role + '-new', role, name: role + '-new.png', path: 'new.png'},
            ...(role === 'character'
              ? [{id: 'third', role, name: 'third.png', path: 'third.png'}]
              : []),
          ];
        } else if (url === '/api/projects/p')
          data = {id: 'p', name: 'Thalia', instructions: '', cards: [], assets, runs: []};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Thalia'});
    expect(
      screen.getByRole('button', {name: /Source image: The starting image/}).getAttribute('title'),
    ).toBeTruthy();
    expect(
      screen
        .getByRole('button', {name: /Character references: Additional images/})
        .getAttribute('title'),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', {name: /Style reference: An image/}).getAttribute('title'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Add source image')).toBeNull();
    expect(screen.queryByText('Keep their identity. Explore the possibilities.')).toBeNull();
    expect(screen.getByLabelText('Add style reference')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Add style reference'), {
      target: {files: [new File(['image'], 'style.png', {type: 'image/png'})]},
    });
    await waitFor(() => expect(screen.queryByLabelText('Add style reference')).toBeNull());
    expect(screen.getByLabelText('Replace style image: style-new.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Remove style-new.png'}));
    await screen.findByLabelText('Add style reference');
    fireEvent.click(screen.getByRole('button', {name: 'Remove source.png'}));
    await screen.findByLabelText('Add source image');
    fireEvent.change(screen.getByLabelText('Add source image'), {
      target: {files: [new File(['image'], 'source2.png', {type: 'image/png'})]},
    });
    await waitFor(() => expect(screen.queryByLabelText('Add source image')).toBeNull());
    expect(
      requests
        .filter((r) => r.url === '/api/projects/p/assets')
        .at(-1)
        ?.body.get('role'),
    ).toBe('source');
    fireEvent.change(screen.getByLabelText('Add character references'), {
      target: {files: [new File(['image'], 'new.png', {type: 'image/png'})]},
    });
    await screen.findByAltText('character-new.png');
    expect(
      requests
        .filter((r) => r.url === '/api/projects/p/assets')
        .at(-1)
        ?.body.get('role'),
    ).toBe('character');
    expect(screen.getByAltText('character-new.png')).toBeTruthy();
    expect(screen.queryByLabelText('Add character references')).toBeNull();
    fireEvent.change(screen.getByLabelText('Add composition reference'), {
      target: {files: [new File(['image'], 'layout.png', {type: 'image/png'})]},
    });
    await screen.findByAltText('composition-new.png');
    expect(screen.getByText('5/5')).toBeTruthy();
    expect(screen.queryByLabelText('Add composition reference')).toBeNull();
    expect(screen.queryByLabelText('Add style reference')).toBeNull();
    expect(screen.getByLabelText('Replace composition image: composition-new.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Remove composition-new.png'}));
    await screen.findByLabelText('Add composition reference');
    expect(screen.getByLabelText('Add style reference')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('keeps the previous model selected when saving fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        if (url === '/api/settings' && opts.method === 'PUT')
          return {ok: false, json: async () => ({detail: 'Could not save model'})};
        const data =
          url === '/api/settings'
            ? {instructions: '', comfyui_url: '', openai_model: null}
            : url === '/api/presets'
              ? {}
              : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    const shortcut = (await screen.findByRole('combobox', {
      name: 'Default OpenAI model',
    })) as HTMLSelectElement;
    await waitFor(() => expect(shortcut.disabled).toBe(false));
    fireEvent.change(shortcut, {target: {value: 'gpt-image-2.6-flare'}});
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save model');
    expect(shortcut.value).toBe('');
  });
  it.each([
    ['', 'GPT Image 2.6 Sunburst'],
    ['My favorite', 'My favorite'],
  ])('displays the default model alias %j or catalog label', async (alias, expected) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const data =
          url === '/api/settings'
            ? {instructions: '', comfyui_url: '', openai_model: null}
            : url === '/api/presets'
              ? {}
              : url === '/api/providers'
                ? [
                    {
                      id: 'openai',
                      configured: true,
                      default_model: 'gpt-image-2.6-sunburst',
                      models: [
                        {
                          id: 'gpt-image-2.6-sunburst',
                          label: 'GPT Image 2.6 Sunburst',
                          alias,
                          catalogued: true,
                          active: true,
                          capabilities: {},
                          parameters: {},
                        },
                      ],
                    },
                  ]
                : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    const shortcut = (await screen.findByRole('combobox', {
      name: 'Default OpenAI model',
    })) as HTMLSelectElement;
    await waitFor(() =>
      expect(shortcut.selectedOptions[0].textContent).toBe(`OpenAI: ${expected} (default)`),
    );
  });
  it('manages model order, visibility, aliases, and filters', async () => {
    const catalog = [
      {
        id: 'flare',
        label: 'Flare',
        catalogued: true,
        status: 'current',
        active: true,
        alias: '',
        capabilities: {text_to_image: true, image_editing: true},
        parameters: {background: {values: ['transparent']}},
      },
      {
        id: 'legacy',
        label: 'Legacy',
        catalogued: true,
        status: 'deprecated',
        active: false,
        alias: '',
        capabilities: {text_to_image: true, image_editing: false},
        parameters: {},
      },
    ];
    let ordered = [...catalog];
    let submitted: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, opts: any = {}) => {
        let data: any = [];
        if (url === '/api/presets') data = {};
        else if (url === '/api/settings')
          data = {
            instructions: '',
            comfyui_url: 'http://localhost:8188',
            openai_model: null,
            open_character_on_startup: true,
          };
        else if (url === '/api/providers')
          data = [
            {
              id: 'openai',
              name: 'OpenAI Images',
              configured: true,
              default_model: 'flare',
              models: ordered,
            },
          ];
        else if (url === '/api/model-preferences') {
          submitted = JSON.parse(opts.body).models;
          ordered = submitted.map((item) => ({
            ...catalog.find((model) => model.id === item.model_id)!,
            active: item.active,
            alias: item.alias,
          }));
          data = {saved: true};
        }
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    const shortcut = (await screen.findByRole('combobox', {
      name: 'Default OpenAI model',
    })) as HTMLSelectElement;
    await waitFor(() =>
      expect(Array.from(shortcut.options).some((option) => option.value === 'flare')).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    fireEvent.click(screen.getByRole('button', {name: 'Manage models'}));
    expect(await screen.findByText('deprecated')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search models'), {target: {value: 'legacy'}});
    expect(screen.queryByLabelText('Friendly alias for Flare')).toBeNull();
    fireEvent.change(screen.getByLabelText('Friendly alias for Legacy'), {
      target: {value: 'Old friend'},
    });
    fireEvent.click(screen.getByRole('checkbox', {name: 'Active in model picker'}));
    fireEvent.change(screen.getByLabelText('Search models'), {target: {value: ''}});
    fireEvent.click(screen.getByRole('button', {name: 'Move Legacy up'}));
    fireEvent.change(screen.getByLabelText('Filter by capability'), {
      target: {value: 'image_editing'},
    });
    expect(screen.queryByLabelText('Friendly alias for Legacy')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter by capability'), {target: {value: 'all'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save models'}));
    await waitFor(() =>
      expect(submitted[0]).toEqual({
        provider: 'openai',
        model_id: 'legacy',
        active: true,
        alias: 'Old friend',
      }),
    );
    await waitFor(() =>
      expect(Array.from(shortcut.options).map((option) => option.value)).toEqual([
        '',
        'legacy',
        'flare',
      ]),
    );
    expect(shortcut.options[1].textContent).toContain('Old friend');
    const defaultSelect = within(
      screen.getByRole('dialog', {name: 'Studio settings'}),
    ).getByLabelText('Default OpenAI model') as HTMLSelectElement;
    expect(Array.from(defaultSelect.options).map((option) => option.value)).toEqual([
      'legacy',
      'flare',
    ]);
    expect(defaultSelect.options[0].textContent).toBe('Old friend');
    fireEvent.change(defaultSelect, {target: {value: 'legacy'}});
    fireEvent.click(screen.getByRole('button', {name: 'Manage models'}));
    expect((screen.getByLabelText('Friendly alias for Legacy') as HTMLInputElement).value).toBe(
      'Old friend',
    );
    fireEvent.click(screen.getAllByRole('checkbox', {name: 'Active in model picker'})[0]);
    fireEvent.click(screen.getByRole('button', {name: 'Save models'}));
    await waitFor(() =>
      expect(
        (
          within(screen.getByRole('dialog', {name: 'Studio settings'})).getByLabelText(
            'Default OpenAI model',
          ) as HTMLSelectElement
        ).value,
      ).toBe('flare'),
    );
    expect(
      Array.from(
        (
          within(screen.getByRole('dialog', {name: 'Studio settings'})).getByLabelText(
            'Default OpenAI model',
          ) as HTMLSelectElement
        ).options,
      ).map((option) => option.value),
    ).toEqual(['flare']);
  });
  it('keeps unsaved model changes visible when saving fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/model-preferences')
          return {
            ok: false,
            json: async () => ({detail: 'At least one OpenAI model must be active.'}),
          };
        const data =
          url === '/api/settings'
            ? {instructions: '', comfyui_url: 'http://localhost:8188', openai_model: null}
            : url === '/api/presets'
              ? {}
              : url === '/api/providers'
                ? [
                    {
                      id: 'openai',
                      configured: true,
                      default_model: 'flare',
                      models: [
                        {
                          id: 'flare',
                          label: 'Flare',
                          catalogued: true,
                          status: 'current',
                          active: true,
                          capabilities: {},
                          parameters: {},
                        },
                      ],
                    },
                  ]
                : [];
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    const shortcut = (await screen.findByRole('combobox', {
      name: 'Default OpenAI model',
    })) as HTMLSelectElement;
    await waitFor(() => expect(shortcut.disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    fireEvent.click(screen.getByRole('button', {name: 'Manage models'}));
    fireEvent.change(screen.getByLabelText('Friendly alias for Flare'), {
      target: {value: 'My model'},
    });
    fireEvent.click(screen.getByRole('checkbox', {name: 'Active in model picker'}));
    fireEvent.click(screen.getByRole('button', {name: 'Save models'}));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'At least one OpenAI model must be active',
    );
    expect((screen.getByLabelText('Friendly alias for Flare') as HTMLInputElement).value).toBe(
      'My model',
    );
    expect(
      (screen.getByRole('checkbox', {name: 'Active in model picker'}) as HTMLInputElement).checked,
    ).toBe(false);
  });
});
