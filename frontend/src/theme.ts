export type ThemeMode = 'system' | 'dark' | 'light';
export type Theme = {
  mode: ThemeMode;
  bodyFont: string;
  headingFont: string;
  accent: string;
  buttonRadius: string;
  css: string;
};

export const themeStorageKey = 'character-forge:theme';
export const themeChangeEvent = 'character-forge:theme-change';
export const emptyTheme: Theme = {
  mode: 'system',
  bodyFont: '',
  headingFont: '',
  accent: '',
  buttonRadius: '',
  css: '',
};
const styleId = 'character-forge-theme';
const customStyleId = 'character-forge-custom-theme';
let stopFollowingSystem: (() => void) | undefined;

export function readTheme(): Theme {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(themeStorageKey) || 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {...emptyTheme};
    const values = parsed as Record<string, unknown>;
    return {
      mode: values.mode === 'light' || values.mode === 'dark' ? values.mode : 'system',
      bodyFont: typeof values.bodyFont === 'string' ? values.bodyFont : '',
      headingFont: typeof values.headingFont === 'string' ? values.headingFont : '',
      accent: typeof values.accent === 'string' ? values.accent : '',
      buttonRadius: typeof values.buttonRadius === 'string' ? values.buttonRadius : '',
      css: typeof values.css === 'string' ? values.css : '',
    };
  } catch {
    return {...emptyTheme};
  }
}

// Set values through CSSOM rather than interpolating user input into a rule.
export function validTheme(theme: Theme): boolean {
  const style = document.createElement('span').style;
  for (const [property, value] of [
    ['font-family', theme.bodyFont],
    ['font-family', theme.headingFont],
    ['color', theme.accent],
    ['border-radius', theme.buttonRadius],
  ]) {
    if (!value.trim()) continue;
    style.removeProperty(property);
    style.setProperty(property, value);
    if (!style.getPropertyValue(property)) return false;
  }
  return true;
}

export function applyTheme(theme: Theme) {
  stopFollowingSystem?.();
  stopFollowingSystem = undefined;
  if (theme.mode === 'system') {
    if (typeof window.matchMedia === 'function') {
      const preference = window.matchMedia('(prefers-color-scheme: dark)');
      const updateMode = () => {
        document.documentElement.dataset.theme = preference.matches ? 'dark' : 'light';
      };
      updateMode();
      preference.addEventListener('change', updateMode);
      stopFollowingSystem = () => preference.removeEventListener('change', updateMode);
    } else {
      document.documentElement.dataset.theme = 'dark';
    }
  } else {
    document.documentElement.dataset.theme = theme.mode;
  }
  let element = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!element) {
    element = document.createElement('style');
    element.id = styleId;
    document.head.appendChild(element);
  }
  let customElement = document.getElementById(customStyleId) as HTMLStyleElement | null;
  if (!customElement) {
    customElement = document.createElement('style');
    customElement.id = customStyleId;
  }
  element.after(customElement);
  const declarations = document.createElement('span').style;
  if (theme.bodyFont.trim()) declarations.setProperty('--font-body', theme.bodyFont);
  if (theme.headingFont.trim()) declarations.setProperty('--font-heading', theme.headingFont);
  if (theme.accent.trim()) {
    declarations.setProperty('--color-accent', theme.accent);
    for (const property of [
      '--color-accent-hover',
      '--color-accent-muted',
      '--color-focus',
      '--color-border-selected',
    ])
      declarations.setProperty(property, 'var(--color-accent)');
  }
  if (theme.buttonRadius.trim()) declarations.setProperty('--radius-button', theme.buttonRadius);
  // Custom CSS is intentionally supplied by the user, and inserted as text, never HTML.
  element.textContent = `:root { ${declarations.cssText} }`;
  customElement.textContent = theme.css;
}

export function saveTheme(theme: Theme) {
  if (!validTheme(theme)) throw new Error('Invalid theme');
  window.localStorage.setItem(themeStorageKey, JSON.stringify(theme));
  applyTheme(theme);
  window.dispatchEvent(new Event(themeChangeEvent));
}

export function initializeTheme() {
  const theme = readTheme();
  applyTheme(validTheme(theme) ? theme : emptyTheme);
}
