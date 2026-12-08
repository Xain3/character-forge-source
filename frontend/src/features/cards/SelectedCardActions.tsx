import React, {useEffect, useRef, useState} from 'react';
import {
  Bookmark,
  ChevronDown,
  Download,
  Layers,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {formatList, formatNumber, interfaceError} from '../../i18n/i18n';
import type {SavedLink} from './savedCards';
import '../../styles/selected-card-actions.css';
import '../../styles/menu.css';

type Props = {
  selected: string[];
  cards: ({id: string; title: string; parent_id: string | null} & SavedLink)[];
  busy: boolean;
  linked?: boolean;
  linkedVersion?: string;
  onTag: (tag: string, version?: string) => Promise<void>;
  onDelete: (version?: string) => Promise<void>;
  onSaveCards: (
    includeConnection: boolean,
    decisions: SaveDecision[],
    version?: string,
  ) => Promise<void>;
  onSaveTemplate: (
    name: string,
    parentPolicy: 'include' | 'disconnect' | 'require_selected',
    version?: string,
  ) => Promise<void>;
  onDownload?: (restoreFocus: () => void) => void;
  onDownloadAs?: (restoreFocus: () => void) => void;
  onEditExportOptions?: (restoreFocus: () => void) => void;
  onResetExportOptions?: (restoreFocus: () => void) => void;
};

type Dialog = 'tag' | 'delete' | 'save' | 'template';
type SaveAction = 'new' | 'revision' | 'skip' | '';
export type SaveDecision = {
  card_id: string;
  action: SaveAction;
  base_card_version: string;
  source: {saved_card_id: string; revision: number} | null;
  latest_revision: number | null;
  source_archived: boolean;
  allow_stale: boolean;
};
export function SelectedCardActions({
  selected,
  cards,
  busy,
  linked = false,
  linkedVersion,
  onTag,
  onDelete,
  onSaveCards,
  onSaveTemplate,
  onDownload,
  onDownloadAs,
  onEditExportOptions,
  onResetExportOptions,
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [open, setOpen] = useState(false),
    [dialog, setDialog] = useState<Dialog | null>(null);
  const [tag, setTag] = useState(''),
    [name, setName] = useState(''),
    [parentPolicy, setParentPolicy] = useState<'' | 'include' | 'disconnect'>(''),
    [connection, setConnection] = useState<'include' | 'omit' | ''>(''),
    [pending, setPending] = useState(false),
    [error, setError] = useState<{value: unknown} | null>(null);
  const [saveCards, setSaveCards] = useState<typeof cards>([]),
    [decisions, setDecisions] = useState<SaveDecision[]>([]);
  const menu = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    reviewVersion = useRef<string | undefined>(undefined);
  const selectedCards = cards.filter((card) => selected.includes(card.id));
  const externalParents = selectedCards.filter(
    (card) => card.parent_id && !selected.includes(card.parent_id),
  );
  useEffect(() => {
    if (!open) return;
    function dismiss(event: MouseEvent) {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  useEffect(() => {
    if (!selected.length) setOpen(false);
  }, [selected.length]);
  async function submit() {
    setError(null);
    setPending(true);
    try {
      const versionArgs: [string | undefined] | [] = linked ? [reviewVersion.current] : [];
      if (dialog === 'tag') await onTag(tag.trim(), ...versionArgs);
      else if (dialog === 'delete') await onDelete(...versionArgs);
      else if (dialog === 'save')
        await onSaveCards(connection === 'include', decisions, ...versionArgs);
      else if (dialog === 'template')
        await onSaveTemplate(
          name.trim(),
          externalParents.length ? parentPolicy || 'require_selected' : 'require_selected',
          ...versionArgs,
        );
      setDialog(null);
      setTag('');
      setName('');
    } catch (e) {
      setError({value: e});
    } finally {
      setPending(false);
    }
  }
  function showDialog(next: Dialog) {
    reviewVersion.current = linked ? linkedVersion : undefined;
    setOpen(false);
    setError(null);
    setName('');
    setParentPolicy('');
    setConnection('');
    if (next === 'save') {
      const snapshot = cards.filter((card) => selected.includes(card.id));
      setSaveCards(snapshot);
      const sourceCounts = new Map<string, number>();
      for (const card of snapshot)
        if (card.saved_source)
          sourceCounts.set(
            card.saved_source.saved_card_id,
            (sourceCounts.get(card.saved_source.saved_card_id) || 0) + 1,
          );
      setDecisions(
        snapshot.map((card) => {
          const source = card.saved_source || null,
            status = card.saved_status;
          const needsReview =
            !!source &&
            (!status ||
              status.missing ||
              status.archived ||
              status.outdated ||
              (sourceCounts.get(source.saved_card_id) || 0) > 1);
          return {
            card_id: card.id,
            action: !source ? 'new' : needsReview ? '' : status?.overridden ? 'revision' : 'skip',
            base_card_version: card.edit_version || '',
            source,
            latest_revision: status?.latest_revision ?? null,
            source_archived: !!status?.archived,
            allow_stale: false,
          };
        }),
      );
    }
    setDialog(next);
  }
  const title = t(
    dialog === 'tag'
      ? 'selectedActions.tagTitle'
      : dialog === 'delete'
        ? 'selectedActions.deleteTitle'
        : dialog === 'save'
          ? 'selectedActions.save'
          : 'selectedActions.templateTitle',
  );
  const submitLabel = t(
    dialog === 'tag'
      ? 'selectedActions.addTag'
      : dialog === 'delete'
        ? 'selectedActions.deleteCards'
        : dialog === 'save'
          ? 'selectedActions.save'
          : 'selectedActions.saveTemplate',
  );
  const revisionSources = decisions
    .filter((item) => item.action === 'revision')
    .map((item) => item.source?.saved_card_id);
  const duplicateRevisions = new Set(revisionSources).size !== revisionSources.length;
  const connectionRequired = decisions.some(
    (item) =>
      item.action !== 'skip' &&
      saveCards.some((card) => card.id === item.card_id && !!card.parent_id),
  );
  const invalid =
    (dialog === 'tag' && !tag.trim()) ||
    (dialog === 'template' && (!name.trim() || (!!externalParents.length && !parentPolicy))) ||
    (dialog === 'save' &&
      ((connectionRequired && !connection) ||
        decisions.some(
          (item) =>
            !item.action ||
            (item.action === 'revision' &&
              item.source?.revision !== item.latest_revision &&
              !item.allow_stale),
        ) ||
        duplicateRevisions));
  return (
    <>
      <div className="selected-actions" ref={menu}>
        <button
          ref={trigger}
          type="button"
          className="secondary selected-actions-trigger"
          aria-label={t('selectedActions.actions')}
          aria-expanded={open}
          aria-haspopup="menu"
          disabled={busy || !selected.length}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={16} />
        </button>
        {open && (
          <div className="selected-actions-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => showDialog('tag')}>
              <Tag size={15} />
              {t('selectedActions.addTag')}
            </button>
            <>
              <button type="button" role="menuitem" onClick={() => showDialog('template')}>
                <Layers size={15} />
                {t('selectedActions.templateTitle')}
              </button>
              <button type="button" role="menuitem" onClick={() => showDialog('save')}>
                <Bookmark size={15} />
                {t('selectedActions.save')}
              </button>
              {onDownload && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onDownload(() => trigger.current?.focus());
                  }}
                >
                  <Download size={15} />
                  {t('selectedActions.downloadSelected')}
                </button>
              )}
              {onDownloadAs && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onDownloadAs(() => trigger.current?.focus());
                  }}
                >
                  <Download size={15} />
                  {t('selectedActions.downloadAs')}
                </button>
              )}
              {onEditExportOptions && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onEditExportOptions(() => trigger.current?.focus());
                  }}
                >
                  <SlidersHorizontal size={15} />
                  {t('selectedActions.setExportOptions')}
                </button>
              )}
              {onResetExportOptions && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onResetExportOptions(() => trigger.current?.focus());
                  }}
                >
                  <RotateCcw size={15} />
                  {t('selectedActions.resetExportOptions')}
                </button>
              )}
              <button
                type="button"
                className="menu-danger"
                role="menuitem"
                onClick={() => showDialog('delete')}
              >
                <Trash2 size={15} />
                {t('selectedActions.deleteSelected')}
              </button>
            </>
          </div>
        )}
      </div>
      {dialog && (
        <div className="overlay">
          <section
            className={dialog === 'save' ? 'modal batch-save-dialog' : 'modal'}
            role="dialog"
            aria-modal="true"
            aria-labelledby="selected-actions-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !pending) setDialog(null);
            }}
          >
            <div className="modal-heading">
              <h2 id="selected-actions-title">{title}</h2>
              <button
                type="button"
                className="icon"
                aria-label={t('common.closeDialog')}
                disabled={pending}
                onClick={() => setDialog(null)}
              >
                <X />
              </button>
            </div>
            <p>
              {t(
                dialog === 'tag'
                  ? 'components.selectedActions.tagDescription'
                  : dialog === 'delete'
                    ? 'components.selectedActions.deleteDescription'
                    : dialog === 'save'
                      ? 'selectedActions.reviewDescription'
                      : 'selectedActions.templateDescription',
                {count: selected.length, formattedCount: formatNumber(selected.length)},
              )}
            </p>
            {dialog === 'delete' && linked && <p>{t('selectedActions.linkedDeleteHelp')}</p>}
            {error && (
              <div role="alert" className="alert">
                {interfaceError(error.value, 'selectedActions.updateFailed')}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              {dialog === 'tag' && (
                <label>
                  {t('selectedActions.tag')}
                  <input
                    autoFocus
                    required
                    maxLength={40}
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    placeholder={t('selectedActions.tagPlaceholder')}
                  />
                </label>
              )}
              {dialog === 'template' && (
                <>
                  <label>
                    {t('selectedActions.templateName')}
                    <input
                      autoFocus
                      required
                      maxLength={120}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t('selectedActions.templateName')}
                    />
                  </label>
                  {externalParents.length > 0 && (
                    <label>
                      {t('selectedActions.unselectedParents')}
                      <select
                        required
                        value={parentPolicy}
                        onChange={(e) =>
                          setParentPolicy(e.target.value as '' | 'include' | 'disconnect')
                        }
                      >
                        <option value="">{t('selectedActions.chooseParents')}</option>
                        <option value="include">{t('selectedActions.includeParents')}</option>
                        <option value="disconnect">{t('selectedActions.disconnectParents')}</option>
                      </select>
                      <span className="muted">
                        {t('selectedActions.parentsOf', {
                          titles: formatList(externalParents.map((card) => card.title)),
                        })}
                      </span>
                    </label>
                  )}
                </>
              )}
              {dialog === 'save' && (
                <>
                  <p>
                    {t('selectedActions.reviewSummary', {
                      newCount: formatNumber(
                        decisions.filter((item) => item.action === 'new').length,
                      ),
                      revisionCount: formatNumber(
                        decisions.filter((item) => item.action === 'revision').length,
                      ),
                      skipCount: formatNumber(
                        decisions.filter((item) => item.action === 'skip').length,
                      ),
                      reviewCount: formatNumber(decisions.filter((item) => !item.action).length),
                    })}
                  </p>
                  {saveCards.map((card) => {
                    const item = decisions.find((value) => value.card_id === card.id)!;
                    const status = card.saved_status;
                    const set = (changes: Partial<SaveDecision>) =>
                      setDecisions((current) =>
                        current.map((value) =>
                          value.card_id === card.id ? {...value, ...changes} : value,
                        ),
                      );
                    return (
                      <div key={card.id} className="batch-save-row">
                        <fieldset
                          aria-label={t('selectedActions.reviewAction', {title: card.title})}
                        >
                          <legend>{card.title}</legend>
                          <div className="batch-save-options">
                            <label>
                              <input
                                type="radio"
                                name={'save-action-' + card.id}
                                checked={item.action === 'new'}
                                onChange={() => set({action: 'new', allow_stale: false})}
                              />
                              {t('selectedActions.saveNew')}
                            </label>
                            <label>
                              <input
                                type="radio"
                                name={'save-action-' + card.id}
                                checked={item.action === 'revision'}
                                disabled={
                                  !item.source ||
                                  !status ||
                                  !!status.archived ||
                                  !!status.missing ||
                                  (!status.overridden && !status.outdated)
                                }
                                onChange={() => set({action: 'revision', allow_stale: false})}
                              />
                              {t('selectedActions.saveRevision')}
                            </label>
                            <label>
                              <input
                                type="radio"
                                name={'save-action-' + card.id}
                                checked={item.action === 'skip'}
                                onChange={() => set({action: 'skip', allow_stale: false})}
                              />
                              {t('selectedActions.skipCard')}
                            </label>
                          </div>
                        </fieldset>
                        {!item.source && <small>{t('selectedActions.noSource')}</small>}
                        {item.source &&
                          status &&
                          !status.archived &&
                          !status.missing &&
                          !status.overridden &&
                          !status.outdated && <small>{t('selectedActions.noChanges')}</small>}
                        {item.source &&
                          decisions.filter(
                            (value) => value.source?.saved_card_id === item.source?.saved_card_id,
                          ).length > 1 && <small>{t('selectedActions.sharedSource')}</small>}
                        {item.source && (
                          <small>
                            {status?.missing
                              ? t('selectedActions.sourceMissing')
                              : status?.archived
                                ? t('selectedActions.sourceArchived')
                                : t('selectedActions.sourceRevisions', {
                                    source: formatNumber(item.source.revision),
                                    latest: formatNumber(
                                      item.latest_revision || item.source.revision,
                                    ),
                                  })}
                          </small>
                        )}
                        {item.action === 'revision' &&
                          item.source?.revision !== item.latest_revision && (
                            <label>
                              <input
                                type="checkbox"
                                checked={item.allow_stale}
                                onChange={(event) => set({allow_stale: event.target.checked})}
                              />
                              {t('selectedActions.confirmStale')}
                            </label>
                          )}
                      </div>
                    );
                  })}
                  {duplicateRevisions && (
                    <p role="alert">{t('selectedActions.duplicateRevisions')}</p>
                  )}
                  {connectionRequired && (
                    <label>
                      {t('selectedActions.saveConnections')}
                      <select
                        required
                        value={connection}
                        onChange={(e) => setConnection(e.target.value as '' | 'include' | 'omit')}
                      >
                        <option value="">{t('cardOptions.chooseSave')}</option>
                        <option value="include">{t('selectedActions.connectionsMetadata')}</option>
                        <option value="omit">{t('selectedActions.withoutConnections')}</option>
                      </select>
                      <span className="muted">{t('cardOptions.connectionExplanation')}</span>
                    </label>
                  )}
                </>
              )}
              <div className="form-actions">
                <button type="button" disabled={pending} onClick={() => setDialog(null)}>
                  {t('common.cancel')}
                </button>
                <button
                  className={dialog === 'delete' ? 'danger' : 'primary'}
                  disabled={pending || busy || invalid}
                >
                  {submitLabel}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
