// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {PrimitivePresets, type PrimitivePreset} from './PrimitivePresets';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fixture() {
  const builtin: PrimitivePreset = {
    id: 'builtin:Pose',
    builtin: true,
    archived: false,
    revision: 1,
    preset: {title: 'Pose', prompt: 'Pose prompt'},
    revisions: [{revision: 1, preset: {title: 'Pose', prompt: 'Pose prompt'}}],
  };
  const custom: PrimitivePreset = {
    id: 'one',
    builtin: false,
    archived: false,
    revision: 2,
    preset: {
      title: 'Character',
      prompt: 'New prompt',
      provider: 'comfyui',
      workflow_id: 'missing-workflow',
      parameters: {steps: 20},
    },
    revisions: [
      {revision: 1, preset: {title: 'Character', prompt: 'Old prompt'}},
      {
        revision: 2,
        preset: {
          title: 'Character',
          prompt: 'New prompt',
          provider: 'comfyui',
          workflow_id: 'missing-workflow',
          parameters: {steps: 20},
        },
      },
    ],
  };
  let items = [builtin, custom];
  const api = vi.fn(async (path: string, method = 'GET', body?: unknown) => {
    if (method === 'GET') return structuredClone(items);
    if (path === '/primitive-presets' && method === 'POST') {
      const preset = body as PrimitivePreset['preset'];
      items = [
        ...items,
        {
          id: 'two',
          builtin: false,
          archived: false,
          revision: 1,
          preset,
          revisions: [{revision: 1, preset}],
        },
      ];
      return {};
    }
    if (path === '/primitive-presets/one' && method === 'PUT') {
      const {base_revision, ...preset} = body as PrimitivePreset['preset'] & {
        base_revision: number;
      };
      if (base_revision !== 2) throw new Error('conflict');
      items = items.map((item) =>
        item.id === 'one'
          ? {...item, preset, revision: 3, revisions: [...item.revisions, {revision: 3, preset}]}
          : item,
      );
      return {};
    }
    if (path.endsWith('/archive') || path.endsWith('/restore')) {
      items = items.map((item) =>
        item.id === 'one' ? {...item, archived: path.endsWith('/archive')} : item,
      );
      return {};
    }
    throw new Error('Unexpected request');
  });
  return {api, onChanged: vi.fn(async () => {}), onDirtyChange: vi.fn(), onBack: vi.fn()};
}

