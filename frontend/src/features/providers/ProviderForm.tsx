import {useRef, useState, type FormEvent} from 'react';
import {useTranslation} from 'react-i18next';
import {interfaceError} from '../../i18n/i18n';
import {Capabilities} from './Capabilities';
import {providerSettings, type CustomProvider, type ProviderPayload} from './types';

export function ProviderForm({
  provider,
  suggestions,
  pending,
  error,
  onSave,
  onCancel,
}: {
  provider: CustomProvider | null;
  suggestions: string[];
  pending: boolean;
  error: unknown;
  onSave: (payload: ProviderPayload) => void;
  onCancel: () => void;
}) {
  const {t} = useTranslation();
  const [settings, setSettings] = useState(() => providerSettings(provider));
  const [removeKey, setRemoveKey] = useState(false);
  // Uncontrolled so the key is never copied into React state.
  const keyInput = useRef<HTMLInputElement>(null);
  const set = (changes: Partial<typeof settings>) => setSettings({...settings, ...changes});

  function takeKey() {
    const key = keyInput.current?.value.trim() || '';
    if (keyInput.current) keyInput.current.value = '';
    return key;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const key = takeKey();
    onSave({
      ...settings,
      text_image_input: !!settings.text_model.trim() && settings.text_image_input,
      api_key: settings.auth === 'api_key' && key ? key : undefined,
      remove_api_key: settings.auth === 'api_key' && removeKey && !key,
    });
  }

  const modelInput = (
    field: 'text_model' | 'generation_model' | 'editing_model',
    label: string,
  ) => (
    <label>
      {label}
      <input
        value={settings[field]}
        maxLength={120}
        list={suggestions.length ? 'provider-models' : undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => set({[field]: event.target.value})}
      />
    </label>
  );

  return (
    <form className="provider-panel" onSubmit={submit} aria-labelledby="provider-form-heading">
      <h2 id="provider-form-heading">
        {provider
          ? t('providerSetup.form.editHeading', {name: provider.name})
          : t('providerSetup.form.addHeading')}
      </h2>
      <label>
        {t('providerSetup.form.name')}
        <input
          autoFocus
          required
          maxLength={80}
          value={settings.name}
          onChange={(event) => set({name: event.target.value})}
        />
      </label>
      <label>
        {t('providerSetup.form.type')}
        <select value={settings.connection_type} onChange={() => {}}>
          <option value="openai_compatible">{t('providerSetup.form.openaiCompatible')}</option>
        </select>
      </label>
      <label>
        {t('providerSetup.form.network')}
        <select
          value={settings.network}
          aria-describedby="provider-network-help"
          onChange={(event) => set({network: event.target.value as 'local' | 'remote'})}
        >
          <option value="local">{t('providerSetup.form.local')}</option>
          <option value="remote">{t('providerSetup.form.remote')}</option>
        </select>
      </label>
      <p className="muted" id="provider-network-help">
        {settings.network === 'local'
          ? t('providerSetup.form.localHelp')
          : t('providerSetup.form.remoteHelp')}
      </p>
      <label>
        {t('providerSetup.form.baseUrl')}
        <input
          type="url"
          required
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
          value={settings.base_url}
          aria-describedby="provider-url-help"
          onChange={(event) => set({base_url: event.target.value})}
        />
      </label>
      <p className="muted" id="provider-url-help">
        {t('providerSetup.form.baseUrlHelp')}
      </p>
      <label>
        {t('providerSetup.form.auth')}
        <select
          value={settings.auth}
          onChange={(event) => set({auth: event.target.value as 'none' | 'api_key'})}
        >
          <option value="none">{t('providerSetup.form.authNone')}</option>
          <option value="api_key">{t('providerSetup.form.authKey')}</option>
        </select>
      </label>
      {settings.auth === 'api_key' && (
        <>
          <label>
            {provider?.has_key ? t('providerSetup.form.newKey') : t('providerSetup.form.key')}
            <input
              ref={keyInput}
              type="password"
              autoComplete="off"
              spellCheck={false}
              required={!provider}
              aria-describedby="provider-key-help"
            />
          </label>
          <p className="muted" id="provider-key-help">
            {t('providerSetup.form.keyHelp')}
            {provider?.has_key && ' ' + t('providerSetup.form.keepKey')}
          </p>
          {provider?.has_key && (
            <label className="check">
              <input
                type="checkbox"
                checked={removeKey}
                onChange={(event) => setRemoveKey(event.target.checked)}
              />
              {t('providerSetup.form.removeKey')}
            </label>
          )}
        </>
      )}
      <p className="muted">{t('providerSetup.form.modelHelp')}</p>
      {modelInput('text_model', t('providerSetup.form.textModel'))}
      <label className="check">
        <input
          type="checkbox"
          disabled={!settings.text_model.trim()}
          checked={!!settings.text_model.trim() && settings.text_image_input}
          onChange={(event) => set({text_image_input: event.target.checked})}
        />
        {t('providerSetup.form.textImages')}
      </label>
      {modelInput('generation_model', t('providerSetup.form.generationModel'))}
      {modelInput('editing_model', t('providerSetup.form.editingModel'))}
      {suggestions.length > 0 && (
        <datalist id="provider-models">
          {suggestions.map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
      )}
      <h3>{t('providerSetup.form.capabilities')}</h3>
      <Capabilities settings={settings} />
      <label className="check">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(event) => set({enabled: event.target.checked})}
        />
        {t('providerSetup.form.enabled')}
      </label>
      {!!error && (
        <p className="setup-error" role="alert">
          {interfaceError(error)}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="secondary"
          onClick={() => {
            takeKey();
            onCancel();
          }}
        >
          {t('providerSetup.cancel')}
        </button>
        <button type="submit" className="primary" disabled={pending}>
          {t('providerSetup.form.save')}
        </button>
      </div>
    </form>
  );
}
