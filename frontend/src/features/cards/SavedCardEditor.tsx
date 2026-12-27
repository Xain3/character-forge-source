import {PromptVariables} from './PromptVariables';
import {variableLabels} from './promptVariables';
import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {X, GitBranch, History, Pencil} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, interfaceError, InterfaceError} from '../../i18n/i18n';
import {
  cardContent,
  copyStatus,
  type LibraryApi,
  type SavedCopy,
  type SavedDetail,
  type SavedStatus,
} from './savedCards';
import {SavedCardSettings, type CardSettingsContext} from './SavedCardSettings';
import '../../styles/saved-cards.css';

export function SavedIndicators({status, count}: {status?: SavedStatus | null; count?: number}) {
  const {t} = useTranslation(undefined, {i18n});
  if (count !== undefined) {
    const description = t('components.savedHistory.aggregate', {
      count,
      number: formatNumber(count),
    });
    return count > 0 ? (
      <span role="img" className="saved-aggregate" title={description} aria-label={description}>
        <GitBranch size={13} aria-hidden="true" />
      </span>
    ) : null;
  }
  const overridden = t('components.savedHistory.overridden'),
    outdated = t('components.savedHistory.outdated'),
    archived = t('components.savedHistory.archived');
  return (
    <span className="saved-indicators">
      {status?.overridden && (
        <span
          role="img"
          className="saved-indicator overrides"
          title={t('components.savedHistory.overriddenTitle')}
          aria-label={overridden}
        >
          <Pencil size={12} aria-hidden="true" />
        </span>
      )}
      {status?.outdated && (
        <span
          role="img"
          className="saved-indicator older"
          title={t('components.savedHistory.outdatedTitle')}
          aria-label={outdated}
        >
          <History size={12} aria-hidden="true" />
        </span>
      )}
      {status?.archived && (
        <span
          className="saved-indicator"
          role="img"
          title={t('components.savedHistory.archivedTitle')}
          aria-label={archived}
        >
          <GitBranch size={12} aria-hidden="true" />
        </span>
      )}
    </span>
  );
}

