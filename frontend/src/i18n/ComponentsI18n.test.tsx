// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n, {InterfaceError, interfaceError} from './i18n';
import {LayoutTemplates, SavedCards} from '../features/cards/CardLibraries';
import {
  GenerationControls,
  PromptPreview,
  VersionHistory,
} from '../features/generation/GenerationControls';
import {CardOptions} from '../features/cards/CardOptions';
import {ImageViewer} from '../features/assets/ImageViewer';
import {SelectedCardActions} from '../features/cards/SelectedCardActions';
import {RunAllButton} from '../features/generation/RunAllButton';
import {ModelManager} from '../features/settings/ModelManager';

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
  for (const locale of ['fr', 'ar']) i18n.removeResourceBundle(locale, 'translation');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const card = {
  id: 'c',
  title: '<Hero>',
  parent_id: 'parent',
  prompt: '',
  provider: 'openai',
  parameters: {},
  workflow_id: null,
};
const run = {
  id: 'r',
  card_id: 'c',
  status: 'completed',
  message: 'Provider text {{raw}}',
  outputs: ['image'],
  created: '2026-11-23T20:15:00',
};
const libraryProps = {
  project: {id: 'p', cards: [card]},
  projects: [],
  busy: false,
  act: async (fn: () => Promise<unknown>) => {
    await fn();
  },
  refresh: vi.fn(),
  notify: vi.fn(),
  showBoard: vi.fn(),
  startSelection: vi.fn(),
  defaults: {},
};
const changeLanguage = async (locale: string) => {
  await act(async () => {
    await i18n.changeLanguage(locale);
  });
};

