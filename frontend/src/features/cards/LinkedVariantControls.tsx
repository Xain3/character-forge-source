import {useEffect, useId, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {api} from '../../shared/api';
import {compactCharacterName} from '../projects/characterNames';
import {CharacterMarker, type Marker} from '../projects/CharacterMarker';
import {InterfaceError, interfaceError} from '../../i18n/i18n';
import type {Card, Project, ProjectSummary} from '../../workspace/workspaceTypes';
import '../../styles/linked-variants.css';

type State = {
  version: string;
  dependents: {id: string; name: string; marker?: Marker; trashed?: boolean}[];
  hidden: {cards: string[]; references: string[]};
};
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
  const [state, setState] = useState<State | null>(null);
  const [parent, setParent] = useState<Project | null>(null);
  const [error, setError] = useState<unknown>(null);
  const parentId = project.variant?.parent_id;
  useEffect(() => {
    let live = true;
    setState(null);
    setParent(null);
    setError(null);
    Promise.all([
      api('/projects/' + project.id + '/linked-state'),
      parentId ? api('/projects/' + parentId) : Promise.resolve(null),
    ])
      .then(([next, source]) => {
        if (live) {
          setState(next);
          setParent(source);
        }
      })
      .catch((reason) => {
        if (live) setError(reason);
      });
    return () => {
      live = false;
    };
  }, [project.id, project.linked_version, parentId]);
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
  const source = projects.find((item) => item.id === parentId) ?? parent;
  const sourceName = source
    ? compactCharacterName(source, projects)
    : t('workspace.variant.sourceUnavailable');
  function hiddenName(kind: 'cards' | 'references', id: string) {
    if (kind === 'cards')
      return (
        parent?.cards.find((item) => (item.linked?.origin_id || item.id) === id)?.title ||
        t('workspace.variant.hiddenCard')
      );
    return (
      parent?.assets.find((item) => item.id === id)?.name || t('workspace.variant.hiddenReference')
    );
  }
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
      {error ? <p role="alert">{interfaceError(error)}</p> : null}
      {state &&
        (['cards', 'references'] as const).map((kind) =>
          state.hidden[kind].length ? (
            <div key={kind}>
              <p>
                {t(
                  kind === 'cards'
                    ? 'workspace.variant.hiddenCards'
                    : 'workspace.variant.hiddenReferences',
                )}
              </p>
              <ul>
                {state.hidden[kind].map((id) => (
                  <li key={id}>
                    {hiddenName(kind, id)}{' '}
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
                      {t('workspace.variant.restoreItem', {name: hiddenName(kind, id)})}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null,
        )}
      {state?.dependents.length ? (
        <p>
          {t('workspace.variant.dependents', {
            names: state.dependents.map((item) => item.name).join(', '),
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
  const [dependents, setDependents] = useState<State['dependents']>([]);
  const markerIdPrefix = useId();
  const hasLinkedChildren = projects.some(
    (item) =>
      (item.id === project.id && !!item.linked_children) ||
      (item.variant?.mode === 'linked' && item.variant.parent_id === project.id),
  );
  useEffect(() => {
    let live = true;
    if (!hasLinkedChildren) {
      setDependents([]);
      return () => {
        live = false;
      };
    }
    api('/projects/' + project.id + '/linked-dependents')
      .then((result) => {
        if (live) setDependents(Array.isArray(result?.dependents) ? result.dependents : []);
      })
      .catch(() => {
        if (live) setDependents([]);
      });
    return () => {
      live = false;
    };
  }, [project.id, project.linked_version, hasLinkedChildren]);
  if (!dependents.length) return null;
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