type Props = {
  card: SavedCopy;
  api: LibraryApi;
  boardCardId?: string;
  boardProjectId?: string;
  linkedVersion?: string;
  libraryMode?: boolean;
  createMode?: boolean;
  templateDraft?: boolean;
  parentTitle?: string;
  settingsContext?: CardSettingsContext;
  onClose: () => void;
  onApply?: (card: SavedCopy) => Promise<void>;
  onSaved: (card: SavedCopy) => Promise<void>;
};
export function SavedCardEditor({
  card,
  api,
  boardCardId,
  boardProjectId,
  linkedVersion,
  libraryMode = false,
  createMode = false,
  templateDraft = false,
  parentTitle,
  settingsContext,
  onClose,
  onApply,
  onSaved,
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [draft, setDraft] = useState(card),
    [source, setSource] = useState<SavedDetail | null>(null),
    [revision, setRevision] = useState(card.saved_source?.revision || 1),
    [loading, setLoading] = useState(!!card.saved_source),
    [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null),
    [dirty, setDirty] = useState(false),
    [revisionName, setRevisionName] = useState('');
  const [connection, setConnection] = useState(''),
    [parametersText, setParametersText] = useState(JSON.stringify(card.parameters || {}, null, 2)),
    [settingsVersion, setSettingsVersion] = useState(0);
  const dialog = useRef<HTMLElement>(null),
    returnFocus = useRef(document.activeElement as HTMLElement | null);
  const locked = pending || loading;
  async function loadSource() {
    if (!card.saved_source) return;
    setLoading(true);
    try {
      const item = (await api(
        '/saved-cards/' + encodeURIComponent(card.saved_source.saved_card_id),
      )) as SavedDetail;
      setSource(item);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }
  const loadSourceRef = useRef(loadSource);
  loadSourceRef.current = loadSource;
  useEffect(() => {
    const focusTarget = returnFocus.current;
    void loadSourceRef.current();
    dialog.current?.focus();
    return () => {
      focusTarget?.focus();
    };
  }, []);
  useEffect(() => {
    if (!loading)
      dialog.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [loading]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function close() {
    if (!locked && (!dirty || window.confirm(t('components.savedHistory.discard')))) onClose();
  }
  function change(patch: Partial<SavedCopy>) {
    setDraft((d) => ({...d, ...patch}));
    setDirty(true);
  }
  function readDraft(): SavedCopy {
    let parameters;
    try {
      parameters = JSON.parse(parametersText);
    } catch {
      throw new InterfaceError('components.layouts.invalidJson');
    }
    if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters))
      throw new InterfaceError('components.layouts.invalidJson');
    return {...draft, parameters};
  }
  let current = draft;
  try {
    current = readDraft();
  } catch {
    /* Display errors on submit while keeping text. */
  }
  const status = copyStatus(current, source || undefined),
    canRevise =
      !!source &&
      !source.archived &&
      !!draft.saved_source &&
      (status?.overridden || status?.outdated);
  const selected = source?.revisions?.find((item) => item.revision === revision);
  async function perform(action: 'apply' | 'new' | 'revision' | 'restore') {
    if (locked) return;
    setError(null);
    try {
      const next = readDraft();
      if (!next.title.trim()) throw new InterfaceError('components.savedHistory.titleRequired');
      const invalid = dialog.current?.querySelector<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >('input:invalid, select:invalid, textarea:invalid');
      if (invalid) {
        invalid.reportValidity();
        return;
      }
      const stale =
        !!source &&
        (next.saved_source?.revision !== source.revision ||
          card.saved_source?.revision !== source.revision);
      if (
        action === 'revision' &&
        stale &&
        !window.confirm(t('components.savedHistory.confirmOlder'))
      )
        return;
      if (action === 'restore' && !window.confirm(t('components.savedHistory.confirmRestore')))
        return;
      setPending(true);
      if (action === 'apply') {
        await onApply?.(next);
        onClose();
        return;
      }
      if (action === 'restore') {
        await api('/saved-cards/' + source!.id + '/revisions/' + revision + '/restore', 'POST', {
          base_revision: source!.revision,
        });
        await onSaved(next);
        onClose();
        return;
      }
      const body = {
        card: cardContent(next),
        ...(action === 'revision' && revisionName.trim()
          ? {revision_name: revisionName.trim()}
          : {}),
        ...(boardCardId ? {card_id: boardCardId, base_card_version: card.edit_version} : {}),
        ...(boardProjectId ? {project_id: boardProjectId, expected_version: linkedVersion} : {}),
        include_connection: connection === 'include' || (libraryMode && action === 'revision'),
        ...(templateDraft ? {parent_title: parentTitle} : {}),
      };
      const result = (await api(
        action === 'new' ? '/saved-cards/drafts' : '/saved-cards/' + source!.id,
        action === 'new' ? 'POST' : 'PUT',
        action === 'new'
          ? body
          : {
              ...body,
              base_revision: source!.revision,
              source_revision: next.saved_source!.revision,
              allow_stale: stale,
            },
      )) as SavedDetail;
      await onSaved({...next, saved_source: {saved_card_id: result.id, revision: result.revision}});
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return createPortal(
    <div className="overlay">
      <section
        ref={dialog}
        className="modal wide saved-editor"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label={t(
          createMode ? 'components.savedCards.createHeading' : 'components.savedHistory.editor',
        )}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
          if (e.key === 'Tab') {
            const items = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary',
              ),
            );
            if (e.shiftKey && document.activeElement === items[0]) {
              e.preventDefault();
              items.at(-1)?.focus();
            } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
              e.preventDefault();
              items[0]?.focus();
            }
          }
        }}
      >
        <div className="modal-heading">
          <div>
            <h2>
              {t(
                createMode
                  ? 'components.savedCards.createHeading'
                  : 'components.savedHistory.editor',
              )}
            </h2>
            {!createMode && <p className="muted">{card.title}</p>}
          </div>
          <button
            type="button"
            className="icon"
            aria-label={t('common.closeDialog')}
            disabled={locked}
            onClick={close}
          >
            <X />
          </button>
        </div>
        {!createMode && (
          <p className="muted">
            {t(
              templateDraft
                ? 'components.savedHistory.immediate'
                : 'components.savedHistory.independent',
            )}
          </p>
        )}
        {!!error && (
          <div role="alert" className="alert">
            {interfaceError(error)}
            <button
              type="button"
              disabled={locked || !card.saved_source}
              onClick={() => void loadSource()}
            >
              {t('components.savedHistory.refresh')}
            </button>
          </div>
        )}
        <fieldset disabled={locked}>
          {source ? (
            <div className="saved-history-source">
              <strong>{source.card.title}</strong> <SavedIndicators status={status} />
              <p className="muted">
                {t('components.savedHistory.linked', {
                  number: formatNumber(draft.saved_source?.revision || 1),
                  latest: formatNumber(source.revision),
                })}
              </p>
              {source.archived && <p>{t('components.savedHistory.archivedHelp')}</p>}
              <div className="saved-revision-controls">
                <label>
                  {t('components.savedHistory.revision')}
                  <select value={revision} onChange={(e) => setRevision(Number(e.target.value))}>
                    {[...(source.revisions || [])].reverse().map((item) => (
                      <option key={item.revision} value={item.revision}>
                        {item.name ||
                          t(
                            item.revision === source.revision
                              ? 'components.savedHistory.latestRevision'
                              : 'components.layouts.revisionNumber',
                            {number: formatNumber(item.revision)},
                          )}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={!selected}
                  onClick={() => {
                    if (
                      !selected ||
                      (dirty && !window.confirm(t('components.savedHistory.replaceDraft')))
                    )
                      return;
                    const next = {
                      ...draft,
                      ...selected.card,
                      id: card.id,
                      parent_id: card.parent_id,
                      saved_source: {saved_card_id: source.id, revision},
                    };
                    setDraft(next);
                    setParametersText(JSON.stringify(next.parameters || {}, null, 2));
                    setSettingsVersion((value) => value + 1);
                    setDirty(true);
                  }}
                >
                  {t('components.savedHistory.load')}
                </button>
                {libraryMode && revision !== source.revision && (
                  <button
                    type="button"
                    disabled={source.archived}
                    onClick={() => void perform('restore')}
                  >
                    {t('components.savedHistory.restoreRevision')}
                  </button>
                )}
              </div>
            </div>
          ) : (
            !loading &&
            !createMode && <p className="muted">{t('components.savedHistory.unlinked')}</p>
          )}
          {!createMode && source && !source.archived && (
            <label>
              {t('components.savedHistory.revisionName')}
              <input
                maxLength={120}
                value={revisionName}
                onChange={(e) => {
                  setRevisionName(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
          )}
          <label>
            {t('components.layouts.cardTitle')}
            <input
              required
              maxLength={120}
              value={draft.title}
              onChange={(e) => change({title: e.target.value})}
            />
          </label>
          <SavedCardSettings
            key={settingsVersion}
            draft={draft}
            change={change}
            context={settingsContext}
            parametersText={parametersText}
            setParametersText={(value) => {
              setParametersText(value);
              setDirty(true);
            }}
          />
          <small className="muted">{t('components.variables.hint')}</small>
          {boardCardId && (
            <PromptVariables
              labels={variableLabels([draft])}
              prompt={draft.prompt}
              values={draft.prompt_values}
              change={(prompt_values) => change({prompt_values})}
            />
          )}
          {draft.parent_id && (
            <label>
              {t('cardOptions.saveConnection')}
              <select
                aria-label={t('cardOptions.saveConnection')}
                value={connection}
                onChange={(e) => setConnection(e.target.value)}
              >
                <option value="">{t('cardOptions.chooseSave')}</option>
                <option value="include">{t('cardOptions.connectionMetadata')}</option>
                <option value="omit">{t('cardOptions.withoutConnection')}</option>
              </select>
              <span className="muted">{t('components.savedHistory.preserveConnection')}</span>
            </label>
          )}
          <div className="form-actions saved-editor-actions">
            <button type="button" onClick={close}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={!!draft.parent_id && !connection}
              onClick={() => void perform('new')}
            >
              {t('components.savedHistory.saveNew')}
            </button>
            {!createMode && (
              <button
                type="button"
                disabled={!canRevise || (!!draft.parent_id && !connection)}
                onClick={() => void perform('revision')}
              >
                {t('components.savedHistory.saveRevision')}
              </button>
            )}
            {onApply && (
              <button type="button" className="primary" onClick={() => void perform('apply')}>
                {t('components.savedHistory.apply')}
              </button>
            )}
          </div>
        </fieldset>
      </section>
    </div>,
    document.body,
  );
}
