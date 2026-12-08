import {MoveUpGlyph, MoveDownGlyph} from '../../shared/icons';
import React, {useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';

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
  const [draft, setDraft] = useState(
    models.map((model) => ({...model, active: model.active !== false, alias: model.alias || ''})),
  );
  const [query, setQuery] = useState('');
  const [capability, setCapability] = useState('all');
  const search = query.trim().toLowerCase();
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
      <p className="muted">{t('modelManager.explanation')}</p>
      <div className="two-col">
        <label>
          {t('modelManager.search')}
          <input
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
      {!filtered.length && <p className="muted">{t('modelManager.noMatches')}</p>}
      <div className="model-manager-list">
        {filtered.map((model, index) => {
          return (
            <section className="model-manager-row" key={model.id}>
              <div className="model-manager-heading">
                <div>
                  <strong>{model.alias || model.label}</strong>{' '}
                  <span className="model-status">
                    {!model.status
                      ? t('modelManager.status.unknown')
                      : ['current', 'retiring', 'deprecated'].includes(model.status)
                        ? t(`modelManager.status.${model.status}`)
                        : model.status}
                  </span>
                  <p className="muted">
                    {t('components.models.provider', {model: model.id, provider: 'OpenAI'})}
                  </p>
                </div>
                <div className="actions">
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
              <label>
                {t('modelManager.alias', {model: model.label})}
                <input
                  value={model.alias}
                  maxLength={120}
                  placeholder={model.label}
                  onChange={(event) => update(model.id, {alias: event.target.value})}
                />
              </label>
              <label className="model-active">
                <input
                  type="checkbox"
                  checked={model.active}
                  onChange={(event) => update(model.id, {active: event.target.checked})}
                />{' '}
                {t('modelManager.active')}
              </label>
            </section>
          );
        })}
      </div>
      <div className="form-actions">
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
