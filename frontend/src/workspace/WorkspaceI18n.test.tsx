// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {App} from '../main';
import i18n from '../i18n/i18n';

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
  i18n.removeResourceBundle('fr', 'translation');
  window.localStorage.clear();
});

function workspace(modelAlias?: string, customPresets: unknown[] = []) {
  const card = {
    id: 'c',
    title: 'User {{title}}',
    prompt: 'User {{prompt}}',
    provider: 'openai',
    parameters: {quality: 'medium'},
    workflow_id: null,
    parent_id: null,
  };
  const snapshot = {prompt: 'Saved {{prompt}}', parameters: {quality: 'medium'}};
  const project = {
    id: 'p',
    name: 'User {{character}}',
    instructions: 'User instructions',
    cards: [card],
    assets: [] as {id: string; role: string; name: string; path: string}[],
    runs: [
      {
        id: 'r',
        card_id: 'c',
        title: card.title,
        status: 'completed',
        message: 'Complete',
        outputs: [],
        selected: null,
        snapshot,
      },
    ],
  };
  const requests: {url: string; body: Record<string, unknown>}[] = [];
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
      onmessage: unknown;
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit = {}) => {
      if (options.body && typeof options.body === 'string')
        requests.push({url, body: JSON.parse(options.body)});
      let data: unknown = {};
      if (url === '/api/presets')
        data = {Pose: 'Original preset {{prompt}}', Equipment: 'Original equipment prompt'};
      else if (
        url === '/api/primitive-presets' ||
        url === '/api/primitive-presets?include_archived=true'
      )
        data = customPresets;
      else if (url === '/api/workflows') data = [];
      else if (url === '/api/settings')
        data = {
          instructions: '',
          comfyui_url: '',
          openai_model: null,
          open_character_on_startup: true,
        };
      else if (url === '/api/providers')
        data = [
          {
            id: 'openai',
            name: 'OpenAI Images',
            configured: true,
            default_model: 'model',
            models: [
              {
                id: 'model',
                label: 'Model {{label}}',
                alias: modelAlias,
                catalogued: true,
                active: true,
                capabilities: {
                  text_to_image: true,
                  max_reference_images: 1,
                  output_formats: ['png', 'webp'],
                },
                parameters: {
                  quality: {
                    type: 'enum',
                    default: 'medium',
                    description: 'Rendering detail.',
                    values: ['auto', 'medium', 'external {{value}}'],
                  },
                  custom: {
                    type: 'enum',
                    description: 'External {{description}}',
                    values: ['provider {{option}}'],
                  },
                },
              },
            ],
          },
        ];
      else if (url === '/api/projects') data = [{id: project.id, name: project.name}];
      else if (url === '/api/projects/p') data = project;
      else if (url === '/api/projects/p/runs') data = [project.runs[0]];
      else if (url === '/api/image-tags') data = [];
      else if (url === '/api/image-tags/assets?include_trashed=false')
        data = project.assets.map((asset) => ({...asset, project_id: project.id}));
      return {ok: true, json: async () => data};
    }),
  );
  return {requests, project};
}

async function french() {
  await act(async () => {
    await i18n.changeLanguage('fr');
  });
}

