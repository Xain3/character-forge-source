import {createRoot} from 'react-dom/client';
import {applyFrontendDefault} from '../../i18n/i18n';
import {api} from '../../shared/api';
import {readTheme} from '../settings/theme';
import {ProviderSetup} from './ProviderSetup';
import '../../styles/provider-setup.css';

// This page accepts API keys. It loads no other styles and applies only the light or dark
// preference, never a custom theme.
const preference = window.matchMedia('(prefers-color-scheme: dark)');
function applyMode() {
  const {mode} = readTheme();
  document.documentElement.dataset.theme =
    mode === 'system' ? (preference.matches ? 'dark' : 'light') : mode;
}
applyMode();
preference.addEventListener('change', applyMode);

const root = document.getElementById('root');
if (root) {
  void (async () => {
    try {
      const config = (await api('/frontend-config')) as {frontend_language?: unknown};
      await applyFrontendDefault(config.frontend_language);
    } catch {
      // The built-in language still works; provider requests report their own failures.
    }
    createRoot(root).render(<ProviderSetup />);
  })();
}
