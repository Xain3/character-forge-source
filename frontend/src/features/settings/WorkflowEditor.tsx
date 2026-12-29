import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Upload} from '../../shared/icons';
import {InterfaceError, interfaceError} from '../../i18n/i18n';
import {catalogKey, workflowRoleKeys} from '../../workspace/workspaceCatalog';
import type {Workflow} from '../../workspace/workspaceTypes';
import '../../styles/studio-settings.css';

type WorkflowNode = {class_type: string; inputs: Record<string, unknown>};
const isWorkflowNode = (node: unknown): node is WorkflowNode =>
  !!node &&
  typeof node === 'object' &&
  !Array.isArray(node) &&
  typeof (node as Record<string, unknown>).class_type === 'string' &&
  !!(node as Record<string, unknown>).inputs &&
  typeof (node as Record<string, unknown>).inputs === 'object' &&
  !Array.isArray((node as Record<string, unknown>).inputs);

export function WorkflowEditor({onSave, busy}: {onSave: (b: unknown) => void; busy: boolean}) {
  const {t} = useTranslation();
  const [graph, setGraph] = useState<Workflow['graph']>({}),
    [name, setName] = useState(''),
    [mappings, setMappings] = useState<Record<string, string>>({}),
    [outputs, setOutputs] = useState<string[]>([]),
    [error, setError] = useState<unknown>(''),
    [param, setParam] = useState('');
  const targets = Object.entries(graph).flatMap(([id, n]) =>
    Object.keys(n.inputs || {}).map((field) => ({
      value: JSON.stringify([id, field]),
      label: `${id} · ${n.class_type} · ${field}`,
    })),
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        let parsedMappings: Workflow['mappings'];
        try {
          parsedMappings = Object.fromEntries(
            Object.entries(mappings)
              .filter(([, v]) => v)
              .map(([k, v]) => [k, JSON.parse(v)]),
          );
        } catch {
          setError(new InterfaceError('errors.invalidWorkflow'));
          return;
        }
        onSave({name, graph, mappings: parsedMappings, outputs});
      }}
    >
      <p className="muted">{t('workspace.workflowEditor.intro')}</p>
      <label>
        {t('workspace.workflowEditor.name')}
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      <label className="upload">
        <Upload size={16} />
        {t('workspace.workflowEditor.chooseJson')}
        <input
          aria-label={t('workspace.workflowEditor.chooseJson')}
          type="file"
          accept=".json"
          required
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const g = JSON.parse(await file.text());
              if (
                !g ||
                typeof g !== 'object' ||
                Array.isArray(g) ||
                !Object.values(g).every(isWorkflowNode)
              )
                throw new InterfaceError('workspace.workflowEditor.apiFormatRequired');
              setGraph(g);
              setError('');
            } catch (error) {
              setError(
                error instanceof InterfaceError
                  ? error
                  : new InterfaceError('errors.invalidWorkflow'),
              );
            }
          }}
        />
      </label>
      {!!error && <p role="alert">{interfaceError(error, 'errors.invalidWorkflow')}</p>}
      {[
        'prompt',
        'source',
        'character1',
        'character2',
        'character3',
        'style',
        'composition',
        ...Object.keys(mappings).filter((k) => k.startsWith('param:')),
      ].map((role) => {
        const key = catalogKey(workflowRoleKeys, role);
        return (
          <label key={role}>
            {key ? t(key) : t('workspace.workflowEditor.parameterMapping', {name: role.slice(6)})}
            <select
              required={role === 'prompt'}
              value={mappings[role] || ''}
              onChange={(e) => setMappings({...mappings, [role]: e.target.value})}
            >
              <option value="">{t('workspace.workflowEditor.notMapped')}</option>
              {targets.map((target) => (
                <option key={target.value} value={target.value}>
                  {target.label}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <div className="actions">
        <input
          aria-label={t('workspace.workflowEditor.newParameter')}
          placeholder={t('workspace.workflowEditor.parameterPlaceholder')}
          value={param}
          onChange={(e) => setParam(e.target.value)}
        />
        <button
          type="button"
          disabled={!param}
          onClick={() => {
            setMappings({...mappings, ['param:' + param]: ''});
            setParam('');
          }}
        >
          {t('workspace.workflowEditor.addParameter')}
        </button>
      </div>
      <label>{t('workspace.workflowEditor.imageOutputNodes')}</label>
      <div className="output-nodes">
        {Object.entries(graph).map(([id, n]) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={outputs.includes(id)}
              onChange={(e) =>
                setOutputs(e.target.checked ? [...outputs, id] : outputs.filter((x) => x !== id))
              }
            />
            {id} · {n.class_type}
          </label>
        ))}
      </div>
      <button className="primary" disabled={busy || !outputs.length || !Object.keys(graph).length}>
        {t('workspace.workflowEditor.saveWorkflow')}
      </button>
    </form>
  );
}
