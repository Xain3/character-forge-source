import {useCallback, useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {interfaceError} from '../../i18n/i18n';
import {api} from '../../shared/api';
import {ProviderForm} from './ProviderForm';
import {ProviderItem, type CheckState} from './ProviderItem';
import {
  providerSettings,
  type ConnectionCheck,
  type CustomProvider,
  type ProviderList,
  type ProviderPayload,
} from './types';

type FormState = {provider: CustomProvider | null; suggestions: string[]};

export function ProviderSetup() {
  const {t} = useTranslation();
  const [list, setList] = useState<ProviderList | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<'saved' | 'removed' | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [returnFocus, setReturnFocus] = useState<string | null>(null);
  // A check answered after its provider changed no longer describes it.
  const checkVersions = useRef<Record<string, number>>({});

  const load = useCallback(async () => {
    setList((await api('/custom-providers')) as ProviderList);
  }, []);

  useEffect(() => {
    void load().catch(setError);
  }, [load]);
  useEffect(() => {
    document.title = t('providerSetup.pageTitle');
  }, [t]);
  useEffect(() => {
    if (!returnFocus || form) return;
    document.getElementById(returnFocus)?.focus();
    setReturnFocus(null);
  }, [returnFocus, form]);

  const send = (path: string, method: string, body?: unknown) =>
    api('/custom-providers' + path, method, body, {'X-CSRF-Token': list?.csrf_token || ''});

  function open(next: FormState) {
    setError(null);
    setNotice(null);
    setConfirming(null);
    setForm(next);
  }

  function close(focus: string) {
    setError(null);
    setForm(null);
    setReturnFocus(focus);
  }

  function forgetCheck(id: string) {
    checkVersions.current[id] = (checkVersions.current[id] || 0) + 1;
    setChecks((current) => ({...current, [id]: {}}));
  }

  async function change(action: () => Promise<unknown>, done: () => void) {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      done();
      await load();
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  }

  function save(payload: ProviderPayload) {
    const editing = form?.provider;
    void change(
      () => send(editing ? '/' + editing.id : '', editing ? 'PUT' : 'POST', payload),
      () => {
        if (editing) forgetCheck(editing.id);
        close(editing ? 'edit-' + editing.id : 'add-provider');
        setNotice('saved');
      },
    );
  }

  function toggle(provider: CustomProvider) {
    void change(
      () =>
        send('/' + provider.id, 'PUT', {
          ...providerSettings(provider),
          enabled: !provider.enabled,
        }),
      () => {
        forgetCheck(provider.id);
        setNotice('saved');
      },
    );
  }

  function remove(provider: CustomProvider) {
    void change(
      () => send('/' + provider.id, 'DELETE'),
      () => {
        forgetCheck(provider.id);
        setConfirming(null);
        setNotice('removed');
        setReturnFocus('add-provider');
      },
    );
  }

  async function check(id: string) {
    forgetCheck(id);
    const version = checkVersions.current[id];
    const report = (state: CheckState) => {
      if (checkVersions.current[id] === version)
        setChecks((current) => ({...current, [id]: state}));
    };
    report({pending: true});
    try {
      report({result: (await send('/' + id + '/check', 'POST')) as ConnectionCheck});
    } catch (caught) {
      report({error: caught});
    }
  }

  function content() {
    if (!list) return !error && <p role="status">{t('providerSetup.loading')}</p>;
    if (!list.management.enabled) return <p className="setup-warning">{list.management.reason}</p>;
    if (form)
      return (
        <ProviderForm
          key={form.provider?.id || 'new'}
          provider={form.provider}
          suggestions={form.suggestions}
          pending={pending}
          error={error}
          onSave={save}
          onCancel={() => close(form.provider ? 'edit-' + form.provider.id : 'add-provider')}
        />
      );
    return (
      <section aria-labelledby="providers-heading">
        <div className="provider-heading">
          <h2 id="providers-heading">{t('providerSetup.listHeading')}</h2>
          <button
            type="button"
            className="primary"
            id="add-provider"
            onClick={() => open({provider: null, suggestions: []})}
          >
            {t('providerSetup.add')}
          </button>
        </div>
        {list.providers.length ? (
          <ul className="provider-list">
            {list.providers.map((provider) => (
              <ProviderItem
                key={provider.id}
                provider={provider}
                check={checks[provider.id]}
                pending={pending}
                confirming={confirming === provider.id}
                onCheck={() => void check(provider.id)}
                onEdit={() =>
                  open({provider, suggestions: checks[provider.id]?.result?.models || []})
                }
                onToggle={() => toggle(provider)}
                onConfirm={(value) => setConfirming(value ? provider.id : null)}
                onRemove={() => remove(provider)}
              />
            ))}
          </ul>
        ) : (
          <p className="muted">{t('providerSetup.empty')}</p>
        )}
        <p className="muted">{t('providerSetup.checkNote')}</p>
      </section>
    );
  }

  return (
    <main className="provider-setup">
      <p>
        <a href="/">{t('providerSetup.back')}</a>
      </p>
      <h1>{t('providerSetup.heading')}</h1>
      <p>{t('providerSetup.intro')}</p>
      {!form && !!error && (
        <p className="setup-error" role="alert">
          {interfaceError(error)}
        </p>
      )}
      {notice && (
        <p className="setup-notice" role="status">
          {notice === 'saved' ? t('providerSetup.saved') : t('providerSetup.removed')}
        </p>
      )}
      {content()}
    </main>
  );
}
