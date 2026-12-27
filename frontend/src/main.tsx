import {PromptImages} from './shared/PromptInspiration';
import {createRoot} from 'react-dom/client';
import {useTranslation} from 'react-i18next';
import {applyFrontendDefault, interfaceError, InterfaceError} from './i18n/i18n';
import diagnosticsI18n from './i18n/diagnosticsI18n';
import {initializeTheme} from './features/settings/theme';
import {api, configuredDeveloperMode} from './shared/api';
import {PromptAction} from './shared/PromptField';
import {PromptAssistance} from './shared/PromptAssistance';
import {App} from './Workspace';

export {api} from './shared/api';
export {App} from './Workspace';

initializeTheme();

function StartupError({error}: {error: unknown}) {
  const {t} = useTranslation();
  return (
    <div role="alert">
      {t('workspace.startupError', {
        message: t('languageSettings.configFailed'),
        detail: interfaceError(error, 'languageSettings.invalidConfig'),
      })}
    </div>
  );
}
const root = document.getElementById('root');
if (root) {
  const reactRoot = createRoot(root);
  void (async () => {
    try {
      const config: unknown = await api('/frontend-config');
      if (!config || typeof config !== 'object' || !('frontend_language' in config))
        throw new InterfaceError('languageSettings.invalidConfig');
      const developerMode = configuredDeveloperMode(config);
      await applyFrontendDefault(config.frontend_language);
      reactRoot.render(
        <PromptAction.Provider
          value={
            'prompt_assistance' in config && config.prompt_assistance === true
              ? PromptAssistance
              : null
          }
        >
          <PromptImages.Provider value={'prompt_images' in config && config.prompt_images === true}>
            <App developerMode={developerMode} />
          </PromptImages.Provider>
        </PromptAction.Provider>,
      );
    } catch (error) {
      console.error(
        diagnosticsI18n.t('configFailed'),
        error instanceof InterfaceError ? {key: error.key, values: error.values} : error,
      );
      reactRoot.render(<StartupError error={error} />);
    }
  })();
}
