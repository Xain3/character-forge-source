import {ModelContext} from '../../shared/modelChoices';
import {MoveUpGlyph, MoveDownGlyph} from '../../shared/icons';
import {ActiveFilterSummary} from '../../shared/ActiveFilterSummary';
import React, {useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber} from '../../i18n/i18n';
import '../../styles/model-manager.css';

type ManagedModel = {
  id: string;
  label: string;
  alias?: string;
  status?: 'current' | 'retiring' | 'deprecated';
  active?: boolean;
  capabilities: Record<string, unknown>;
  parameters: Record<string, {values?: unknown[]}>;
};
export type ModelPreference = {provider: string; model_id: string; active: boolean; alias: string};

const capabilityLabels: Record<string, string> = {
  text_to_image: 'modelManager.textToImage',
  image_editing: 'modelManager.imageEditing',
  transparency: 'modelManager.transparency',
};

function supportedCapabilities(model: ManagedModel): string[] {
  const result: string[] = [];
  if (model.capabilities.text_to_image === true) result.push('text_to_image');
  if (model.capabilities.image_editing === true) result.push('image_editing');
  if (
    model.capabilities.transparent_background === true ||
    model.parameters.background?.values?.includes('transparent') === true
  )
    result.push('transparency');
  return result;
}

export function ModelManager({
  models,
  busy,
  onSave,
  onBack,
}: {
  models: ManagedModel[];
  busy: boolean;
  onSave: (models: ModelPreference[]) => void;
  onBack: () => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const {developerMode} = React.useContext(ModelContext);
  const [draft, setDraft] = useState(
    models.map((model) => ({...model, active: model.active !== false, alias: model.alias || ''})),
  );
  const [query, setQuery] = useState('');
  const [capability, setCapability] = useState('all');
  const search = query.trim().toLowerCase();
  const hasFilters = !!search || capability !== 'all';
  const filtered = draft.filter((model) => {
    const matches = [model.id, model.label, model.alias, 'OpenAI', 'OpenAI Images'].some((value) =>
      value.toLowerCase().includes(search),
    );
    if (!matches) return false;
    if (capability === 'text_to_image' || capability === 'image_editing')
      return model.capabilities[capability] === true;
    if (capability === 'transparency')
      return (
        model.capabilities.transparent_background === true ||
        model.parameters.background?.values?.includes('transparent') === true
      );
    return true;
  });
  const activeFilters = [
    ...(query.trim() ? [t('modelManager.searchFilter', {query: query.trim()})] : []),
    ...(capability !== 'all' && capabilityLabels[capability]
      ? [t(capabilityLabels[capability])]
      : []),
  ];
  function clearFilters() {
    setQuery('');
    setCapability('all');
  }
  function update(id: string, patch: Partial<ManagedModel>) {
    setDraft((current) => current.map((model) => (model.id === id ? {...model, ...patch} : model)));
  }
  function move(id: string, direction: number) {
    const visibleIndex = filtered.findIndex((model) => model.id === id),
      neighbor = filtered[visibleIndex + direction];
    if (!neighbor) return;
    setDraft((current) => {
      const index = current.findIndex((model) => model.id === id),
        target = current.findIndex((model) => model.id === neighbor.id);
      const result = [...current];
      [result[index], result[target]] = [result[target], result[index]];
      return result;
    });
  }
  return (
    <form
      className="model-manager"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(
          draft.map((model) => ({
            provider: 'openai',
            model_id: model.id,
            active: model.active,
            alias: model.alias,
          })),
        );
      }}
    >
      <div className="model-manager-intro">
        <p className="muted">{t('modelManager.explanation')}</p>
        <span
          className="model-manager-count"
          role="status"
          aria-label={t('modelManager.results', {
            count: filtered.length,
            number: formatNumber(filtered.length),
          })}
        >
          {formatNumber(filtered.length)}
        </span>
      </div>
      <div className="two-col model-manager-filters">
        <label>
          {t('modelManager.search')}
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('modelManager.searchPlaceholder')}
          />
        </label>
        <label>
          {t('modelManager.filter')}
          <select value={capability} onChange={(event) => setCapability(event.target.value)}>
            <option value="all">{t('modelManager.allCapabilities')}</option>
            <option value="text_to_image">{t('modelManager.textToImage')}</option>
            <option value="image_editing">{t('modelManager.imageEditing')}</option>
            <option value="transparency">{t('modelManager.transparency')}</option>
          </select>
        </label>
      </div>
      <ActiveFilterSummary
        label={t('modelManager.activeFilters')}
        items={activeFilters}
        clearLabel={t('modelManager.clearFilters')}
        onClear={clearFilters}
      />
      {!draft.length ? (
        <div className="model-manager-empty">
          <p className="muted">{t('modelManager.empty')}</p>
        </div>
      ) : !filtered.length ? (
        <div className="model-manager-empty">
          <p className="muted">{t('modelManager.noMatches')}</p>
          {hasFilters && (
            <button type="button" onClick={clearFilters}>
              {t('modelManager.clearFilters')}
            </button>
          )}
        </div>
      ) : null}
      <div className="model-manager-list">
        {filtered.map((model, index) => {
          const statusKey = !model.status
            ? 'unknown'
            : ['current', 'retiring', 'deprecated'].includes(model.status)
              ? model.status
              : 'unknown';
          const statusText = !model.status
            ? t('modelManager.status.unknown')
            : ['current', 'retiring', 'deprecated'].includes(model.status)
              ? t(`modelManager.status.${model.status}`)
              : model.status;
          const capabilities = supportedCapabilities(model);
          return (
            <section className="model-manager-row" key={model.id}>
              <div className="model-manager-heading">
                <div className="model-manager-identity">
                  <div className="model-manager-title-row">
                    <strong>{model.alias || model.label}</strong>
                    <span className={`model-status model-status-${statusKey}`}>{statusText}</span>
                  </div>
                  <p className="muted model-manager-provider">
                    {developerMode
                      ? t('components.models.provider', {model: model.id, provider: 'OpenAI'})
                      : t('workspace.openaiImages')}
                  </p>
                </div>
                <div className="actions model-manager-order">
                  <button
                    type="button"
                    aria-label={t('modelManager.moveUp', {model: model.label})}
                    disabled={busy || index === 0}
                    onClick={() => move(model.id, -1)}
                  >
                    <MoveUpGlyph />
                  </button>
                  <button
                    type="button"
                    aria-label={t('modelManager.moveDown', {model: model.label})}
                    disabled={busy || index === filtered.length - 1}
                    onClick={() => move(model.id, 1)}
                  >
                    <MoveDownGlyph />
                  </button>
                </div>
              </div>
              <div className="model-manager-row-controls">
                <label className="model-active">
                  <input
                    type="checkbox"
                    checked={model.active}
                    onChange={(event) => update(model.id, {active: event.target.checked})}
                  />
                  {t('modelManager.active')}
                </label>
              </div>
              <details className="model-manager-details">
                <summary>{t('modelManager.configure')}</summary>
                <div className="model-manager-config">
                  {model.alias && model.alias !== model.label && (
                    <p className="muted model-manager-original">
                      {t('modelManager.originalName', {name: model.label})}
                    </p>
                  )}
                  <label className="model-manager-alias">
                    {t('modelManager.alias', {model: model.label})}
                    <input
                      value={model.alias}
                      maxLength={120}
                      placeholder={model.label}
                      onChange={(event) => update(model.id, {alias: event.target.value})}
                    />
                  </label>
                  <div className="model-manager-capabilities">
                    <span className="model-manager-capabilities-heading">
                      {t('modelManager.capabilities')}
                    </span>
                    {capabilities.length ? (
                      <ul className="model-manager-capability-list">
                        {capabilities.map((cap) => (
                          <li key={cap}>{t(capabilityLabels[cap])}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">{t('modelManager.noCapabilities')}</p>
                    )}
                  </div>
                </div>
              </details>
            </section>
          );
        })}
      </div>
      <div className="form-actions model-manager-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onBack}>
          {t('modelManager.back')}
        </button>
        <button className="primary" disabled={busy}>
          {t('modelManager.save')}
        </button>
      </div>
    </form>
  );
}
