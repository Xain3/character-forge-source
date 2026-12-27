import React, {useEffect, useRef, useState} from 'react';
import {
  Layers,
  Pencil,
  X,
  UserRound,
  LayoutTemplate,
  ChevronDown,
  CloseGlyph,
  DragGlyph,
  AddGlyph,
} from '../../shared/icons';
import {PromptField} from '../../shared/PromptField';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError} from '../../i18n/i18n';
import '../../styles/layout-templates.css';
import {CardOptions} from './CardOptions';
import {CardSelectionDialog, type CardProject} from './CardSelectionDialog';
import {
  TemplateRevision,
  templateCards,
  type Template,
  type TemplateDetail,
} from './TemplateRevision';
import {SavedCardEditor, SavedIndicators} from './SavedCardEditor';
import {cardContent, copyStatus, type SavedCopy, type SavedDetail} from './savedCards';
import {SavedCardSettings, type CardSettingsContext} from './SavedCardSettings';
import {PresetUpdate} from './PresetUpdate';
import type {PrimitivePreset} from './PrimitivePresets';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';

type Card = SavedCopy;
type DraftCard = Card & {
  parametersText: string;
  pendingSaved?: boolean;
};
type Draft = {
  name: string;
  cards: DraftCard[];
  sourceId: string | null;
  baseRevision: number | null;
  viewedRevision: number | null;
  dirty: boolean;
};
type Props = {
  searchQuery?: string;
  searchFields?: WorkspaceSearchFields;
  initialTemplateId?: string;
  project: CardProject;
  busy: boolean;
  api: (path: string, method?: string, body?: unknown) => Promise<unknown>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
  notify: (message: InterfaceError) => void;
  showBoard: () => void;
  workflows?: {id: string; name: string}[];
  models?: {id: string; label: string; alias?: string}[];
  onDirtyChange?: (dirty: boolean) => void;
  openaiDefaults?: (model: string | null) => Record<string, unknown>;
  countPlacement?: 'right' | 'below';
  settingsContext?: CardSettingsContext;
  presets?: PrimitivePreset[];
};
const draftCard = (card: Card): DraftCard => ({
  ...card,
  parametersText: JSON.stringify(card.parameters || {}, null, 2),
});
const newId = () => globalThis.crypto.randomUUID();
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function parseDraftCard({parametersText, pendingSaved: _pendingSaved, ...card}: DraftCard): Card {
  const parameters: unknown = JSON.parse(parametersText);
  if (!isObject(parameters)) throw new Error();
  return {
    ...card,
    parameters,
  };
}
function possibleParent(cards: DraftCard[], child: string, parent: string) {
  let cursor: string | null = parent;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === child || seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = cards.find((card) => card.id === cursor)?.parent_id || null;
  }
  return true;
}