describe('workspace interface localization', () => {
  it('waits for the preset catalog before creating a card', async () => {
    workspace();
    const fetchMock = vi.mocked(globalThis.fetch),
      original = fetchMock.getMockImplementation()!;
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementation((input, init) =>
      String(input) === '/api/primitive-presets?include_archived=true'
        ? pending
        : original(input, init),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    const add = screen.getByRole('button', {name: /Add a generation card/i});
    expect(add).toBeDisabled();
    await act(async () => {
      release({
        ok: true,
        json: async () => [
          {
            id: 'builtin:Pose',
            builtin: true,
            archived: false,
            revision: 2,
            preset: {title: 'Updated Pose', prompt: 'Updated prompt'},
            revisions: [{revision: 2, preset: {title: 'Updated Pose', prompt: 'Updated prompt'}}],
          },
        ],
      } as Response);
    });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(
      within(screen.getByRole('dialog', {name: 'Create a new card'})).getByLabelText(
        'Message prompt',
      ),
    ).toHaveValue('Updated prompt');
  });
  it('does not replace a newer catalog response with an older one', async () => {
    workspace();
    const fetchMock = vi.mocked(globalThis.fetch),
      original = fetchMock.getMockImplementation()!;
    let release!: (response: Response) => void,
      calls = 0;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const catalog = (revision: number) =>
      ({
        ok: true,
        json: async () => [
          {
            id: 'builtin:Pose',
            builtin: true,
            archived: false,
            revision,
            preset: {title: 'Pose', prompt: 'Version ' + revision},
            revisions: [{revision, preset: {title: 'Pose', prompt: 'Version ' + revision}}],
          },
        ],
      }) as Response;
    fetchMock.mockImplementation((input, init) =>
      String(input) === '/api/primitive-presets?include_archived=true'
        ? ++calls === 1
          ? pending
          : Promise.resolve(catalog(2))
        : original(input, init),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.focus(window);
    await waitFor(() =>
      expect(screen.getByRole('button', {name: /Add a generation card/i})).toBeEnabled(),
    );
    await act(async () => {
      release(catalog(1));
    });
    fireEvent.click(screen.getByRole('button', {name: /Add a generation card/i}));
    expect(
      within(screen.getByRole('dialog', {name: 'Create a new card'})).getByLabelText(
        'Message prompt',
      ),
    ).toHaveValue('Version 2');
  });
  it('does not create cards from an unavailable preset catalog', async () => {
    workspace();
    const fetchMock = vi.mocked(globalThis.fetch),
      original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) =>
      String(input) === '/api/primitive-presets?include_archived=true'
        ? Promise.reject(new TypeError('offline'))
        : original(input, init),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('button', {name: /Add a generation card/i})).toBeDisabled();
  });
  it('starts a new card from the current built-in revision after a rename', async () => {
    const {requests} = workspace(undefined, [
      {
        id: 'builtin:Pose',
        builtin: true,
        archived: false,
        revision: 2,
        preset: {title: 'Updated Pose', prompt: 'Updated prompt'},
        revisions: [{revision: 2, preset: {title: 'Updated Pose', prompt: 'Updated prompt'}}],
      },
    ]);
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: /Add a generation card/i}));
    const dialog = screen.getByRole('dialog', {name: 'Create a new card'});
    await within(dialog).findByRole('option', {name: 'Updated Pose'});
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue('Updated prompt');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(
        requests.find((request) => request.url === '/api/projects/p/cards')?.body,
      ).toMatchObject({
        title: 'Updated Pose',
        prompt: 'Updated prompt',
        preset_source: {preset_id: 'builtin:Pose', revision: 2},
      }),
    );
  });
  it('duplicates a configured card and confirms before replacing its draft from another preset', async () => {
    const {requests} = workspace();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: 'Options for User {{title}}'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Duplicate card'}));
    const dialog = screen.getByRole('dialog', {name: 'Create a new card'});
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue('User {{prompt}}');
    fireEvent.change(within(dialog).getByLabelText('Start from a preset'), {
      target: {value: 'Equipment'},
    });
    expect(confirm).toHaveBeenCalled();
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue('User {{prompt}}');
    confirm.mockReturnValue(true);
    fireEvent.change(within(dialog).getByLabelText('Start from a preset'), {
      target: {value: 'Equipment'},
    });
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue(
      'Original equipment prompt',
    );
    fireEvent.click(within(dialog).getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(requests.find((request) => request.url === '/api/projects/p/cards')).toBeDefined(),
    );
    expect(requests.find((request) => request.url === '/api/projects/p/cards')?.body).toMatchObject(
      {title: 'Equipment', preset_source: {preset_id: 'builtin:Equipment', revision: 1}},
    );
  });
  it('opens preset management from settings and protects a draft when closing', async () => {
    workspace();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    fireEvent.click(
      await within(screen.getByRole('dialog', {name: 'Studio settings'})).findByRole('button', {
        name: 'Manage card presets',
      }),
    );
    const manager = screen.getByRole('dialog', {name: 'Manage card presets'});
    fireEvent.click(await within(manager).findByRole('button', {name: 'Create preset'}));
    fireEvent.change(within(manager).getByLabelText('Preset title'), {target: {value: 'My draft'}});
    fireEvent.click(within(manager).getByRole('button', {name: 'Close dialog'}));
    expect(confirm).toHaveBeenCalled();
    expect(within(manager).getByLabelText('Preset title')).toHaveValue('My draft');
    confirm.mockReturnValue(true);
    fireEvent.click(within(manager).getByRole('button', {name: 'Close dialog'}));
    expect(screen.queryByRole('dialog', {name: 'Manage card presets'})).not.toBeInTheDocument();
  });
  it('creates a card from a custom preset with model defaults and individual overrides', async () => {
    const {requests} = workspace(undefined, [
      {
        id: 'custom-1',
        builtin: false,
        archived: false,
        revision: 2,
        preset: {
          title: 'My preset',
          prompt: 'My prompt',
          provider: 'openai',
          model_override: 'model',
          parameters: {custom: 'provider {{option}}'},
          tags: ['portrait'],
          export_options: {format: 'png'},
        },
      },
    ]);
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: /Add a generation card/i}));
    const dialog = screen.getByRole('dialog', {name: 'Create a new card'});
    await within(dialog).findByRole('option', {name: 'My preset'});
    fireEvent.change(within(dialog).getByLabelText('Start from a preset'), {
      target: {value: 'custom:custom-1'},
    });
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue('My prompt');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(requests.find((request) => request.url === '/api/projects/p/cards')).toBeDefined(),
    );
    expect(requests.find((request) => request.url === '/api/projects/p/cards')?.body).toMatchObject(
      {
        title: 'My preset',
        prompt: 'My prompt',
        model_override: 'model',
        parameters: {quality: 'medium', custom: 'provider {{option}}'},
        tags: ['portrait'],
        export_options: {format: 'png', quality: 90},
        preset_source: {preset_id: 'custom-1', revision: 2},
      },
    );
  });
  it('protects edited drafts when selecting a different starting preset', async () => {
    workspace();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: /Add a generation card/i}));
    const dialog = screen.getByRole('dialog', {name: 'Create a new card'});
    fireEvent.change(within(dialog).getByLabelText('Message prompt'), {
      target: {value: 'My draft'},
    });
    fireEvent.change(within(dialog).getByLabelText('Start from a preset'), {
      target: {value: 'Equipment'},
    });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Original equipment prompt'));
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue('My draft');
    expect(within(dialog).getByLabelText('Start from a preset')).toHaveValue('Pose');
    confirm.mockReturnValue(true);
    fireEvent.change(within(dialog).getByLabelText('Start from a preset'), {
      target: {value: 'Equipment'},
    });
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue(
      'Original equipment prompt',
    );
  });
  it('translates known metadata and preset labels without translating saved values or external text', async () => {
    const {requests} = workspace();
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        workspace: {
          cardSettings: 'Réglages de carte',
          presets: {pose: 'Pose traduite'},
          parameterDescriptions: {renderingDetail: 'Détails du rendu.'},
          parameterEnums: {medium: 'moyenne'},
          modelLabel: '<model/> : modèle',
          referenceImageCount_one: '{{number}} image de référence',
          textToImage: 'Texte vers image',
        },
      },
      true,
      true,
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit User {{title}}'}));
    fireEvent.click(screen.getByText('Other parameters'));
    await french();
    const dialog = screen.getByRole('dialog', {name: 'Réglages de carte'});
    expect(within(dialog).getByRole('button', {name: 'Image quality information'})).toHaveAttribute(
      'title',
      'Détails du rendu.',
    );
    expect(within(dialog).getByRole('button', {name: 'custom (enum) information'})).toHaveAttribute(
      'title',
      'External {{description}}',
    );
    expect(
      within(dialog).getByRole('button', {name: 'Model capabilities'}).getAttribute('title'),
    ).toContain('1 image de référence');
    expect(within(dialog).getByRole('option', {name: 'moyenne'})).toHaveValue('medium');
    expect(within(dialog).getByRole('option', {name: 'external {{value}}'})).toHaveValue(
      'external {{value}}',
    );
    expect(within(dialog).queryByLabelText('Start from a preset')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Card title')).toHaveValue('User {{title}}');
    expect(within(dialog).getByLabelText('Message prompt')).toHaveValue('User {{prompt}}');
    expect(dialog.querySelector('.card-model-info strong')).toHaveTextContent('Model {{label}}');
    expect(dialog.querySelector('.card-model-info')).toHaveTextContent('Model {{label}} : modèle');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(requests.find((request) => request.url === '/api/projects/p/cards/c')).toBeDefined(),
    );
    expect(
      requests.find((request) => request.url === '/api/projects/p/cards/c')?.body,
    ).toMatchObject({
      title: 'User {{title}}',
      prompt: 'User {{prompt}}',
      parameters: {quality: 'medium'},
    });
  });

  it.each(['<strong style="color:red">Fast</strong>', '<img src=x onerror=alert(1)>'])(
    'keeps model aliases containing markup verbatim: %s',
    async (alias) => {
      workspace(alias);
      i18n.addResourceBundle(
        'fr',
        'translation',
        {workspace: {modelLabel: '<model/> : modèle'}},
        true,
        true,
      );
      render(<App />);
      await screen.findByRole('heading', {name: 'User {{character}}'});
      fireEvent.click(screen.getByRole('button', {name: 'Edit User {{title}}'}));
      const info = screen.getByRole('dialog').querySelector('.card-model-info')!;
      expect(info.querySelector('strong')?.textContent).toBe(alias);
      expect(info.querySelector('strong')).not.toHaveAttribute('style');
      expect(info.querySelector('img')).toBeNull();
      await french();
      expect(info.querySelector('strong')?.textContent).toBe(alias);
      expect(info.textContent).toBe(`${alias} : modèle`);
    },
  );

  it('updates queued notices and status labels live while preserving backend messages and snapshots', async () => {
    const {project} = workspace();
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        workspace: {
          generationQueued: 'Génération en attente.',
          statuses: {completed: 'terminée'},
          messages: {complete: 'Ne pas traduire le backend'},
          generationCardsCount: '{{number}} cartes de génération',
          assetGalleryCount: '{{number}} images',
          runHistoryCount: '{{number}} exécutions',
        },
      },
      true,
      true,
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    expect(screen.getByRole('img', {name: 'completed'})).toHaveAttribute('title', 'completed');
    fireEvent.click(screen.getByRole('checkbox', {name: 'Select User {{title}}'}));
    fireEvent.click(screen.getByRole('button', {name: 'Run selected (1)'}));
    await waitFor(() =>
      expect(
        screen.getByText('Generation queued. Start the Python worker if it is not running.'),
      ).toBeInTheDocument(),
    );
    await french();
    expect(screen.getByText('Génération en attente.')).toBeInTheDocument();
    expect(screen.getByRole('img', {name: 'terminée'})).toHaveAttribute('title', 'terminée');
    expect(screen.queryByText('Complete')).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: '1 cartes de génération'})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: '0 images'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', {name: '1 exécutions'}));
    expect(screen.getByText('Complete')).toBeInTheDocument();
    const saved = screen.getByText('Saved request snapshot').parentElement!.querySelector('pre');
    expect(saved?.textContent).toBe(JSON.stringify(project.runs[0].snapshot, null, 2));
  });

  it.each([
    ['completed', 'Complete', undefined, false],
    ['completed', 'Complete', 100, false],
    ['queued', 'Queued', undefined, false],
    ['cancelled', 'Cancelled', undefined, false],
    ['completed', 'Choose a result to continue', undefined, true],
    ['failed', 'Provider failed', undefined, true],
    ['running', 'Rendering', 40, true],
  ])('shows useful card run details for %s / %s', async (status, message, percent, visible) => {
    const {project} = workspace();
    Object.assign(project.runs[0], {status, message, percent});
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    const card = screen.getByRole('heading', {name: 'User {{title}}'}).closest('article')!;
    const detail = card.querySelector('.run-message');
    if (visible) {
      expect(detail).toHaveTextContent(message);
      if (percent !== undefined) expect(detail).toHaveTextContent('40%');
    } else expect(detail).toBeNull();
  });

  it('retranslates invalid parameter and workflow JSON errors without leaking parser diagnostics', async () => {
    workspace();
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        errors: {
          invalidParameters: 'Paramètres JSON invalides.',
          invalidWorkflow: 'Workflow JSON invalide.',
        },
      },
      true,
      true,
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit User {{title}}'}));
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '{broken'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    await screen.findByRole('alert');
    await french();
    expect(screen.getByRole('alert')).toHaveTextContent('Paramètres JSON invalides.');
    fireEvent.click(screen.getByRole('button', {name: 'Dismiss error'}));
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    fireEvent.click(screen.getByRole('button', {name: 'Settings'}));
    fireEvent.click(screen.getByRole('button', {name: 'Import and map workflow'}));
    const file = new File(['{broken'], 'workflow.json', {type: 'application/json'});
    Object.defineProperty(file, 'text', {value: async () => '{broken'});
    fireEvent.change(screen.getByLabelText('Choose workflow JSON'), {target: {files: [file]}});
    expect(await screen.findByRole('alert')).toHaveTextContent('Workflow JSON invalide.');
    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(screen.getByRole('alert')).not.toHaveTextContent('Workflow JSON invalide.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Unexpected');
  });

  it('translates token tools and accessible previews without changing export settings', async () => {
    const {project, requests} = workspace();
    project.assets.push({id: 'source', role: 'source', name: 'User {{asset}}', path: 'source.png'});
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        workspace: {
          tokenTools: 'Outils de jeton',
          token: {
            preview: 'Aperçu {{name}}',
            size: 'Dimensions',
            format: 'Format traduit',
            save: 'Enregistrer le jeton',
          },
          parameterEnums: {tokenPng: 'PNG traduit', tokenWebp: 'WebP traduit'},
        },
      },
      true,
      true,
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'User {{character}}'});
    fireEvent.click(screen.getByRole('button', {name: 'Asset gallery 1'}));
    fireEvent.click(await screen.findByRole('button', {name: 'Token tools'}));
    await french();
    const dialog = screen.getByRole('dialog', {name: 'Outils de jeton'});
    expect(within(dialog).getByLabelText('Aperçu User {{asset}}')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Upload transparent frame')).toHaveAttribute(
      'type',
      'file',
    );
    expect(within(dialog).getByRole('radio', {name: 'WebP traduit'})).toHaveAttribute(
      'value',
      'webp',
    );
    fireEvent.change(within(dialog).getByLabelText('Dimensions'), {target: {value: '2048'}});
    fireEvent.click(within(dialog).getByRole('radio', {name: 'WebP traduit'}));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Enregistrer le jeton'}));
    await waitFor(() =>
      expect(requests.find((request) => request.url === '/api/assets/source/finish')).toBeDefined(),
    );
    expect(
      requests.find((request) => request.url === '/api/assets/source/finish')?.body,
    ).toMatchObject({size: 2048, format: 'webp'});
  });
});
