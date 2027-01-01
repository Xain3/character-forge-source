import React, {useContext, useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError, InterfaceError} from '../../i18n/i18n';
import {PromptField} from '../../shared/PromptField';
import {CustomProviderOptions} from '../../shared/CustomProviderOptions';
import {ModelContext} from '../../shared/modelChoices';
import type {LibraryApi} from './savedCards';
import type {ImageExportOptions} from '../assets/imageExport';
import '../../styles/primitive-presets.css';
import '../../styles/primitive-reset.css';

export type PrimitivePresetContent = {
  title: string;
  prompt: string;
  provider?: string | null;
  model_override?: string | null;
  workflow_id?: string | null;
  parameters?: Record<string, unknown> | null;
  tags?: string[] | null;
  export_options?: ImageExportOptions | null;
};
export type PrimitivePreset = {
  id: string;
  builtin: boolean;
  archived: boolean;
  purged?: boolean;
  edit_version?: string;
  catalog_hash?: string | null;
  catalog_writable?: boolean;
  revision: number;
  preset: PrimitivePresetContent;
  revisions: {revision: number; name?: string | null; preset: PrimitivePresetContent}[];
};
type ResetDraft = {
  id: number;
  kind:
    | 'title'
    | 'prompt'
    | 'provider'
    | 'model_override'
    | 'workflow_id'
    | 'tags'
    | 'export_options'
    | 'parameter';
  parameter: string;
  reason: string;
  action: 'inherit' | 'replace';
  value: string;
};
type Draft = {
  id?: string;
  baseRevision?: number;
  builtin?: boolean;
  catalogHash?: string | null;
  content: PrimitivePresetContent;
  parameters: string;
  tags: string;
  exportOptions: string;
  resets: ResetDraft[];
  original: string;
};
const snapshot = (
  content: PrimitivePresetContent,
  parameters: string,
  tags: string,
  exportOptions: string,
  resets: ResetDraft[],
) => JSON.stringify({content, parameters, tags, exportOptions, resets});

