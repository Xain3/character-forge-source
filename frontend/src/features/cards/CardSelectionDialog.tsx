import {PromptVariables} from './PromptVariables';
import {variableLabels} from './promptVariables';
import {ModelContext} from '../../shared/modelChoices';
import {useContext, useState, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber} from '../../i18n/i18n';
import {CardPicker} from '../../shared/CardPicker';
import {trapDialogTab, useDialogFocus} from '../../shared/dialogFocus';
import type {Project} from '../../workspace/workspaceTypes';
import {cardPickerItem} from './cardPickerItem';
import type {SavedCopy, SavedDetail} from './savedCards';

export type CardProject = Pick<Project, 'id' | 'cards' | 'linked_version'> &
  Partial<Pick<Project, 'runs' | 'assets'>> & {variant?: {mode: string}};

type Source =
  | {kind: 'character'; project: CardProject; destination: 'draft' | 'library'}
  | {kind: 'saved'; cards: SavedDetail[]; destination: 'draft'}
  | {kind: 'template'; cards: SavedCopy[]; destination: 'character' | 'library'};

type Props = {
  source: Source;
  children?: ReactNode;
  workflows: {id: string; name: string}[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (selection: {
    ids: string[];
    prompt_values?: Record<string, string>;
    revisions: Record<string, number>;
    includeConnections: boolean;
  }) => void;
};

export function CardSelectionDialog({
  source,
  children,
  workflows,
  busy,
  onCancel,
  onConfirm,
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const context = useContext(ModelContext);
  const applying = source.destination === 'character';
  const library = source.destination === 'library';
  const [picked, setPicked] = useState<string[]>(() =>
    applying ? source.cards.map((card) => card.id) : [],
  );
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const [includeConnections, setIncludeConnections] = useState(false);
  const saved = source.kind === 'saved' ? source.cards.filter((item) => !item.archived) : [];
  const project = source.kind === 'character' ? source.project : undefined;
  const cards = source.kind === 'template' ? source.cards : (project?.cards ?? []);
  const [values, setValues] = useState<Record<string, string>>({});
  const labels = applying ? variableLabels(cards.filter((card) => picked.includes(card.id))) : [];
  const connected = cards.filter((card) => card.parent_id && picked.includes(card.id));
  const items =
    source.kind === 'saved'
      ? saved.map(({id, card}) => cardPickerItem({...card, id}, workflows, context))
      : cards.map((card) => cardPickerItem(card, workflows, context, project));
  const title = t(
    library
      ? source.kind === 'template'
        ? 'components.savedCards.addFromTemplate'
        : 'components.savedCards.addFromCharacter'
      : applying
        ? 'components.layouts.selectTemplateCards'
        : source.kind === 'saved'
          ? 'components.layouts.selectSaved'
          : 'components.layouts.selectCharacter',
  );
  const dialog = useDialogFocus(
    busy ? 'h3' : applying ? 'input[type="checkbox"]' : 'select, input[type="search"], button',
  );

  function revisionSelector(id: string) {
    if (!picked.includes(id)) return;
    const item = saved.find((entry) => entry.id === id);
    if (!item?.revisions?.length) return;
    return (
      <select
        aria-label={t('components.layouts.revisionFor', {title: item.card.title})}
        disabled={busy}
        value={revisions[id] ?? item.revision}
        onChange={(event) => setRevisions({...revisions, [id]: Number(event.target.value)})}
      >
        {[...item.revisions].reverse().map(({revision, name}) => (
          <option key={revision} value={revision}>
            {name || t('components.layouts.savedRevision', {number: formatNumber(revision)})}
          </option>
        ))}
      </select>
    );
  }

  return (
    <div className="overlay">
      <section
        ref={dialog}
        className="modal card-selection-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === 'Tab') trapDialogTab(event, dialog.current);
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (!busy) onCancel();
          }
        }}
      >
        <h3 tabIndex={-1}>{title}</h3>
        {children}
        <p aria-live="polite">
          {t('components.layouts.selectedCount', {
            count: picked.length,
            number: formatNumber(picked.length),
          })}
        </p>
        {items.length ? (
          <CardPicker
            label={t('components.layouts.filterCards')}
            selectionMode="multiple"
            cards={items}
            showFilters={false}
            selectedIds={picked}
            onChange={setPicked}
            disabled={busy}
            renderItemAccessory={source.kind === 'saved' ? revisionSelector : undefined}
          />
        ) : (
          <p>
            {t(
              source.kind === 'template'
                ? 'components.layouts.empty'
                : source.kind === 'saved'
                  ? 'components.layouts.noSavedCards'
                  : 'components.layouts.noCharacterCards',
            )}
          </p>
        )}
        {source.kind === 'character' && !library && (
          <p className="muted">{t('components.layouts.characterSaveNotice')}</p>
        )}
        {library && source.kind === 'character' && connected.length > 0 && (
          <label className="inline">
            <input
              type="checkbox"
              disabled={busy}
              checked={includeConnections}
              onChange={(event) => setIncludeConnections(event.target.checked)}
            />
            {t('components.savedCards.includeConnections')}
          </label>
        )}
        {!library &&
          connected.some((card) => card.parent_id && !picked.includes(card.parent_id)) && (
            <p role="alert">{t('components.layouts.omittedParent')}</p>
          )}
        <PromptVariables labels={labels} values={values} change={setValues} busy={busy} />
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !picked.length}
            onClick={() =>
              onConfirm({
                ids: picked,
                ...(labels.length ? {prompt_values: values} : {}),
                revisions,
                includeConnections: connected.length > 0 && includeConnections,
              })
            }
          >
            {t(
              library
                ? 'components.savedCards.addSelection'
                : applying
                  ? 'components.layouts.confirmApply'
                  : 'components.layouts.confirmAdd',
            )}
          </button>
        </div>
      </section>
    </div>
  );
}