describe('component interface localization', () => {
  it('translates builtin templates and whole plural options while preserving saved names', async () => {
    const api = vi.fn().mockResolvedValue([
      {id: 'basic', name: 'Basic', builtin: true, card_count: 1},
      {id: 'saved', name: 'User {{title}}', builtin: false, card_count: 2000},
    ]);
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        components: {
          layouts: {
            heading: 'Modèles',
            basic: 'Basique',
            option_one: '{{formattedCount}} carte : {{name}}',
            option_other: '{{formattedCount}} cartes : {{name}}',
            confirmDelete: 'Supprimer le modèle ?',
          },
        },
      },
      true,
      true,
    );
    render(<LayoutTemplates {...libraryProps} api={api} />);
    await screen.findByRole('button', {name: 'Basic (1 card)'});
    await changeLanguage('fr');
    expect(screen.getByRole('heading', {name: 'Modèles'})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: '1 carte : Basique'})).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: `${new Intl.NumberFormat('fr').format(2000)} cartes : User {{title}}`,
      }),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', {name: 'Delete card set'}));
    expect(confirm).toHaveBeenCalledWith('Supprimer le modèle ?');
  });

  it('translates saved-card metadata as a whole message and keeps external data raw', async () => {
    const api = vi.fn().mockResolvedValue([
      {
        id: 'saved',
        card: {title: '<Hero>', provider: 'external {{provider}}'},
        connection_metadata: {parent_card: {title: 'Parent {{title}}'}},
      },
    ]);
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        components: {
          savedCards: {
            addFromCharacter: 'Ajouter depuis le personnage',
            connection: 'Métadonnées de {{title}} ; fournisseur : {{provider}}',
            confirmDelete: 'Supprimer cette carte ?',
          },
        },
      },
      true,
      true,
    );
    render(<SavedCards {...libraryProps} api={api} />);
    await screen.findByRole('heading', {name: '<Hero>'});
    expect(screen.getByText('Revision 1')).toBeInTheDocument();
    await changeLanguage('fr');
    expect(screen.getByRole('button', {name: 'Ajouter depuis le personnage'})).toBeInTheDocument();
    expect(
      screen.getByText('Métadonnées de Parent {{title}} ; fournisseur : external {{provider}}'),
    ).toBeInTheDocument();
    expect(screen.queryByText('ComfyUI')).toBeNull();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', {name: 'Delete saved card'}));
    expect(confirm).toHaveBeenCalledWith('Supprimer cette carte ?');
  });

  it('guards missing and blank character names in the saved-card add label', async () => {
    const api = vi.fn().mockResolvedValue([
      {
        id: 'saved',
        card: {title: 'Hero', provider: 'openai'},
        connection_metadata: null,
      },
    ]);
    const longName =
      'A very long character name with enough text to demonstrate the ellipsis guard';
    const view = render(
      <SavedCards
        {...libraryProps}
        project={{id: 'p', name: `  ${longName}  `, cards: [card]}}
        api={api}
      />,
    );

    const namedButton = await screen.findByRole('button', {name: `Add to ${longName}`});
    expect(namedButton).toHaveAttribute('title', `Add to ${longName}`);
    expect(namedButton).toHaveTextContent(`Add to ${longName}`);

    view.rerender(
      <SavedCards {...libraryProps} project={{id: 'p', name: '   ', cards: [card]}} api={api} />,
    );
    expect(await screen.findByRole('button', {name: 'Add to character'})).toBeInTheDocument();

    view.rerender(<SavedCards {...libraryProps} project={{id: 'p', cards: [card]}} api={api} />);
    expect(await screen.findByRole('button', {name: 'Add to character'})).toBeInTheDocument();
  });

  it('includes a unique display name in the saved-card button accessible name', async () => {
    const api = vi.fn().mockResolvedValue([{id: 'saved', card}]);
    const project = {
      ...libraryProps.project,
      name: 'Alexandra Smith',
      display_name: 'Sandy',
    };
    const view = render(
      <SavedCards {...libraryProps} project={project} projects={[project]} api={api} />,
    );

    const button = await screen.findByRole('button', {
      name: 'Add to Sandy (full character name: Alexandra Smith)',
    });
    expect(button).toHaveTextContent('Add to Sandy');
    expect(button).toHaveAttribute('title', 'Add to Alexandra Smith');

    const collision = {id: 'other', name: 'Sandra Jones', display_name: 'SANDY'};
    view.rerender(
      <SavedCards {...libraryProps} project={project} projects={[project, collision]} api={api} />,
    );
    expect(await screen.findByRole('button', {name: 'Add to Alexandra Smith'})).toHaveTextContent(
      'Add to Alexandra Smith',
    );
  });

  it('only shortens a destination to a recognizable, unique prefix as the row resizes', async () => {
    const api = vi.fn().mockResolvedValue([{id: 'saved', card}]);
    const project = {...libraryProps.project, name: 'Alexandra Smith'};
    const other = {id: 'other', name: '  ALEXANDRA   Gray'};
    let width = 'Add to Alexan…'.length;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const size = this instanceof HTMLButtonElement ? (this.textContent ?? '').length : width;
      return new DOMRect(0, 0, size, 20);
    });
    const view = render(
      <SavedCards {...libraryProps} project={project} projects={[project, other]} api={api} />,
    );
    const button = await screen.findByRole('button', {
      name: 'Add to character (destination: Alexandra Smith)',
    });
    expect(button).toHaveTextContent('Add to character');
    expect(button).toHaveAttribute('title', 'Add to Alexandra Smith');
    expect(button).toHaveAccessibleName('Add to character (destination: Alexandra Smith)');

    function resize(example: string) {
      width = example.length;
      fireEvent(window, new Event('resize'));
    }
    resize('Add to Alexandra S…');
    expect(button).toHaveTextContent('Add to Alexandra S…');
    expect(button).toHaveAccessibleName('Add to Alexandra Smith');
    resize('Add to Alexandra Smith');
    expect(button).toHaveTextContent('Add to Alexandra Smith');

    resize('Add to Alexa…');
    expect(button).toHaveTextContent('Add to character');
    view.rerender(
      <SavedCards {...libraryProps} project={project} projects={[project]} api={api} />,
    );
    expect(button).toHaveTextContent('Add to Alexa…');
    resize('Add to Alex…');
    expect(button).toHaveTextContent('Add to character');
    resize('Add to Alexa…');
    view.rerender(
      <SavedCards {...libraryProps} project={{...project, name: 'Alexandrine'}} api={api} />,
    );
    expect(button).toHaveTextContent('Add to character');
    resize('Add to Alexan…');
    expect(button).toHaveTextContent('Add to Alexan…');
  });

  it('treats Greek final and medial sigma as equivalent in ambiguous prefixes', async () => {
    const api = vi.fn().mockResolvedValue([{id: 'saved', card}]);
    const project = {...libraryProps.project, name: 'ΑΛΕΞΑΣΤΡΑ Smith'};
    const other = {id: 'other', name: 'ΑΛΕΞΑΣΤΡΑ Gray'};
    const width = 'Add to ΑΛΕΞΑΣ…'.length;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const size = this instanceof HTMLButtonElement ? (this.textContent ?? '').length : width;
      return new DOMRect(0, 0, size, 20);
    });
    render(
      <SavedCards {...libraryProps} project={project} projects={[project, other]} api={api} />,
    );

    const button = await screen.findByRole('button', {
      name: 'Add to character (destination: ΑΛΕΞΑΣΤΡΑ Smith)',
    });
    expect(button).toHaveTextContent('Add to character');
  });

  it('sends locale-independent library notices and run-all fallback errors to the parent', async () => {
    const notify = vi.fn(),
      onError = vi.fn();
    const api = vi
      .fn()
      .mockResolvedValue([
        {id: 'saved', card: {title: 'Hero', provider: 'openai'}, connection_metadata: null},
      ]);
    const view = render(<SavedCards {...libraryProps} notify={notify} api={api} />);
    await screen.findByRole('button', {name: 'Add to character'});
    fireEvent.click(screen.getByRole('button', {name: 'Add to character'}));
    await waitFor(() => expect(notify).toHaveBeenCalled());
    const notice = notify.mock.calls[0][0];
    expect(notice).toBeInstanceOf(InterfaceError);
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        components: {savedCards: {added: 'Carte ajoutée.'}},
        runAll: {startFailed: 'Impossible de lancer.'},
      },
      true,
      true,
    );
    await changeLanguage('fr');
    expect(interfaceError(notice)).toBe('Carte ajoutée.');
    view.unmount();
    render(
      <RunAllButton
        projectId="p"
        cardIds={['c']}
        runs={[]}
        busy={false}
        onRun={vi.fn().mockRejectedValue(new TypeError('Network detail'))}
        onError={onError}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    const error = onError.mock.calls[0][0];
    expect(error).toBeInstanceOf(InterfaceError);
    await changeLanguage('en');
    expect(interfaceError(error)).toBe('Could not start generation.');
  });

  it('updates generation dialog, aria labels, placeholders and existing frontend errors live', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        components: {
          generation: {
            edit: 'Modifier',
            editHeading: 'Modifier {{title}}',
            editSource: 'Source : {{title}}',
            instructions: 'Instructions',
            instructionsPlaceholder: 'Changer la cape',
            startFailed: 'Impossible de générer.',
            closeDialog: 'Fermer',
          },
        },
      },
      true,
      true,
    );
    render(
      <GenerationControls
        title="<Hero>"
        runs={[run]}
        imageId="image"
        busy={false}
        onEdit={vi.fn().mockRejectedValue(new TypeError('Network implementation detail'))}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Edit image'}));
    fireEvent.change(screen.getByLabelText('Edit instructions'), {
      target: {value: 'Provider {{prompt}}'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Apply edit'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not start generation.');
    await changeLanguage('fr');
    expect(screen.getByRole('dialog', {name: 'Modifier <Hero>'})).toBeInTheDocument();
    expect(screen.getByRole('img', {name: 'Source : <Hero>'})).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Changer la cape')).toHaveValue('Provider {{prompt}}');
    expect(screen.getByRole('button', {name: 'Fermer'})).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Impossible de générer.');
  });

  it('formats history dates and numbers using the interface locale, translating known statuses only', async () => {
    i18n.addResourceBundle(
      'ar',
      'translation',
      {
        components: {
          generation: {
            status: {completed: 'مكتمل'},
            seriesVersion: 'نسخة {{version}} سلسلة {{series}}',
            historyFor: 'تاريخ {{title}}',
            dateUnavailable: 'تاريخ غير متاح',
          },
        },
      },
      true,
      true,
    );
    render(
      <VersionHistory
        cardId="c"
        title="<Hero>"
        runs={[
          run,
          {...run, id: 'external', status: 'provider {{status}}', outputs: [], created: 'invalid'},
        ]}
        assets={[{id: 'image', run_id: 'r', role: 'output'}]}
        imageId="image"
        busy={false}
        onMainImage={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Version history for <Hero>'}));
    await changeLanguage('ar');
    const date = screen.getByRole('dialog').querySelector('time')!;
    expect(date.dateTime).toBe('2026-11-23T20:15:00.000Z');
    expect(date.textContent).toBe(
      new Intl.DateTimeFormat('ar', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(run.created + 'Z')),
    );
    const one = new Intl.NumberFormat('ar').format(1);
    expect(
      screen.getByRole('heading', {name: `نسخة ${one} سلسلة ${one} مكتمل`}),
    ).toBeInTheDocument();
    expect(screen.getByText('تاريخ غير متاح')).toBeInTheDocument();
    expect(screen.getByText(run.message)).toBeInTheDocument();
    expect(screen.getByRole('heading', {name: /provider \{\{status\}\}/})).toBeInTheDocument();
    expect(screen.getByRole('button', {name: 'تاريخ <Hero>'})).toHaveTextContent(`v${one}`);
  });

  it('translates the empty prompt but preserves user prompt text', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {components: {generation: {readPrompt: 'Lire', emptyPrompt: 'Ajouter une instruction.'}}},
      true,
      true,
    );
    const view = render(<PromptPreview prompt="" />);
    await changeLanguage('fr');
    const button = screen.getByRole('button', {name: 'Lire'});
    fireEvent.focus(button);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Ajouter une instruction.');
    view.rerender(<PromptPreview prompt="User {{prompt}}" />);
    expect(screen.getByRole('tooltip')).toHaveTextContent('User {{prompt}}');
  });

  it('translates waiting, blocked and interrupted generation statuses', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        components: {
          generation: {
            status: {waiting: 'en attente', blocked: 'bloqué', interrupted: 'interrompu'},
          },
        },
      },
      true,
      true,
    );
    const statuses = ['waiting', 'blocked', 'interrupted'];
    render(
      <VersionHistory
        cardId="c"
        title="Hero"
        runs={statuses.map((status) => ({...run, id: status, status, outputs: []}))}
        assets={[]}
        busy={false}
        onMainImage={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Version history for Hero'}));
    await changeLanguage('fr');
    for (const status of ['en attente', 'bloqué', 'interrompu'])
      expect(screen.getByRole('heading', {name: new RegExp(status)})).toBeInTheDocument();
  });

  it('retranslates card, viewer, selected-card and export errors without translating backend messages', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        cardOptions: {updateFailed: 'Carte indisponible.'},
        imageViewer: {updateFailed: 'Image indisponible.'},
        selectedActions: {updateFailed: 'Cartes indisponibles.'},
        runAll: {exportFailed: 'Export indisponible.'},
      },
      true,
      true,
    );
    const reject = vi.fn().mockRejectedValue(new InterfaceError('cardOptions.updateFailed'));
    let view = render(
      <CardOptions
        title="Hero"
        hasParent={false}
        busy={false}
        onDelete={reject}
        onSave={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Options for Hero'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete card'}));
    fireEvent.click(screen.getByRole('button', {name: 'Delete card'}));
    await screen.findByRole('alert');
    await changeLanguage('fr');
    expect(screen.getByRole('alert')).toHaveTextContent('Carte indisponible.');
    view.unmount();
    view = render(
      <ImageViewer
        id="image"
        title="Hero"
        onClose={vi.fn()}
        onClear={vi.fn()}
        onDelete={vi.fn().mockRejectedValue(new TypeError('Network'))}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'More'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete image…'}));
    fireEvent.click(screen.getByRole('button', {name: 'Delete image'}));
    await screen.findByRole('alert');
    await changeLanguage('en');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not update the image.');
    view.unmount();
    view = render(
      <SelectedCardActions
        selected={['c']}
        cards={[card]}
        busy={false}
        onTag={vi.fn()}
        onDelete={vi.fn().mockRejectedValue(new Error('Backend {{detail}}'))}
        onSaveCards={vi.fn()}
        onSaveTemplate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete selected'}));
    fireEvent.click(screen.getByRole('button', {name: 'Delete cards'}));
    await screen.findByRole('alert');
    await changeLanguage('fr');
    expect(screen.getByRole('alert')).toHaveTextContent('Backend {{detail}}');
    view.unmount();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok: false}));
    render(
      <RunAllButton
        projectId="p"
        cardIds={['c']}
        runs={[run]}
        busy={false}
        onRun={vi.fn()}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    fireEvent.click(screen.getByRole('button', {name: 'Export assets and run all'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export indisponible.');
    await changeLanguage('en');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not export images.');
  });

  it('formats counts and external-parent lists, leaving model aliases and unknown statuses raw', async () => {
    await changeLanguage('ar');
    const cards = Array.from({length: 1000}, (_, index) => ({
      ...card,
      id: String(index),
      parent_id: null,
    }));
    let view = render(
      <SelectedCardActions
        selected={cards.map((card) => card.id)}
        cards={cards}
        busy={false}
        onTag={vi.fn()}
        onDelete={vi.fn()}
        onSaveCards={vi.fn()}
        onSaveTemplate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Add tag'}));
    expect(
      screen.getByText(`Add a tag to ${new Intl.NumberFormat('ar').format(1000)} selected cards.`),
    ).toBeInTheDocument();
    view.unmount();
    await changeLanguage('fr');
    view = render(
      <SelectedCardActions
        selected={['a', 'b']}
        cards={[
          {...card, id: 'a', title: 'Alpha'},
          {...card, id: 'b', title: 'Beta'},
        ]}
        busy={false}
        onTag={vi.fn()}
        onDelete={vi.fn()}
        onSaveCards={vi.fn()}
        onSaveTemplate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Selected card actions'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Save cards as new card set'}));
    expect(screen.getByText('Unselected parents of: Alpha et Beta.')).toBeInTheDocument();
    view.unmount();
    render(
      <ModelManager
        models={[
          {
            id: 'model',
            label: 'Label',
            alias: 'User {{alias}}',
            status: 'provider {{status}}' as 'current',
            capabilities: {},
            parameters: {},
          },
        ]}
        busy={false}
        onSave={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByText('User {{alias}}')).toBeInTheDocument());
    expect(screen.getByText('provider {{status}}')).toBeInTheDocument();
  });
});
