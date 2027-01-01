import {useTranslation} from 'react-i18next';
import type {ProviderInfo} from '../workspace/workspaceTypes';
import {customImageProviders, isCustomProvider, providerLabel} from './modelChoices';

// Image provider choices from advanced setup. A saved choice stays visible after it changes.
export function CustomProviderOptions({
  providers,
  current,
}: {
  providers: ProviderInfo[];
  current?: string | null;
}) {
  const {t} = useTranslation();
  const options = customImageProviders(providers, current);
  const known = providers.find((p) => p.id === current);
  return (
    <>
      {options.map((p) => (
        <option key={p.id} value={p.id}>
          {providerLabel(p)}
        </option>
      ))}
      {isCustomProvider(current) && !options.some((p) => p.id === current) && (
        <option value={current || ''}>
          {known ? providerLabel(known) : t('providerSetup.cards.removed')}
        </option>
      )}
    </>
  );
}
