import {useId, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {api} from '../../shared/api';
import {compactCharacterName} from '../projects/characterNames';
import {CharacterMarker} from '../projects/CharacterMarker';
import {InterfaceError} from '../../i18n/i18n';
import type {Card, Project, ProjectSummary} from '../../workspace/workspaceTypes';
import '../../styles/linked-variants.css';

type Props = {
  project: Project;
  projects: ProjectSummary[];
  busy: boolean;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  refresh: (id?: string) => Promise<void>;
  saveBeforeNavigation: () => Promise<string | undefined>;
};

export function LinkedVariantControls({
  project,
  projects,
  busy,
  act,
  refresh,
  saveBeforeNavigation,
}: Props) {
  const {t} = useTranslation();
  const hidden = project.linked_hidden;
  const parentId = project.variant?.parent_id;
  async function mutate(path: string, extra: Record<string, unknown>, confirm?: string) {
    await act(async () => {
      const expectedVersion = (await saveBeforeNavigation()) ?? project.linked_version;
      if (!expectedVersion) throw new InterfaceError('workspace.variant.versionUnavailable');
      if (confirm && !window.confirm(confirm)) return;
      await api('/projects/' + project.id + path, 'POST', {
        expected_version: expectedVersion,
        ...extra,
      });
      await refresh(project.id);
    });
  }
  const source = projects.find((item) => item.id === parentId);
  const sourceName = source
    ? compactCharacterName(source, projects)
    : t('workspace.variant.sourceUnavailable');
  return (
    <section className="linked-variant-controls" aria-label={t('workspace.variant.controls')}>
      <CharacterMarker marker={source?.marker} />{' '}
      <strong title={source?.name}>{t('workspace.variant.linkedTo', {name: sourceName})}</strong>
      {['description', 'personality', 'instructions'].map((field) => {
        const mode = project.linked_fields?.[field];
        const status = mode?.owner === project.id ? mode.mode : 'inherited';
        const label = t('workspace.profile.' + field);
        return (
          <div key={field}>
            <p>
              {t('workspace.variant.projectFieldStatus', {
                field: label,
                status: t('workspace.variant.status.' + status),
              })}
            </p>
            <div className="linked-actions">
              <button
                type="button"
                aria-label={t('workspace.variant.freezeProjectField', {field: label})}
                disabled={busy || status === 'frozen'}
                onClick={() => void mutate('/linked-fields/' + field, {action: 'freeze'})}
              >
                {t('workspace.variant.freeze')}
              </button>
              <button
                type="button"
                aria-label={t('workspace.variant.resetProjectField', {field: label})}
                disabled={busy || status === 'inherited'}
                onClick={() => void mutate('/linked-fields/' + field, {action: 'reset'})}
              >
                {t('workspace.variant.reset')}
              </button>
            </div>
          </div>
        );
      })}
      <div className="linked-actions">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void mutate(
              '/linked-overrides/clear',
              {confirmed: true},
              t('workspace.variant.clearConfirm'),
            )
          }
        >
          {t('workspace.variant.clearOverrides')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void mutate('/detach-linked', {}, t('workspace.variant.detachConfirm'))}
        >
          {t('workspace.variant.detachCharacter')}
        </button>
      </div>
      {hidden &&
        (['cards', 'references'] as const).map((kind) =>
          hidden[kind].length ? (
            <div key={kind}>
              <p>
                {t(
                  kind === 'cards'
                    ? 'workspace.variant.hiddenCards'
                    : 'workspace.variant.hiddenReferences',
                )}
              </p>
              <ul>
                {hidden[kind].map(({id, name}) => {
                  const label =
                    name ||
                    t(
                      kind === 'cards'
                        ? 'workspace.variant.hiddenCard'
                        : 'workspace.variant.hiddenReference',
                    );
                  return (
                    <li key={id}>
                      {label}{' '}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void mutate('/linked-items/' + kind + '/visibility', {
                            origin_id: id,
                            hidden: false,
                          })
                        }
                      >
                        {t('workspace.variant.restoreItem', {name: label})}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null,
        )}
      {project.linked_dependents?.length ? (
        <p>
          {t('workspace.variant.dependents', {
            names: project.linked_dependents.map((item) => item.name).join(', '),
          })}
        </p>
      ) : null}
    </section>
  );
}

const fields = [
  'title',
  'prompt',
  'prompt_values',
  'provider',
  'parameters',
  'workflow_id',
  'parent_id',
  'model_override',
  'tags',
  'export_options',
] as const;
export function LinkedCardControls({
  project,
  card,
  busy,
  act,
  refresh,
}: {
  project: Project;
  card: Card;
  busy: boolean;
  act: Props['act'];
  refresh: Props['refresh'];
}) {
  const {t} = useTranslation();
  const [field, setField] = useState<(typeof fields)[number]>('prompt');
  const status = card.linked?.provenance.fields?.[field];
  const mode = status?.owner === project.id ? status.mode : 'inherited';
  async function action(path: string, body: Record<string, unknown>, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return;
    await act(async () => {
      await api('/projects/' + project.id + path, 'POST', {
        expected_version: project.linked_version,
        ...body,
      });
      await refresh(project.id);
    });
  }
  return (
    <details className="linked-card-controls">
      <summary>
        {t(
          card.linked?.inherited
            ? 'workspace.variant.inheritedCard'
            : 'workspace.variant.localCard',
        )}
      </summary>
      {card.linked?.inherited && (
        <>
          <label>
            {t('workspace.variant.cardField')}{' '}
            <select value={field} onChange={(e) => setField(e.target.value as typeof field)}>
              {fields.map((key) => (
                <option key={key} value={key}>
                  {t('workspace.variant.fields.' + key)}
                </option>
              ))}
            </select>
          </label>
          <p>
            {t('workspace.variant.fieldStatus', {status: t('workspace.variant.status.' + mode)})}
          </p>
          <div className="linked-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action('/linked-cards/' + card.id + '/fields/' + field, {action: 'freeze'})
              }
            >
              {t('workspace.variant.freezeField')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action('/linked-cards/' + card.id + '/fields/' + field, {action: 'reset'})
              }
            >
              {t('workspace.variant.resetField')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action('/linked-items/cards/visibility', {
                  origin_id: card.linked?.origin_id,
                  hidden: true,
                })
              }
            >
              {t('workspace.variant.hideCard')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action(
                  '/linked-cards/' + card.id + '/detach',
                  {},
                  t('workspace.variant.detachCardConfirm'),
                )
              }
            >
              {t('workspace.variant.detachCard')}
            </button>
          </div>
        </>
      )}
    </details>
  );
}

export function LinkedDependents({
  project,
  projects,
  busy,
  onOpen,
}: {
  project: Project;
  projects: ProjectSummary[];
  busy: boolean;
  onOpen: (id: string) => void;
}) {
  const {t} = useTranslation();
  const dependents = project.linked_dependents;
  const markerIdPrefix = useId();
  if (!dependents?.length) return null;
  const activeById = new Map(projects.map((item) => [item.id, item]));
  return (
    <section
      className="linked-variant-controls"
      aria-label={t('workspace.variant.dependencyHeading')}
    >
      <strong>{t('workspace.variant.dependencyHeading')}</strong>
      <p>{t('workspace.variant.sourceProtected')}</p>
      <ul>
        {dependents.map((dependent) => {
          const item = dependent.trashed ? dependent : (activeById.get(dependent.id) ?? dependent);
          return (
            <li key={item.id}>
              <CharacterMarker id={markerIdPrefix + item.id} marker={item.marker} /> {item.name}
              {dependent.trashed ? (
                ' ' + t('workspace.variant.inTrash')
              ) : (
                <button
                  type="button"
                  title={item.name}
                  aria-describedby={item.marker ? markerIdPrefix + item.id : undefined}
                  disabled={busy}
                  onClick={() => onOpen(item.id)}
                >
                  {t('workspace.variant.openDependent', {
                    name: compactCharacterName(item, projects),
                  })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