describe('primitive preset management', () => {
  it('inspects built-ins, duplicates an older revision and creates an editable custom preset', async () => {
    const props = fixture();
    render(<PrimitivePresets {...props} />);
    const builtIn = (await screen.findByText('Pose prompt')).closest('article')!;
    expect(within(builtIn).getByText('Built-in · read-only')).toBeInTheDocument();
    expect(within(builtIn).queryByRole('button', {name: 'Archive'})).not.toBeInTheDocument();
    const custom = screen.getByText('New prompt').closest('article')!;
    expect(within(custom).getByRole('option', {name: '2'})).toBeInTheDocument();
    expect(within(custom).queryByRole('option', {name: 'Revision 2'})).not.toBeInTheDocument();
    fireEvent.change(within(custom).getByLabelText('Inspect revision'), {target: {value: '1'}});
    expect(within(custom).getByText('Old prompt')).toBeInTheDocument();
    fireEvent.click(within(custom).getByRole('button', {name: 'Duplicate'}));
    expect(screen.getByLabelText('Preset prompt')).toHaveValue('Old prompt');
    fireEvent.change(screen.getByLabelText('Preset title'), {target: {value: 'Copy'}});
    fireEvent.click(screen.getByText('Other card settings'));
    fireEvent.change(screen.getByLabelText('Preset tags (one per line)'), {
      target: {value: 'portrait\narmor'},
    });
    fireEvent.change(screen.getByLabelText('Export options (JSON object, optional)'), {
      target: {value: '{"format":"png"}'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Create preset'}));
    await waitFor(() =>
      expect(props.api).toHaveBeenCalledWith('/primitive-presets', 'POST', {
        title: 'Copy',
        prompt: 'Old prompt',
        tags: ['portrait', 'armor'],
        export_options: {format: 'png'},
      }),
    );
    expect(await screen.findByRole('heading', {name: 'Copy'})).toBeInTheDocument();
  });

  it('validates parameters and preserves draft on conflict, retaining unavailable dependencies', async () => {
    const props = fixture();
    render(<PrimitivePresets {...props} />);
    const custom = (await screen.findByText('New prompt')).closest('article')!;
    fireEvent.click(within(custom).getByRole('button', {name: 'Edit latest'}));
    fireEvent.change(screen.getByLabelText('Parameters (JSON object, optional)'), {
      target: {value: '[]'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    expect(screen.getByRole('alert')).toHaveTextContent('Parameters must be a JSON object');
    fireEvent.change(screen.getByLabelText('Parameters (JSON object, optional)'), {
      target: {value: '{"steps":30}'},
    });
    props.api.mockRejectedValueOnce(
      new Error('Preset changed. Reload before saving; your draft has been kept.'),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Preset changed');
    expect(screen.getByLabelText('Imported workflow (optional)')).toHaveValue('missing-workflow');
    expect(
      screen.getByRole('option', {name: 'Unavailable workflow: missing-workflow'}),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Parameters (JSON object, optional)')).toHaveValue('{"steps":30}');
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    await waitFor(() =>
      expect(props.api).toHaveBeenCalledWith(
        '/primitive-presets/one',
        'PUT',
        expect.objectContaining({
          base_revision: 2,
          workflow_id: 'missing-workflow',
          parameters: {steps: 30},
        }),
      ),
    );
    expect(await screen.findByText('3')).toBeInTheDocument();
  });

  it('confirms archive, filters archived presets and restores them', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const props = fixture();
    render(<PrimitivePresets {...props} />);
    const custom = (await screen.findByText('New prompt')).closest('article')!;
    fireEvent.click(within(custom).getByRole('button', {name: 'Archive'}));
    await waitFor(() => expect(screen.queryByText('New prompt')).not.toBeInTheDocument());
    expect(confirm).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Show archived presets'));
    const archived = screen.getByText('New prompt').closest('article')!;
    expect(within(archived).getByText('Archived')).toBeInTheDocument();
    fireEvent.click(within(archived).getByRole('button', {name: 'Restore'}));
    await waitFor(() => expect(within(archived).queryByText('Archived')).not.toBeInTheDocument());
  });

  it('asks before discarding an edited preset draft', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const props = fixture();
    render(<PrimitivePresets {...props} />);
    const custom = (await screen.findByText('New prompt')).closest('article')!;
    fireEvent.click(within(custom).getByRole('button', {name: 'Edit latest'}));
    fireEvent.change(screen.getByLabelText('Preset prompt'), {target: {value: 'Unfinished work'}});
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByLabelText('Preset prompt')).toHaveValue('Unfinished work');
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(screen.queryByLabelText('Preset prompt')).not.toBeInTheDocument();
  });

  it('guards developer changes to the repository-owned catalog and sends explicit confirmation', async () => {
    const props = fixture();
    const builtin: PrimitivePreset = {
      id: 'builtin:Pose',
      builtin: true,
      archived: false,
      catalog_hash: 'hash',
      catalog_writable: true,
      revision: 1,
      preset: {title: 'Pose', prompt: 'Pose prompt'},
      revisions: [{revision: 1, preset: {title: 'Pose', prompt: 'Pose prompt'}}],
    };
    const api = vi.fn(async (_path: string, method = 'GET') => (method === 'GET' ? [builtin] : {}));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<PrimitivePresets {...props} api={api} developerMode />);
    const item = (await screen.findByText('Pose prompt')).closest('article')!;
    fireEvent.click(within(item).getByRole('button', {name: 'Edit latest'}));
    fireEvent.change(screen.getByLabelText('Preset prompt'), {target: {value: 'New prompt'}});
    fireEvent.click(screen.getByText('Compatibility reset proposals'));
    fireEvent.click(screen.getByRole('button', {name: 'Add compatibility reset'}));
    fireEvent.change(screen.getByLabelText('Setting to reset'), {target: {value: 'parameter'}});
    fireEvent.change(screen.getByLabelText('Parameter name'), {target: {value: 'quality'}});
    fireEvent.change(screen.getByLabelText('Why is this reset needed?'), {
      target: {value: 'Incompatible'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    expect(confirm).toHaveBeenCalled();
    expect(api).not.toHaveBeenCalledWith(expect.anything(), 'PUT', expect.anything());
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', {name: 'Save new revision'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/primitive-presets/builtin%3APose',
        'PUT',
        expect.objectContaining({
          catalog_hash: 'hash',
          confirmed: true,
          base_revision: 1,
          reset_proposals: [
            {setting: 'parameter:quality', reason: 'Incompatible', action: 'inherit'},
          ],
        }),
      ),
    );
  });

  it('promotes only after confirmation and blocks controls when the checkout is unavailable', async () => {
    const props = fixture();
    const builtin: PrimitivePreset = {
      id: 'builtin:Pose',
      builtin: true,
      archived: false,
      catalog_hash: 'hash',
      catalog_writable: true,
      revision: 1,
      preset: {title: 'Pose', prompt: 'Pose prompt'},
      revisions: [{revision: 1, preset: {title: 'Pose', prompt: 'Pose prompt'}}],
    };
    const custom: PrimitivePreset = {
      id: 'c',
      builtin: false,
      archived: false,
      revision: 2,
      preset: {title: 'Custom', prompt: 'Custom prompt'},
      revisions: [{revision: 2, preset: {title: 'Custom', prompt: 'Custom prompt'}}],
    };
    const api = vi.fn(async (_path: string, method = 'GET') =>
      method === 'GET' ? [builtin, custom] : {},
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const {rerender} = render(<PrimitivePresets {...props} api={api} developerMode />);
    const item = (await screen.findByText('Custom prompt')).closest('article')!;
    fireEvent.click(within(item).getByRole('button', {name: 'Promote latest to built-in'}));
    expect(api).not.toHaveBeenCalledWith(expect.anything(), 'POST', expect.anything());
    confirm.mockReturnValue(true);
    fireEvent.click(within(item).getByRole('button', {name: 'Promote latest to built-in'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/primitive-presets/c/promote', 'POST', {
        catalog_hash: 'hash',
        confirmed: true,
        source_revision: 2,
      }),
    );
    builtin.catalog_writable = false;
    rerender(<PrimitivePresets {...props} api={api} developerMode />);
    expect(
      screen.getByText(/source checkout or catalog is missing or read-only/),
    ).toBeInTheDocument();
    expect(
      within(screen.getByText('Pose prompt').closest('article')!).getByRole('button', {
        name: 'Edit latest',
      }),
    ).toBeDisabled();
  });

  it('requires confirmation before permanently cleaning an archived custom preset', async () => {
    const props = fixture();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const archived: PrimitivePreset = {
      id: 'c',
      builtin: false,
      archived: true,
      edit_version: 'version',
      revision: 1,
      preset: {title: 'Archived', prompt: 'Prompt'},
      revisions: [{revision: 1, preset: {title: 'Archived', prompt: 'Prompt'}}],
    };
    const api = vi.fn(async (_path: string, method = 'GET') =>
      method === 'GET' ? [archived] : {},
    );
    render(<PrimitivePresets {...props} api={api} />);
    await screen.findByLabelText('Show archived presets');
    await waitFor(() => expect(api).toHaveBeenCalled());
    fireEvent.click(screen.getByLabelText('Show archived presets'));
    fireEvent.click(await screen.findByRole('button', {name: 'Permanently clean up'}));
    expect(api).not.toHaveBeenCalledWith(expect.anything(), 'POST', expect.anything());
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', {name: 'Permanently clean up'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/primitive-presets/c/cleanup', 'POST', {
        base_version: 'version',
        confirmed: true,
      }),
    );
  });

  it('chooses ComfyUI for imported workflows and rejects an explicit OpenAI mismatch', async () => {
    const props = fixture();
    render(<PrimitivePresets {...props} workflows={[{id: 'wf', name: 'Workflow A'}]} />);
    await screen.findByText('Pose prompt');
    fireEvent.click(screen.getByRole('button', {name: 'Create preset'}));
    fireEvent.change(screen.getByLabelText('Preset title'), {target: {value: 'Workflow'}});
    fireEvent.change(screen.getByLabelText('Preset prompt'), {target: {value: 'Prompt'}});
    fireEvent.change(screen.getByLabelText('Imported workflow (optional)'), {
      target: {value: 'wf'},
    });
    expect(screen.getByLabelText('Provider override')).toHaveValue('comfyui');
    fireEvent.change(screen.getByLabelText('Provider override'), {target: {value: 'openai'}});
    fireEvent.click(screen.getByRole('button', {name: 'Create preset'}));
    expect(screen.getByRole('alert')).toHaveTextContent('requires the ComfyUI provider');
    expect(screen.getByLabelText('Imported workflow (optional)')).toHaveValue('wf');
  });
});