export function LayoutTemplates({
  searchQuery = '',
  searchFields = 'name',
  initialTemplateId = 'basic',
  project,
  busy,
  api,
  act,
  refresh,
  notify,
  showBoard,
  workflows = [],
  onDirtyChange,
  openaiDefaults,
  countPlacement = 'right',
  settingsContext,
  presets = [],
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [templates, setTemplates] = useState<Template[]>([]),
    [chosen, setChosen] = useState(initialTemplateId),
    [detail, setDetail] = useState<TemplateDetail | null>(null),
    [revision, setRevision] = useState<number | null>(null);
  const selectedTemplateRef = useRef(chosen);
  const [draft, setDraft] = useState<Draft | null>(null),
    [savedCards, setSavedCards] = useState<SavedDetail[]>([]),
    [validation, setValidation] = useState('');
  const [editingCard, setEditingCard] = useState<Card | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [addingBlank, setAddingBlank] = useState(false),
    [picker, setPicker] = useState<'saved' | 'character' | 'template' | null>(null);
  const [filter, setFilter] = useState('');
  const actionMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (actionMenu.current && !actionMenu.current.contains(e.target as Node))
        actionMenu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  useEffect(() => {
    onDirtyChange?.(!!draft?.dirty);
    return () => onDirtyChange?.(false);
  }, [draft?.dirty, onDirtyChange]);
  async function load() {
    const items = (await api('/card-templates')) as Template[];
    setTemplates(items);
    const saved = await api('/saved-cards?include_archived=true');
    setSavedCards(Array.isArray(saved) ? saved : []);
  }
  async function loadDetail(id: string) {
    const result = (await api('/card-templates/' + encodeURIComponent(id))) as TemplateDetail;
    return result && Array.isArray(result.cards) && Array.isArray(result.revisions) ? result : null;
  }
  const loadRef = useRef(load);
  loadRef.current = load;
  const loadDetailRef = useRef(loadDetail);
  loadDetailRef.current = loadDetail;
  const actRef = useRef(act);
  actRef.current = act;
  function chooseTemplate(id: string) {
    setPicker(null);
    selectedTemplateRef.current = id;
    setChosen(id);
  }
  useEffect(() => {
    void actRef.current(() => loadRef.current());
  }, []);
  useEffect(() => {
    let active = true;
    setDetail(null);
    setRevision(null);
    if (chosen)
      void actRef.current(async () => {
        const result = await loadDetailRef.current(chosen);
        if (active) {
          setDetail(result);
          setRevision(result?.revision ?? null);
        }
      });
    return () => {
      active = false;
    };
  }, [chosen]);
  const selected = templates.find((item) => item.id === chosen);
  const templateName = (template: Template) =>
    template.builtin && template.id === 'basic' ? t('components.layouts.basic') : template.name;
  const visibleTemplates = [
    ...templates.filter((template) => template.id === 'basic'),
    ...templates.filter(
      (template) =>
        template.id !== 'basic' &&
        templateName(template).toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
    ),
  ].filter((template) => matchesSearch(templateName(template), [], searchQuery, searchFields));
  const viewed = detail && templateCards(detail, revision);
  const draftDisabled = busy || savingDraft;
  function discard() {
    return !draft?.dirty || window.confirm(t('components.layouts.discardDraft'));
  }
  function begin(
    cards: Card[],
    draftName: string,
    sourceId: string | null,
    baseRevision: number | null = null,
    viewedRevision: number | null = null,
  ) {
    if (!discard()) return false;
    setPicker(null);
    setValidation('');
    setDraft({
      name: draftName,
      cards: cards.map(draftCard),
      sourceId,
      baseRevision,
      viewedRevision,
      dirty: false,
    });
    void act(async () => {
      const items = await api('/saved-cards?include_archived=true');
      setSavedCards(Array.isArray(items) ? items : []);
    });
    return true;
  }
  function update(fn: (draft: Draft) => Draft) {
    setDraft((current) => (current ? {...fn(current), dirty: true} : current));
    setValidation('');
  }
  function changeCard(id: string, patch: Partial<DraftCard>) {
    update((current) => ({
      ...current,
      cards: current.cards.map((card) => (card.id === id ? {...card, ...patch} : card)),
    }));
  }
  function manageCard(card: DraftCard) {
    try {
      setEditingCard(parseDraftCard(card));
    } catch {
      setValidation(t('components.layouts.invalidJson'));
    }
  }
  function statusFor(card: DraftCard) {
    try {
      return copyStatus(
        parseDraftCard(card),
        savedCards.find((item) => item.id === card.saved_source?.saved_card_id),
      );
    } catch {
      return copyStatus(
        card,
        savedCards.find((item) => item.id === card.saved_source?.saved_card_id),
      );
    }
  }
  async function saveSeparate(card: DraftCard, include_connection: boolean, savedTitle: string) {
    let next: Card;
    try {
      next = parseDraftCard(card);
    } catch {
      throw new InterfaceError('components.layouts.invalidJson');
    }
    const result = (await api('/saved-cards/drafts', 'POST', {
      card: cardContent({...next, title: savedTitle}),
      include_connection,
      parent_title: draft?.cards.find((parent) => parent.id === next.parent_id)?.title,
    })) as {id: string; revision: number};
    changeCard(card.id, {
      saved_source: {saved_card_id: result.id, revision: result.revision},
      pendingSaved: false,
    });
    await load();
  }
  function moveCard(cards: DraftCard[], id: string, position: number) {
    const from = cards.findIndex((card) => card.id === id);
    if (
      from < 0 ||
      !Number.isInteger(position) ||
      position < 1 ||
      position > cards.length ||
      from === position - 1
    )
      return cards;
    const reordered = [...cards],
      [card] = reordered.splice(from, 1);
    reordered.splice(position - 1, 0, card);
    return reordered;
  }
  function moveCardBefore(cards: DraftCard[], id: string, targetId: string) {
    const from = cards.findIndex((card) => card.id === id),
      target = cards.findIndex((card) => card.id === targetId);
    if (from < 0 || target < 0 || from === target) return cards;
    return moveCard(cards, id, from < target ? target : target + 1);
  }
  async function save(asNew: boolean) {
    if (!draft || savingDraft) return;
    if (
      !asNew &&
      draft.viewedRevision !== null &&
      draft.baseRevision !== null &&
      draft.viewedRevision !== draft.baseRevision &&
      !window.confirm(t('components.layouts.confirmHistoricalEdit'))
    )
      return;
    const pendingDraft = draft;
    let cards: Card[];
    try {
      cards = pendingDraft.cards.map(parseDraftCard);
    } catch {
      setValidation(t('components.layouts.invalidJson'));
      return;
    }
    if (!pendingDraft.name.trim() || cards.some((card) => !card.title.trim())) {
      setValidation(t('components.layouts.requiredFields'));
      return;
    }
    setSavingDraft(true);
    const selectedAtStart = selectedTemplateRef.current;
    try {
      await act(async () => {
        const create_saved_card_ids = pendingDraft.cards
          .filter((card) => card.pendingSaved)
          .map((card) => card.id);
        const result = (await api(
          asNew
            ? '/card-templates/drafts'
            : '/card-templates/' + encodeURIComponent(pendingDraft.sourceId!),
          asNew ? 'POST' : 'PUT',
          asNew
            ? {name: pendingDraft.name.trim(), cards, create_saved_card_ids}
            : {
                name: pendingDraft.name.trim(),
                cards,
                create_saved_card_ids,
                base_revision: pendingDraft.baseRevision,
              },
        )) as {id: string};
        const id = asNew ? result.id : pendingDraft.sourceId!;
        if (selectedTemplateRef.current === selectedAtStart) {
          setDraft((current) => (current === pendingDraft ? null : current));
          setFilter('');
          chooseTemplate(id);
          if (id === selectedAtStart) {
            const next = await loadDetail(id);
            if (selectedTemplateRef.current === id) {
              setDetail(next);
              setRevision(next?.revision ?? null);
            }
          }
        }
        notify(new InterfaceError('components.layouts.saved'));
        await load();
      });
    } finally {
      setSavingDraft(false);
    }
  }
  const draftEditor = draft && (
    <section className="layout-editor" aria-label={t('components.layouts.editor')}>
      <div className="layout-editor-heading">
        <div>
          <h3>{t('components.layouts.editor')}</h3>
          <p className="muted">{t('components.layouts.draftExplanation')}</p>
        </div>
        <button
          type="button"
          className="icon layout-close-draft"
          aria-label={t('components.layouts.closeDraft')}
          disabled={draftDisabled}
          onClick={() => {
            if (discard()) {
              setPicker(null);
              setDraft(null);
            }
          }}
        >
          <X size={20} />
        </button>
      </div>
      <fieldset disabled={draftDisabled}>
        <label>
          {t('components.layouts.draftName')}
          <input
            maxLength={120}
            value={draft.name}
            onChange={(e) => update((d) => ({...d, name: e.target.value}))}
          />
        </label>
        <div className="layout-draft-grid">
          {draft.cards.map((card, index) => (
            <article
              className="model-manager-row layout-draft-card"
              key={card.id}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const dragged = event.dataTransfer.getData('text/plain');
                if (dragged)
                  update((d) => ({...d, cards: moveCardBefore(d.cards, dragged, card.id)}));
              }}
            >
              <div className="layout-card-heading">
                <SavedIndicators status={statusFor(card)} />
                <CardOptions
                  title={card.title}
                  hasParent={!!card.parent_id}
                  busy={draftDisabled}
                  onManage={() => manageCard(card)}
                  onSaveRevision={() => manageCard(card)}
                  canRevise={
                    !!card.saved_source &&
                    !statusFor(card)?.archived &&
                    !!(statusFor(card)?.overridden || statusFor(card)?.outdated)
                  }
                  onDelete={async () => {
                    update((d) => ({
                      ...d,
                      cards: d.cards
                        .filter((item) => item.id !== card.id)
                        .map((item) =>
                          item.parent_id === card.id ? {...item, parent_id: null} : item,
                        ),
                    }));
                  }}
                  onSave={(include, savedTitle) => saveSeparate(card, include, savedTitle)}
                />
                <div className="layout-card-order">
                  <button
                    type="button"
                    className="layout-drag-handle"
                    draggable
                    aria-label={t('components.layouts.dragFor', {title: card.title})}
                    title={t('components.layouts.dragFor', {title: card.title})}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', card.id);
                    }}
                  >
                    <DragGlyph />
                  </button>
                  <label>
                    {t('components.layouts.position')}
                    <input
                      key={`${card.id}-${index}`}
                      type="number"
                      min={1}
                      max={draft.cards.length}
                      defaultValue={index + 1}
                      aria-label={t('components.layouts.positionFor', {title: card.title})}
                      onBlur={(event) => {
                        const position = Number(event.currentTarget.value);
                        if (
                          Number.isInteger(position) &&
                          position >= 1 &&
                          position <= draft.cards.length
                        ) {
                          if (position !== index + 1)
                            update((d) => ({...d, cards: moveCard(d.cards, card.id, position)}));
                        } else event.currentTarget.value = String(index + 1);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur();
                      }}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  className="icon layout-remove-card"
                  aria-label={t('components.layouts.removeFor', {title: card.title})}
                  title={t('components.layouts.remove')}
                  onClick={() =>
                    update((d) => ({
                      ...d,
                      cards: d.cards
                        .filter((item) => item.id !== card.id)
                        .map((item) =>
                          item.parent_id === card.id ? {...item, parent_id: null} : item,
                        ),
                    }))
                  }
                >
                  <CloseGlyph />
                </button>
              </div>
              <label>
                {t('components.layouts.cardTitle')}
                <input
                  maxLength={120}
                  value={card.title}
                  onChange={(e) => changeCard(card.id, {title: e.target.value})}
                />
              </label>
              <PromptField
                key={`${draft.sourceId}:${draft.viewedRevision}`}
                label={t('components.layouts.prompt')}
                rows={3}
                value={card.prompt}
                onChange={(prompt) => changeCard(card.id, {prompt})}
              />
              <small className="muted">{t('components.variables.hint')}</small>
              <details className="layout-advanced">
                <summary>{t('components.layouts.advancedPreferences')}</summary>
                <p className="muted">{t('components.layouts.advancedExplanation')}</p>
                <SavedCardSettings
                  key={card.id}
                  draft={card}
                  change={(patch) => changeCard(card.id, patch)}
                  parametersText={card.parametersText}
                  setParametersText={(value) => changeCard(card.id, {parametersText: value})}
                  context={settingsContext}
                  templateDraft
                />
                <label>
                  {t('components.layouts.parent')}
                  <select
                    value={card.parent_id || ''}
                    onChange={(e) => changeCard(card.id, {parent_id: e.target.value || null})}
                  >
                    <option value="">{t('components.layouts.noConnection')}</option>
                    {draft.cards
                      .filter((parent) => possibleParent(draft.cards, card.id, parent.id))
                      .map((parent) => (
                        <option value={parent.id} key={parent.id}>
                          {parent.title}
                        </option>
                      ))}
                  </select>
                </label>
              </details>
            </article>
          ))}
          <div className="layout-add-actions">
            {(['character', 'saved', 'blank'] as const).map((kind) => (
              <button
                type="button"
                className="layout-add-card"
                key={kind}
                onClick={() => {
                  if (kind === 'blank') setAddingBlank(true);
                  else setPicker(kind);
                }}
              >
                <AddGlyph />
                <strong>
                  {t(
                    kind === 'blank'
                      ? 'components.layouts.addBlankCard'
                      : kind === 'saved'
                        ? 'components.layouts.addFromSaved'
                        : 'components.layouts.addFromCharacter',
                  )}
                </strong>
              </button>
            ))}
          </div>
        </div>
        {picker && picker !== 'template' && (
          <CardSelectionDialog
            key={picker}
            source={
              picker === 'saved'
                ? {kind: picker, cards: savedCards, destination: 'draft'}
                : {kind: picker, project, destination: 'draft'}
            }
            workflows={workflows}
            defaultModel={settingsContext?.defaultModel}
            busy={draftDisabled}
            onCancel={() => setPicker(null)}
            onConfirm={({ids: picked, revisions: pickedRevisions}) => {
              if (picker === 'saved') {
                const cards = savedCards
                  .filter((item) => !item.archived && picked.includes(item.id))
                  .map((item) => {
                    const rev = pickedRevisions[item.id] || item.revision;
                    const source =
                      item.revisions?.find((entry) => entry.revision === rev)?.card || item.card;
                    return draftCard({
                      ...source,
                      id: newId(),
                      parent_id: null,
                      saved_source: {saved_card_id: item.id, revision: rev},
                    });
                  });
                update((d) => ({...d, cards: [...d.cards, ...cards]}));
              } else {
                const source = project.cards.filter((card) => picked.includes(card.id)),
                  ids = new Map(source.map((card) => [card.id, newId()]));
                const cards = source.map((card) => {
                  const saved = savedCards.find(
                      (item) => item.id === card.saved_source?.saved_card_id,
                    ),
                    status = copyStatus(card, saved);
                  const pendingSaved =
                    !card.saved_source ||
                    !saved ||
                    !!(
                      status?.missing ||
                      status?.archived ||
                      status?.outdated ||
                      status?.overridden
                    );
                  return {
                    ...draftCard({
                      ...cardContent(card),
                      id: ids.get(card.id)!,
                      parent_id: card.parent_id ? ids.get(card.parent_id) || null : null,
                      saved_source: pendingSaved ? null : card.saved_source,
                    }),
                    pendingSaved,
                  };
                });
                update((d) => ({...d, cards: [...d.cards, ...cards]}));
              }
              setPicker(null);
            }}
          />
        )}
        {validation && <p role="alert">{validation}</p>}
        <div className="form-actions">
          {draft.sourceId && (
            <button type="button" disabled={busy || !draft.dirty} onClick={() => void save(false)}>
              {t('components.layouts.saveRevision')}
            </button>
          )}
          <button type="button" className="primary" disabled={busy} onClick={() => void save(true)}>
            {t('components.layouts.saveAsNew')}
          </button>
        </div>
      </fieldset>
    </section>
  );
  return (
    <section className="template-controls layout-manager">
      <h2>{t('components.layouts.heading')}</h2>
      <p className="muted">{t('components.layouts.explanation')}</p>
      <div className="layout-browser">
        <nav
          className={'layout-template-list' + (countPlacement === 'below' ? ' count-below' : '')}
          aria-label={t('components.layouts.list')}
        >
          <h3>{t('components.layouts.list')}</h3>
          <input
            type="search"
            aria-label={t('components.layouts.filter')}
            placeholder={t('components.layouts.filter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {searchQuery.trim() && !visibleTemplates.length && (
            <p className="muted">{t('workspace.search.noResults')}</p>
          )}
          {visibleTemplates.map((template) => (
            <button
              type="button"
              className={chosen === template.id ? 'selected' : ''}
              aria-description={
                template.saved_card_changes
                  ? t('components.savedHistory.aggregate', {
                      count: template.saved_card_changes,
                      number: formatNumber(template.saved_card_changes),
                    })
                  : undefined
              }
              aria-current={chosen === template.id ? 'true' : undefined}
              aria-label={t('components.layouts.option', {
                name: templateName(template),
                count: template.card_count,
                formattedCount: formatNumber(template.card_count),
              })}
              key={template.id}
              onClick={() => {
                if (chosen !== template.id && discard()) {
                  setDraft(null);
                  chooseTemplate(template.id);
                }
              }}
            >
              <span className="layout-template-name">
                {templateName(template)}
                <SavedIndicators count={template.saved_card_changes} />
              </span>
              <span className="layout-template-count" aria-hidden="true">
                {formatNumber(template.card_count)} <Layers size={15} />
              </span>
            </button>
          ))}
        </nav>
        <div
          className="layout-detail"
          hidden={
            !!searchQuery.trim() && !visibleTemplates.some((template) => template.id === chosen)
          }
        >
          <div className="layout-destinations">
            <section className="layout-destination">
              <h3>
                <LayoutTemplate size={17} aria-hidden="true" />
                {t('components.layouts.templateDestination')}
              </h3>
              {!draft && detail && viewed && (
                <details
                  ref={actionMenu}
                  className="layout-action-menu"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.currentTarget.removeAttribute('open');
                      e.currentTarget.querySelector<HTMLElement>('summary')?.focus();
                    }
                  }}
                >
                  <summary
                    aria-disabled={draftDisabled}
                    onClick={(e) => {
                      if (draftDisabled) e.preventDefault();
                    }}
                  >
                    {t('components.layouts.addToTemplate')}{' '}
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div className="layout-action-menu-items">
                    {(['saved', 'character', 'blank'] as const).map((kind) => (
                      <button
                        type="button"
                        key={kind}
                        disabled={busy}
                        onClick={(e) => {
                          e.currentTarget.closest('details')?.removeAttribute('open');
                          if (
                            begin(
                              viewed,
                              detail.name,
                              detail.builtin ? null : detail.id,
                              detail.builtin ? null : detail.revision,
                              revision,
                            )
                          ) {
                            if (kind === 'blank') setAddingBlank(true);
                            else setPicker(kind);
                          }
                        }}
                      >
                        {t(
                          kind === 'saved'
                            ? 'components.layouts.addSavedToTemplate'
                            : kind === 'character'
                              ? 'components.layouts.addCharacterToTemplate'
                              : 'components.layouts.addBlankToTemplate',
                        )}
                      </button>
                    ))}
                  </div>
                </details>
              )}
              <button type="button" disabled={draftDisabled} onClick={() => begin([], '', null)}>
                {t('components.layouts.blank')}
              </button>
            </section>
            <section className="layout-destination">
              <h3>
                <UserRound size={17} aria-hidden="true" />
                {t('components.layouts.characterDestination')}
              </h3>
              <button
                type="button"
                className="primary"
                disabled={draftDisabled || !selected || !viewed || viewed.length === 0}
                onClick={() => {
                  if (discard()) {
                    setDraft(null);
                    setPicker('template');
                  }
                }}
              >
                {t('components.layouts.add')}
              </button>
              <p className="muted">{t('components.layouts.applyExplanation')}</p>
            </section>
            {selected && !selected.builtin && (
              <button
                type="button"
                className="danger"
                disabled={draftDisabled}
                onClick={() => {
                  if (discard() && window.confirm(t('components.layouts.confirmDelete')))
                    void act(async () => {
                      const selectedAtStart = selectedTemplateRef.current;
                      await api('/card-templates/' + encodeURIComponent(chosen), 'DELETE');
                      await load();
                      if (selectedTemplateRef.current === selectedAtStart) {
                        setDraft(null);
                        chooseTemplate('basic');
                      }
                    });
                }}
              >
                {t('components.layouts.delete')}
              </button>
            )}
          </div>
          {picker === 'template' && viewed && revision !== null && (
            <CardSelectionDialog
              source={{kind: 'template', cards: viewed, destination: 'character'}}
              workflows={workflows}
              defaultModel={settingsContext?.defaultModel}
              busy={busy}
              onCancel={() => setPicker(null)}
              onConfirm={({ids: applyIds, prompt_values}) =>
                void act(async () => {
                  await api(
                    '/projects/' + project.id + '/card-templates/' + encodeURIComponent(chosen),
                    'POST',
                    {
                      revision,
                      card_ids: applyIds,
                      prompt_values,
                      ...(project.variant?.mode === 'linked'
                        ? {expected_version: project.linked_version}
                        : {}),
                    },
                  );
                  setPicker(null);
                  await refresh();
                  notify(new InterfaceError('components.layouts.added'));
                  showBoard();
                })
              }
            />
          )}
          {detail && draft
            ? draftEditor
            : detail && (
                <section className="layout-inspect" aria-label={t('components.layouts.inspect')}>
                  <div className="layout-inspect-heading">
                    <h3>{t('components.layouts.inspect')}</h3>
                    <button
                      type="button"
                      className="icon layout-edit-button"
                      aria-label={t(
                        detail.builtin
                          ? 'components.layouts.copyBasic'
                          : 'components.layouts.editLayout',
                      )}
                      disabled={busy || !viewed}
                      onClick={() =>
                        begin(
                          viewed || [],
                          detail.name,
                          detail.builtin ? null : detail.id,
                          detail.builtin ? null : detail.revision,
                          revision,
                        )
                      }
                    >
                      <Pencil size={20} />
                    </button>
                  </div>
                  <TemplateRevision
                    detail={detail}
                    revision={revision}
                    onChange={(next) => {
                      setRevision(next);
                      setPicker(null);
                    }}
                  />
                  <ol className="layout-list">
                    {viewed?.map((card) => (
                      <li key={card.id}>
                        <strong>
                          {card.title}
                          <SavedIndicators
                            status={copyStatus(
                              card,
                              savedCards.find(
                                (item) => item.id === card.saved_source?.saved_card_id,
                              ),
                            )}
                          />
                        </strong>
                        {!detail.builtin && revision === detail.revision && (
                          <PresetUpdate
                            card={card}
                            kind="template"
                            targetId={detail.id}
                            cardId={card.id}
                            presets={presets}
                            api={api}
                            disabled={busy}
                            onApplied={async () => {
                              const next = await loadDetail(detail.id);
                              await load();
                              if (selectedTemplateRef.current === detail.id) {
                                setDetail(next);
                                setRevision(next?.revision ?? null);
                              }
                              await refresh();
                            }}
                          />
                        )}
                        <p>{card.prompt}</p>
                        <p className="muted">
                          {t('components.layouts.cardSummary', {
                            provider: card.provider,
                            model: card.model_override || t('components.layouts.defaultModel'),
                            workflow: card.workflow_id || t('components.layouts.none'),
                          })}
                        </p>
                        <p className="muted">
                          {card.parent_id
                            ? t('components.layouts.connectedTo', {
                                title:
                                  viewed.find((parent) => parent.id === card.parent_id)?.title ||
                                  card.parent_id,
                              })
                            : t('components.layouts.noConnection')}
                        </p>
                        <details>
                          <summary>{t('components.layouts.configuration')}</summary>
                          <div className="layout-configuration">
                            <section>
                              <h4>{t('components.layouts.parametersSummary')}</h4>
                              {Object.keys(card.parameters || {}).length ? (
                                <dl>
                                  {Object.entries(card.parameters || {}).map(([name, value]) => (
                                    <div key={name}>
                                      <dt>{name}</dt>
                                      <dd>
                                        {typeof value === 'string'
                                          ? value
                                          : (JSON.stringify(value) ?? String(value))}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              ) : (
                                <p className="muted">{t('components.layouts.none')}</p>
                              )}
                            </section>
                            <section>
                              <h4>{t('components.layouts.tagsSummary')}</h4>
                              {card.tags?.length ? (
                                <ul>
                                  {card.tags.map((tag, index) => (
                                    <li key={`${tag}-${index}`}>{tag}</li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="muted">{t('components.layouts.none')}</p>
                              )}
                            </section>
                            <section>
                              <h4>{t('components.layouts.exportOptionsSummary')}</h4>
                              {card.export_options ? (
                                <dl>
                                  {Object.entries(card.export_options).map(([name, value]) => (
                                    <div key={name}>
                                      <dt>{name}</dt>
                                      <dd>
                                        {typeof value === 'string'
                                          ? value
                                          : (JSON.stringify(value) ?? String(value))}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              ) : (
                                <p className="muted">
                                  {t('components.layouts.defaultExportOptions')}
                                </p>
                              )}
                            </section>
                            <details>
                              <summary>{t('components.layouts.advancedConfiguration')}</summary>
                              <pre>
                                {JSON.stringify(
                                  {
                                    parameters: card.parameters,
                                    tags: card.tags || [],
                                    export_options: card.export_options ?? null,
                                  },
                                  null,
                                  2,
                                )}
                              </pre>
                            </details>
                          </div>
                        </details>
                      </li>
                    ))}
                  </ol>
                  {!viewed?.length && <p className="muted">{t('components.layouts.empty')}</p>}
                  {!detail.builtin && revision !== detail.revision && (
                    <div className="actions">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (discard() && window.confirm(t('components.layouts.confirmRestore')))
                            void act(async () => {
                              const selectedAtStart = selectedTemplateRef.current;
                              const restoredId = chosen;
                              await api(
                                '/card-templates/' +
                                  encodeURIComponent(restoredId) +
                                  '/revisions/' +
                                  revision +
                                  '/restore',
                                'POST',
                              );
                              const next = await loadDetail(restoredId);
                              await load();
                              if (selectedTemplateRef.current === selectedAtStart) {
                                setDetail(next);
                                setRevision(next?.revision ?? null);
                                setDraft(null);
                                notify(new InterfaceError('components.layouts.restored'));
                              }
                            });
                        }}
                      >
                        {t('components.layouts.restore')}
                      </button>
                    </div>
                  )}
                </section>
              )}
        </div>
      </div>
      {!detail && draftEditor}
      {addingBlank && (
        <SavedCardEditor
          card={{
            id: newId(),
            title: '',
            prompt: '',
            provider: 'openai',
            parameters: openaiDefaults?.(null) || {},
            workflow_id: null,
            parent_id: null,
            model_override: null,
            tags: [],
            export_options: null,
          }}
          api={api}
          settingsContext={settingsContext}
          createMode
          templateDraft
          onClose={() => setAddingBlank(false)}
          onApply={async (next) => {
            update((d) => ({...d, cards: [...d.cards, draftCard(next)]}));
          }}
          onSaved={async (next) => {
            update((d) => ({...d, cards: [...d.cards, draftCard(next)]}));
            void act(async () => {
              await load();
            });
          }}
        />
      )}
      {editingCard && (
        <SavedCardEditor
          card={editingCard}
          api={api}
          settingsContext={settingsContext}
          templateDraft
          parentTitle={draft?.cards.find((parent) => parent.id === editingCard.parent_id)?.title}
          onClose={() => setEditingCard(null)}
          onApply={async (next) => {
            changeCard(next.id, draftCard(next));
          }}
          onSaved={async (next) => {
            changeCard(next.id, {...draftCard(next), pendingSaved: false});
            await load();
            await refresh();
            notify(new InterfaceError('components.savedHistory.saved'));
          }}
        />
      )}
    </section>
  );
}
