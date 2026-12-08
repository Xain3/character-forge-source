// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {App, api} from '../main';
import i18n, {formatDate, formatList, formatNumber, InterfaceError, interfaceError} from './i18n';
import diagnosticsI18n from './diagnosticsI18n';
import {LanguageSettings} from '../features/settings/LanguageSettings';

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18n.changeLanguage('en');
  i18n.removeResourceBundle('fr', 'translation');
  window.localStorage.clear();
});

describe('interface locale routing', () => {
  it('formats numbers, dates and lists with the selected interface locale', async () => {
    await i18n.changeLanguage('fr');
    expect(formatNumber(1234.5)).toBe(new Intl.NumberFormat('fr').format(1234.5));
    const options: Intl.DateTimeFormatOptions = {dateStyle: 'long', timeZone: 'UTC'};
    expect(formatDate('2026-11-23T12:00:00Z', options)).toBe(
      new Intl.DateTimeFormat('fr', options).format(new Date('2026-11-23T12:00:00Z')),
    );
    expect(formatList(['A', 'B', 'C'])).toBe('A, B et C');
    expect(formatDate('invalid')).toBe('Unknown date');
    expect(diagnosticsI18n.language).toBe('en');
  });

  it('localizes frontend errors and document title, and preserves backend details verbatim', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        common: {pageTitle: 'Atelier de personnages'},
        errors: {requestFailed: 'Échec de la requête', invalidParameters: 'JSON non valide.'},
      },
      true,
      true,
    );
    const error = new InterfaceError('errors.invalidParameters');
    await act(async () => {
      await i18n.changeLanguage('fr');
    });
    expect(interfaceError(error)).toBe('JSON non valide.');
    expect(interfaceError(new TypeError('Failed to fetch'))).toBe('Échec de la requête');
    expect(interfaceError(new DOMException('Storage is unavailable', 'SecurityError'))).toBe(
      'Échec de la requête',
    );
    expect(interfaceError(new Error('errors.requestFailed'))).toBe('errors.requestFailed');
    expect(document.title).toBe('Atelier de personnages');
    expect(document.documentElement.lang).toBe('fr');
    expect(diagnosticsI18n.language).toBe('en');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({detail: 'Provider says: errors.requestFailed'}),
      }),
    );
    await expect(api('/projects')).rejects.toThrow('Provider says: errors.requestFailed');
  });

  it('updates an already displayed frontend request failure when interface language changes', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {errors: {requestFailed: 'Échec de la requête'}},
      true,
      true,
    );
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Request failed');
    await act(async () => {
      await i18n.changeLanguage('fr');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Échec de la requête');
    expect(diagnosticsI18n.language).toBe('en');
    expect(window.localStorage.getItem('character-forge:diagnostic-language')).toBeNull();
    expect(window.localStorage.getItem('character-forge:backend-language')).toBeNull();
    expect(screen.getByRole('button', {name: 'Settings'})).toBeInTheDocument();
  });

  it('routes browser preference failures through the interface catalog, not diagnostics', async () => {
    i18n.addResourceBundle(
      'fr',
      'translation',
      {languageSettings: {changeFailed: 'Impossible de changer la langue.'}},
      true,
      true,
    );
    await i18n.changeLanguage('fr');
    const onError = vi.fn();
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Browser-specific storage failure');
    });
    try {
      render(<LanguageSettings debugMode onError={onError} />);
      fireEvent.change(screen.getByLabelText('Frontend diagnostic language'), {
        target: {value: 'en'},
      });
      await waitFor(() => expect(onError).toHaveBeenCalled());
      expect(interfaceError(onError.mock.calls[0][0])).toBe('Impossible de changer la langue.');
      expect(diagnosticsI18n.language).toBe('en');
    } finally {
      storage.mockRestore();
    }
  });
});
