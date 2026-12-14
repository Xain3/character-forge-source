// @vitest-environment jsdom
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {SavedCardEditor, SavedIndicators} from './SavedCardEditor';
import {cardContent, type SavedCopy, type SavedDetail} from './savedCards';
import i18n from '../../i18n/i18n';

const original: SavedCopy = {
  id: 'copy',
  title: 'Portrait',
  prompt: 'Original portrait',
  provider: 'openai',
  parameters: {n: 1},
  workflow_id: null,
  parent_id: 'parent',
  tags: [],
  model_override: null,
  export_options: null,
  saved_source: {saved_card_id: 'saved', revision: 1},
  edit_version: 'original-version',
};
const latest = {...original, parent_id: null, prompt: 'Latest portrait'};
const source: SavedDetail = {
  id: 'saved',
  card: latest,
  revision: 2,
  archived: false,
  revisions: [
    {revision: 1, card: {...original, parent_id: null}},
    {revision: 2, card: latest},
  ],
};
const setup = (overrides: Partial<React.ComponentProps<typeof SavedCardEditor>> = {}) => {
  const props = {
    card: original,
    api: vi.fn(async () => source),
    onApply: vi.fn(async () => {}),
    onSaved: vi.fn(async () => {}),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<SavedCardEditor {...props} />);
  return props;
};
beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('saved card editing', () => {
  it('edits model parameters, tags and export options with controls while preserving other values', async () => {
    const context = {
      defaultModel: 'model',
      models: [
        {
          id: 'model',
          label: 'Image model',
          catalogued: true,
          capabilities: {
            text_to_image: true,
            image_editing: true,
            max_reference_images: 3,
            output_formats: ['png'],
          },
          parameters: {
            size: {type: 'string', format: 'image_size'},
            quality: {type: 'enum', default: 'auto', values: ['auto', 'high']},
            n: {type: 'integer', default: 1, minimum: 1, maximum: 4},
          },
        },
      ],
      workflows: [],
    };
    const card = {
      ...original,
      parent_id: null,
      saved_source: null,
      parameters: {size: '1024x1024', quality: 'auto', n: 1, custom_value: 'keep'},
      tags: ['one,two'],
    };
    const props = setup({card, settingsContext: context});
    expect(screen.queryByText('Card configuration (JSON)')).toBeNull();
    const generation = screen.getByRole('region', {name: 'Model and AI generation'});
    expect((within(generation).getByLabelText('Message prompt') as HTMLTextAreaElement).value).toBe(
      'Original portrait',
    );
    expect(generation.querySelector('.card-model-info strong')?.textContent).toBe('Image model');
    expect(
      within(generation).getByRole('button', {name: 'Model capabilities'}).getAttribute('title'),
    ).toContain('Text-to-image');
    expect(
      within(generation)
        .getByLabelText('Message prompt')
        .compareDocumentPosition(within(generation).getByLabelText('Resolution')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: '768x1024'}});
    fireEvent.click(screen.getByText('Other parameters'));
    fireEvent.change(screen.getByLabelText('quality (enum)'), {target: {value: 'high'}});
    fireEvent.change(screen.getByLabelText('n (integer)'), {target: {value: '2'}});
    fireEvent.change(screen.getByLabelText('Tags (comma separated)'), {
      target: {value: 'one\\,two, three'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Edit export options'}));
    const exportDialog = screen.getByRole('dialog', {name: 'Export options for Portrait'});
    fireEvent.change(within(exportDialog).getByLabelText('Format'), {target: {value: 'png'}});
    fireEvent.click(within(exportDialog).getByRole('button', {name: 'Save export options'}));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', {name: 'Export options for Portrait'})).toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', {name: 'Apply to card'}));
    await waitFor(() =>
      expect(props.onApply).toHaveBeenCalledWith(
        expect.objectContaining({
          parameters: {size: '768x1024', quality: 'high', n: 2, custom_value: 'keep'},
          tags: ['one,two', 'three'],
          export_options: expect.objectContaining({format: 'png'}),
        }),
      ),
    );
  });
  it('shows workflow controls and preserves an unavailable saved workflow', async () => {
    const props = setup({
      card: {
        ...original,
        parent_id: null,
        saved_source: null,
        provider: 'comfyui',
        workflow_id: 'missing',
        parameters: {seed: 3},
      },
      settingsContext: {
        defaultModel: 'model',
        models: [],
        workflows: [{id: 'wf', name: 'Workflow A'}],
      },
    });
    expect((screen.getByLabelText('Workflow') as HTMLSelectElement).value).toBe('missing');
    expect(screen.getByText(/workflow is no longer available/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Workflow'), {target: {value: 'wf'}});
    expect(screen.queryByText(/workflow is no longer available/)).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Apply to card'}));
    await waitFor(() =>
      expect(props.onApply).toHaveBeenCalledWith(
        expect.objectContaining({workflow_id: 'wf', parameters: {seed: 3}}),
      ),
    );
  });
  it('warns about an inactive model but preserves it until another is selected', async () => {
    const context = {
      defaultModel: 'active',
      models: [
        {id: 'active', label: 'Active', active: true, parameters: {}},
        {id: 'old', label: 'Old model', active: false, parameters: {}},
      ],
      workflows: [],
      openaiConfigured: true,
    };
    const props = setup({
      card: {
        ...original,
        parent_id: null,
        saved_source: null,
        model_override: 'old',
        parameters: {n: 2},
      },
      settingsContext: context,
    });
    expect(screen.getByText(/Old model is inactive/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Apply to card'}));
    await waitFor(() =>
      expect(props.onApply).toHaveBeenCalledWith(
        expect.objectContaining({model_override: 'old', parameters: {n: 2}}),
      ),
    );
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('OpenAI model override'), {target: {value: 'active'}});
    expect(screen.queryByText(/Old model is inactive/)).toBeNull();
  });
  it('explains unknown model availability and missing provider configuration', () => {
    setup({
      card: {...original, parent_id: null, saved_source: null, model_override: 'custom-model'},
      settingsContext: {
        defaultModel: 'active',
        models: [{id: 'active', label: 'Active', parameters: {}}],
        workflows: [],
        openaiConfigured: false,
      },
    });
    expect(
      screen.getByText(
        /custom-model is not in the model catalog, so its availability cannot be verified/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/OpenAI is not configured/)).toBeTruthy();
    fireEvent.click(screen.getByText('Advanced'));
    expect(screen.getByLabelText('OpenAI model override')).toHaveValue('custom-model');
  });
  it('keeps the draft open when additional parameters are invalid', async () => {
    const props = setup({card: {...original, parent_id: null, saved_source: null}});
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '[]'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Apply to card'}));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(props.onApply).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });
  it('replaces controls when a saved revision is loaded', async () => {
    const historical = {...original, parent_id: null, tags: ['earlier'], parameters: {n: 2}};
    const current = {...latest, tags: ['later'], parameters: {n: 3}};
    const api = vi.fn(async () => ({
      ...source,
      card: current,
      revisions: [
        {revision: 1, card: historical},
        {revision: 2, name: 'Final pose', card: current},
      ],
    }));
    setup({
      api,
      card: {...original, parent_id: null},
      settingsContext: {
        defaultModel: 'm',
        models: [{id: 'm', label: 'Model', parameters: {n: {type: 'integer'}}}],
        workflows: [],
      },
    });
    await screen.findByText('Using revision 1 · Latest revision 2');
    expect(screen.getByRole('option', {name: '1'})).toBeInTheDocument();
    expect(screen.getByRole('option', {name: 'Final pose'})).toBeInTheDocument();
    expect(screen.queryByRole('option', {name: 'Revision 2 (latest)'})).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Saved revision'), {target: {value: '2'}});
    fireEvent.click(screen.getByRole('button', {name: 'Load revision into draft'}));
    expect((screen.getByLabelText('Tags (comma separated)') as HTMLInputElement).value).toBe(
      'later',
    );
    fireEvent.click(screen.getByText('Other parameters'));
    expect((screen.getByLabelText('n (integer)') as HTMLInputElement).value).toBe('3');
  });
  it('loads the latest revision into a draft and applies only on Save, keeping the parent', async () => {
    const props = setup();
    await screen.findByText('Using revision 1 · Latest revision 2');
    fireEvent.change(screen.getByLabelText('Saved revision'), {target: {value: '2'}});
    fireEvent.click(screen.getByRole('button', {name: 'Load revision into draft'}));
    expect((screen.getByLabelText('Message prompt') as HTMLTextAreaElement).value).toBe(
      'Latest portrait',
    );
    expect(props.onApply).not.toHaveBeenCalled();
    expect(props.api).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', {name: 'Apply to card'}));
    await waitFor(() =>
      expect(props.onApply).toHaveBeenCalledWith(
        expect.objectContaining({
          parent_id: 'parent',
          prompt: 'Latest portrait',
          saved_source: {saved_card_id: 'saved', revision: 2},
        }),
      ),
    );
    expect(props.onClose).toHaveBeenCalled();
  });
  it('warns on promoting an older copy and sends both source and card concurrency tokens', async () => {
    const api = vi.fn(async (_path: string, method?: string) =>
      method === 'PUT' ? {...source, revision: 3} : source,
    );
    const props = setup({api, boardCardId: 'copy'});
    await screen.findByText('Using revision 1 · Latest revision 2');
    fireEvent.change(screen.getByLabelText('Save connection'), {target: {value: 'omit'}});
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', {name: 'Save as new revision'}));
    expect(api).toHaveBeenCalledTimes(1);
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Save as new revision'}));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/saved-cards/saved', 'PUT', {
        card: cardContent(original),
        card_id: 'copy',
        base_card_version: 'original-version',
        include_connection: false,
        base_revision: 2,
        source_revision: 1,
        allow_stale: true,
      }),
    );
    expect(props.onSaved).toHaveBeenCalledWith(
      expect.objectContaining({saved_source: {saved_card_id: 'saved', revision: 3}}),
    );
  });
  it('keeps edits after a conflict and refreshes history without replacing the draft', async () => {
    let reads = 0;
    const api = vi.fn(async (_path: string, method?: string) => {
      if (method === 'PUT') throw new Error('Saved card has changed.');
      return ++reads === 1
        ? source
        : {...source, revision: 3, revisions: [...source.revisions, {revision: 3, card: latest}]};
    });
    const props = setup({api, card: {...original, parent_id: null}});
    await screen.findByText('Using revision 1 · Latest revision 2');
    fireEvent.change(screen.getByLabelText('Message prompt'), {
      target: {value: 'Keep my unsaved prompt'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save as new revision'}));
    await screen.findByRole('alert');
    expect(props.onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Message prompt') as HTMLTextAreaElement).value).toBe(
      'Keep my unsaved prompt',
    );
    fireEvent.click(screen.getByRole('button', {name: 'Refresh saved history'}));
    await screen.findByText('Using revision 1 · Latest revision 3');
    expect((screen.getByLabelText('Message prompt') as HTMLTextAreaElement).value).toBe(
      'Keep my unsaved prompt',
    );
  });
  it('disables revision saves for archived sources but permits history and separate saves', async () => {
    const props = setup({
      api: vi.fn(async () => ({...source, archived: true})),
      card: {...original, parent_id: null},
    });
    await screen.findByText(/This source is archived/);
    expect(
      (screen.getByRole('button', {name: 'Save as new revision'}) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', {name: 'Load revision into draft'}) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', {name: 'Save as new card'}));
    await waitFor(() =>
      expect(props.api).toHaveBeenCalledWith(
        '/saved-cards/drafts',
        'POST',
        expect.objectContaining({card: expect.objectContaining({parent_id: null})}),
      ),
    );
  });
  it('disables unchanged latest revision saves, including connection-only differences', async () => {
    setup({
      card: {
        ...latest,
        parent_id: 'different-parent',
        saved_source: {saved_card_id: 'saved', revision: 2},
      },
    });
    await screen.findByText('Using revision 2 · Latest revision 2');
    expect(
      (screen.getByRole('button', {name: 'Save as new revision'}) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText('Message prompt'), {target: {value: 'Override'}});
    fireEvent.change(screen.getByLabelText('Save connection'), {target: {value: 'omit'}});
    expect(
      (screen.getByRole('button', {name: 'Save as new revision'}) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
  it('restores library history by creating a revision, with no implicit copy updates', async () => {
    const props = setup({
      card: {...original, parent_id: null},
      libraryMode: true,
      onApply: undefined,
    });
    await screen.findByText('Using revision 1 · Latest revision 2');
    fireEvent.click(screen.getByRole('button', {name: 'Restore as latest revision'}));
    await waitFor(() =>
      expect(props.api).toHaveBeenCalledWith('/saved-cards/saved/revisions/1/restore', 'POST', {
        base_revision: 2,
      }),
    );
    expect(props.onSaved).toHaveBeenCalled();
  });
  it('sends the layout parent name when saving a connected draft', async () => {
    const props = setup({templateDraft: true, parentTitle: 'Parent Name'});
    await screen.findByText('Using revision 1 · Latest revision 2');
    fireEvent.change(screen.getByLabelText('Save connection'), {target: {value: 'include'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save as new card'}));
    await waitFor(() =>
      expect(props.api).toHaveBeenCalledWith(
        '/saved-cards/drafts',
        'POST',
        expect.objectContaining({parent_title: 'Parent Name', include_connection: true}),
      ),
    );
  });
  it('explains immediate writes from template drafts and guards unsaved closing', async () => {
    const props = setup({card: {...original, parent_id: null}, templateDraft: true});
    await screen.findByText(/even if you later discard this card set draft/);
    fireEvent.change(screen.getByLabelText('Message prompt'), {target: {value: 'Unsaved'}});
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Close dialog'}));
    expect(props.onClose).toHaveBeenCalled();
  });
  it('exposes distinct accessible override and stale indicators', () => {
    render(<SavedIndicators status={{overridden: true, outdated: true, archived: false}} />);
    expect(screen.getByRole('img', {name: 'Card overrides its saved revision'})).toBeTruthy();
    expect(screen.getByRole('img', {name: 'Card uses an older saved revision'})).toBeTruthy();
  });
});