export function PrimitivePresets({
  api,
  onDirtyChange,
  onChanged,
  onBack,
  workflows = [],
  developerMode = false,
}: {
  api: LibraryApi;
  onDirtyChange: (dirty: boolean) => void;
  onChanged: () => Promise<void>;
  onBack: () => void;
  workflows?: {id: string; name: string}[];
  developerMode?: boolean;
}) {
  const {t} = useTranslation();
  const {providers} = useContext(ModelContext);
  const nextResetId = useRef(0);
  const [items, setItems] = useState<PrimitivePreset[]>([]),
    [loaded, setLoaded] = useState(false),
    [includeArchived, setIncludeArchived] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null),
    [revisions, setRevisions] = useState<Record<string, number>>({}),
    [error, setError] = useState<unknown>(null),
    [pending, setPending] = useState(false);
  const dirty =
    !!draft &&
    snapshot(draft.content, draft.parameters, draft.tags, draft.exportOptions, draft.resets) !==
      draft.original;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  async function load() {
    const result = (await api('/primitive-presets?include_archived=true')) as PrimitivePreset[];
    setItems(result);
    setLoaded(true);
  }
  useEffect(() => {
    let active = true;
    (api('/primitive-presets?include_archived=true') as Promise<PrimitivePreset[]>)
      .then((result) => {
        if (active) {
          setItems(result);
          setLoaded(true);
        }
      })
      .catch((e: unknown) => {
        if (active) setError(e);
      });
    return () => {
      active = false;
    };
  }, [api]);
  function begin(content: PrimitivePresetContent, item?: PrimitivePreset) {
    const copy = structuredClone(content),
      parameters = copy.parameters == null ? '' : JSON.stringify(copy.parameters, null, 2),
      tags = (copy.tags || []).join('\n'),
      exportOptions =
        copy.export_options == null ? '' : JSON.stringify(copy.export_options, null, 2),
      resets: ResetDraft[] = [];
    setDraft({
      id: item?.id,
      baseRevision: item?.revision,
      builtin: item?.builtin,
      catalogHash: item?.catalog_hash,
      content: copy,
      parameters,
      tags,
      exportOptions,
      resets,
      original: snapshot(copy, parameters, tags, exportOptions, resets),
    });
    setError(null);
  }
  function cancel() {
    if (dirty && !window.confirm(t('components.primitivePresets.discard'))) return;
    setDraft(null);
    setError(null);
  }
  function setOptional(key: 'provider' | 'model_override' | 'workflow_id', value: string) {
    setDraft((current) => {
      if (!current) return current;
      const content = {...current.content};
      if (value) Object.assign(content, {[key]: value});
      else delete content[key];
      if (key === 'workflow_id' && value && !content.provider) content.provider = 'comfyui';
      return {...current, content};
    });
  }
  async function save() {
    if (!draft) return;
    if (!draft.content.title.trim() || !draft.content.prompt.trim()) {
      setError(new InterfaceError('components.primitivePresets.required'));
      return;
    }
    if (
      draft.content.workflow_id &&
      draft.content.provider &&
      draft.content.provider !== 'comfyui'
    ) {
      setError(new InterfaceError('components.primitivePresets.workflowProvider'));
      return;
    }
    const content = {...draft.content};
    try {
      if (draft.parameters.trim()) {
        const parsed: unknown = JSON.parse(draft.parameters);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        content.parameters = parsed as Record<string, unknown>;
      } else if (draft.parameters !== JSON.parse(draft.original).parameters)
        delete content.parameters;
    } catch {
      setError(new InterfaceError('components.primitivePresets.invalidParameters'));
      return;
    }
    try {
      const initial = JSON.parse(draft.original);
      if (draft.tags !== initial.tags) {
        if (draft.tags.trim())
          content.tags = draft.tags
            .split('\n')
            .map((tag) => tag.trim())
            .filter(Boolean);
        else delete content.tags;
      }
      if (draft.exportOptions !== initial.exportOptions) {
        if (draft.exportOptions.trim()) {
          const parsed: unknown = JSON.parse(draft.exportOptions);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
          content.export_options = parsed as ImageExportOptions;
        } else delete content.export_options;
      }
    } catch {
      setError(new InterfaceError('components.primitivePresets.invalidCardOptions'));
      return;
    }
    let reset_proposals: Record<string, unknown>[];
    try {
      reset_proposals = draft.resets.map((reset) => {
        const setting =
          reset.kind === 'parameter'
            ? 'parameter:' + reset.parameter.trim()
            : 'field:' + reset.kind;
        if (!reset.reason.trim() || (reset.kind === 'parameter' && !reset.parameter.trim()))
          throw new Error();
        const proposal: Record<string, unknown> = {
          setting,
          reason: reset.reason,
          action: reset.action,
        };
        if (reset.action === 'replace') {
          if (!reset.value.trim()) throw new Error();
          proposal.value = ['parameter', 'tags', 'export_options'].includes(reset.kind)
            ? JSON.parse(reset.value)
            : reset.value;
        }
        return proposal;
      });
      if (
        new Set(reset_proposals.map((proposal) => proposal.setting)).size !== reset_proposals.length
      )
        throw new Error();
    } catch {
      setError(new InterfaceError('components.primitivePresets.invalidResets'));
      return;
    }
    if (
      draft.builtin &&
      !window.confirm(t('components.primitivePresets.confirmBuiltinEdit', {title: content.title}))
    )
      return;
    setPending(true);
    setError(null);
    try {
      await api(
        draft.id ? '/primitive-presets/' + encodeURIComponent(draft.id) : '/primitive-presets',
        draft.id ? 'PUT' : 'POST',
        draft.id
          ? {
              ...content,
              base_revision: draft.baseRevision,
              ...(draft.builtin ? {catalog_hash: draft.catalogHash, confirmed: true} : {}),
              ...(reset_proposals.length ? {reset_proposals} : {}),
            }
          : content,
      );
      setDraft(null);
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  async function archive(item: PrimitivePreset) {
    if (
      (item.builtin || !item.archived) &&
      !window.confirm(
        t(
          item.builtin
            ? 'components.primitivePresets.confirmBuiltinArchive'
            : 'components.primitivePresets.confirmArchive',
          {title: item.preset.title},
        ),
      )
    )
      return;
    setPending(true);
    setError(null);
    try {
      await api(
        '/primitive-presets/' +
          encodeURIComponent(item.id) +
          (item.archived ? '/restore' : '/archive'),
        'POST',
        item.builtin
          ? {catalog_hash: item.catalog_hash, confirmed: true}
          : {base_version: item.edit_version},
      );
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  async function promote(item: PrimitivePreset) {
    const catalog = items.find((entry) => entry.builtin);
    if (
      !catalog?.catalog_writable ||
      !window.confirm(t('components.primitivePresets.confirmPromote', {title: item.preset.title}))
    )
      return;
    setPending(true);
    setError(null);
    try {
      await api('/primitive-presets/' + encodeURIComponent(item.id) + '/promote', 'POST', {
        catalog_hash: catalog.catalog_hash,
        confirmed: true,
        source_revision: item.revision,
      });
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  async function cleanup(item: PrimitivePreset) {
    if (
      !window.confirm(t('components.primitivePresets.confirmCleanup', {title: item.preset.title}))
    )
      return;
    setPending(true);
    setError(null);
    try {
      await api('/primitive-presets/' + encodeURIComponent(item.id) + '/cleanup', 'POST', {
        base_version: item.edit_version,
        confirmed: true,
      });
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="primitive-presets">
      <p className="muted">{t('components.primitivePresets.explanation')}</p>
      {developerMode && loaded && !items.some((item) => item.builtin && item.catalog_writable) && (
        <p role="status">{t('components.primitivePresets.checkoutUnavailable')}</p>
      )}
      {!!error && (
        <div role="alert" className="alert">
          {interfaceError(error)}
        </div>
      )}
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h3>
            {t(
              draft.id
                ? 'components.primitivePresets.editHeading'
                : 'components.primitivePresets.createHeading',
            )}
          </h3>
          <label>
            {t('components.primitivePresets.title')}
            <input
              required
              maxLength={120}
              value={draft.content.title}
              onChange={(e) =>
                setDraft({...draft, content: {...draft.content, title: e.target.value}})
              }
            />
          </label>
          <PromptField
            key={draft.id}
            label={t('components.primitivePresets.prompt')}
            required
            maxLength={20000}
            rows={5}
            value={draft.content.prompt}
            onChange={(prompt) => setDraft({...draft, content: {...draft.content, prompt}})}
          />
          <p className="muted">{t('components.primitivePresets.defaultsHelp')}</p>
          <label>
            {t('components.primitivePresets.provider')}
            <select
              value={draft.content.provider || ''}
              onChange={(e) => setOptional('provider', e.target.value)}
            >
              <option value="">{t('components.primitivePresets.inherit')}</option>
              <option value="openai">OpenAI</option>
              <option value="google">{t('workspace.googleImages')}</option>
              <option value="comfyui">ComfyUI</option>
              <CustomProviderOptions providers={providers} current={draft.content.provider} />
            </select>
          </label>
          <label>
            {t('components.primitivePresets.model')}
            <input
              maxLength={120}
              value={draft.content.model_override || ''}
              onChange={(e) => setOptional('model_override', e.target.value)}
            />
          </label>
          <label>
            {t('components.primitivePresets.workflow')}
            <select
              value={draft.content.workflow_id || ''}
              onChange={(e) => setOptional('workflow_id', e.target.value)}
            >
              <option value="">{t('components.primitivePresets.inherit')}</option>
              {draft.content.workflow_id &&
                !workflows.some((workflow) => workflow.id === draft.content.workflow_id) && (
                  <option value={draft.content.workflow_id}>
                    {t('components.primitivePresets.missingWorkflow', {
                      id: draft.content.workflow_id,
                    })}
                  </option>
                )}
              {workflows.map((workflow) => (
                <option key={workflow.id} value={workflow.id}>
                  {workflow.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('components.primitivePresets.parameters')}
            <textarea
              className="code"
              rows={5}
              value={draft.parameters}
              onChange={(e) => setDraft({...draft, parameters: e.target.value})}
            />
          </label>
          <details>
            <summary>{t('components.primitivePresets.cardOptions')}</summary>
            <p>{t('components.primitivePresets.cardOptionsHelp')}</p>
            <label>
              {t('components.primitivePresets.tags')}
              <textarea
                rows={3}
                value={draft.tags}
                onChange={(e) => setDraft({...draft, tags: e.target.value})}
              />
            </label>
            <label>
              {t('components.primitivePresets.exportOptions')}
              <textarea
                className="code"
                rows={4}
                value={draft.exportOptions}
                onChange={(e) => setDraft({...draft, exportOptions: e.target.value})}
              />
            </label>
          </details>
          {draft.id && (
            <details>
              <summary>{t('components.primitivePresets.resets')}</summary>
              <p>{t('components.primitivePresets.resetsHelp')}</p>
              {draft.resets.map((reset, index) => {
                const change = (patch: Partial<ResetDraft>) =>
                  setDraft({
                    ...draft,
                    resets: draft.resets.map((item, i) =>
                      i === index ? {...item, ...patch} : item,
                    ),
                  });
                return (
                  <fieldset className="primitive-reset" key={reset.id}>
                    <legend>
                      {t('components.primitivePresets.resetNumber', {
                        number: formatNumber(index + 1),
                      })}
                    </legend>
                    <label>
                      {t('components.primitivePresets.resetSetting')}
                      <select
                        value={reset.kind}
                        onChange={(e) => {
                          const kind = e.target.value as ResetDraft['kind'];
                          change({
                            kind,
                            ...((kind === 'title' || kind === 'prompt') &&
                            reset.action === 'inherit'
                              ? {action: 'replace'}
                              : {}),
                          });
                        }}
                      >
                        <option value="provider">
                          {t('components.presetUpdate.fields.provider')}
                        </option>
                        <option value="model_override">
                          {t('components.presetUpdate.fields.model_override')}
                        </option>
                        <option value="workflow_id">
                          {t('components.presetUpdate.fields.workflow_id')}
                        </option>
                        <option value="title">{t('components.presetUpdate.fields.title')}</option>
                        <option value="prompt">{t('components.presetUpdate.fields.prompt')}</option>
                        <option value="tags">{t('components.presetUpdate.fields.tags')}</option>
                        <option value="export_options">
                          {t('components.presetUpdate.fields.export_options')}
                        </option>
                        <option value="parameter">
                          {t('components.primitivePresets.resetParameter')}
                        </option>
                      </select>
                    </label>
                    {reset.kind === 'parameter' && (
                      <label>
                        {t('components.primitivePresets.resetParameterName')}
                        <input
                          maxLength={150}
                          value={reset.parameter}
                          onChange={(e) => change({parameter: e.target.value})}
                        />
                      </label>
                    )}
                    <label>
                      {t('components.primitivePresets.resetReason')}
                      <input
                        maxLength={500}
                        value={reset.reason}
                        onChange={(e) => change({reason: e.target.value})}
                      />
                    </label>
                    <label>
                      {t('components.primitivePresets.resetAction')}
                      <select
                        value={reset.action}
                        onChange={(e) => change({action: e.target.value as ResetDraft['action']})}
                      >
                        {reset.kind !== 'title' && reset.kind !== 'prompt' && (
                          <option value="inherit">
                            {t('components.primitivePresets.resetInherit')}
                          </option>
                        )}
                        <option value="replace">
                          {t('components.primitivePresets.resetReplace')}
                        </option>
                      </select>
                    </label>
                    {reset.kind === 'prompt' ? (
                      <PromptField
                        label={t('components.primitivePresets.resetValue')}
                        rows={2}
                        value={reset.value}
                        onChange={(value) => change({value})}
                      />
                    ) : reset.action === 'replace' ? (
                      <label>
                        {t(
                          ['parameter', 'tags', 'export_options'].includes(reset.kind)
                            ? 'components.primitivePresets.resetParameterValue'
                            : 'components.primitivePresets.resetValue',
                        )}
                        {reset.kind === 'provider' ? (
                          <select
                            value={reset.value}
                            onChange={(e) => change({value: e.target.value})}
                          >
                            <option value="">
                              {t('components.primitivePresets.resetChooseProvider')}
                            </option>
                            <option value="openai">OpenAI</option>
                            <option value="google">{t('workspace.googleImages')}</option>
                            <option value="comfyui">ComfyUI</option>
                            <CustomProviderOptions providers={providers} current={reset.value} />
                          </select>
                        ) : (
                          <textarea
                            rows={2}
                            value={reset.value}
                            onChange={(e) => change({value: e.target.value})}
                          />
                        )}
                      </label>
                    ) : null}
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({...draft, resets: draft.resets.filter((_, i) => i !== index)})
                      }
                    >
                      {t('components.primitivePresets.removeReset', {
                        number: formatNumber(index + 1),
                      })}
                    </button>
                  </fieldset>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  setDraft({
                    ...draft,
                    resets: [
                      ...draft.resets,
                      {
                        id: nextResetId.current++,
                        kind: 'provider',
                        parameter: '',
                        reason: '',
                        action: 'inherit',
                        value: '',
                      },
                    ],
                  })
                }
              >
                {t('components.primitivePresets.addReset')}
              </button>
            </details>
          )}
          <div className="actions">
            <button type="button" disabled={pending} onClick={cancel}>
              {t('common.cancel')}
            </button>
            <button className="primary" disabled={pending}>
              {t(
                draft.id
                  ? 'components.primitivePresets.saveRevision'
                  : 'components.primitivePresets.create',
              )}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="actions">
            <button type="button" disabled={pending} onClick={() => begin({title: '', prompt: ''})}>
              {t('components.primitivePresets.create')}
            </button>
            <button type="button" disabled={pending} onClick={onBack}>
              {t('components.primitivePresets.back')}
            </button>
          </div>
          <label className="primitive-archived">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            {t('components.primitivePresets.showArchived')}
          </label>
          {loaded && (
            <div className="primitive-list">
              {items
                .filter((item) => includeArchived || !item.archived)
                .map((item) => {
                  const revision = revisions[item.id] || item.revision;
                  const selected =
                    item.revisions.find((v) => v.revision === revision) ||
                    item.revisions[item.revisions.length - 1];
                  return (
                    <article className="settings-info" key={item.id}>
                      <div className="primitive-heading">
                        <h3>{item.preset.title}</h3>
                        <span>
                          {t(
                            item.purged
                              ? 'components.primitivePresets.retainedHistory'
                              : item.builtin
                                ? item.archived
                                  ? 'components.primitivePresets.builtinArchived'
                                  : developerMode && item.catalog_writable
                                    ? 'components.primitivePresets.builtinDeveloper'
                                    : 'components.primitivePresets.builtin'
                                : item.archived
                                  ? 'components.primitivePresets.archived'
                                  : 'components.primitivePresets.custom',
                          )}
                        </span>
                      </div>
                      <label className="primitive-revision">
                        {t('components.primitivePresets.revision')}
                        <select
                          value={revision}
                          onChange={(e) =>
                            setRevisions((current) => ({
                              ...current,
                              [item.id]: Number(e.target.value),
                            }))
                          }
                        >
                          {[...item.revisions].reverse().map((v) => (
                            <option key={v.revision} value={v.revision}>
                              {v.name ||
                                t('components.primitivePresets.revisionNumber', {
                                  number: formatNumber(v.revision),
                                })}
                            </option>
                          ))}
                        </select>
                      </label>
                      <section aria-label={t('components.presetUpdate.fields.prompt')}>
                        <h4 className="primitive-prompt-heading">
                          {t('components.presetUpdate.fields.prompt')}
                        </h4>
                        <p className="primitive-prompt">{selected.preset.prompt}</p>
                      </section>
                      <details>
                        <summary>{t('components.primitivePresets.configuration')}</summary>
                        <pre>{JSON.stringify(selected.preset, null, 2)}</pre>
                      </details>
                      <div className="actions">
                        {!item.purged && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => begin(selected.preset)}
                          >
                            {t('components.primitivePresets.duplicate')}
                          </button>
                        )}
                        {!item.archived && (!item.builtin || developerMode) && (
                          <button
                            type="button"
                            disabled={pending || (item.builtin && !item.catalog_writable)}
                            onClick={() => begin(item.preset, item)}
                          >
                            {t('components.primitivePresets.edit')}
                          </button>
                        )}
                        {!item.purged && (!item.builtin || developerMode) && (
                          <button
                            type="button"
                            disabled={pending || (item.builtin && !item.catalog_writable)}
                            onClick={() => void archive(item)}
                          >
                            {t(
                              item.archived
                                ? 'components.primitivePresets.restore'
                                : 'components.primitivePresets.archive',
                            )}
                          </button>
                        )}
                        {developerMode && !item.builtin && !item.archived && (
                          <button
                            type="button"
                            disabled={
                              pending ||
                              !items.some((entry) => entry.builtin && entry.catalog_writable)
                            }
                            onClick={() => void promote(item)}
                          >
                            {t('components.primitivePresets.promote')}
                          </button>
                        )}
                        {!item.builtin && item.archived && (
                          <button
                            type="button"
                            className="danger"
                            disabled={pending}
                            onClick={() => void cleanup(item)}
                          >
                            {t(
                              item.purged
                                ? 'components.primitivePresets.cleanupHistory'
                                : 'components.primitivePresets.cleanup',
                            )}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
