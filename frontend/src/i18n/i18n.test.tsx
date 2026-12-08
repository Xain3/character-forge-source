// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import i18n, {applyFrontendDefault} from './i18n';
import diagnosticsI18n from './diagnosticsI18n';
import {RunAllButton} from '../features/generation/RunAllButton';
import {CardOptions} from '../features/cards/CardOptions';
import {LanguageSettings} from '../features/settings/LanguageSettings';

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
  await diagnosticsI18n.changeLanguage('en');
  i18n.removeResourceBundle('fr', 'translation');
  diagnosticsI18n.removeResourceBundle('fr', 'translation');
  window.localStorage.clear();
});

describe('interface translations', () => {
  it('renders singular and plural messages with interpolated counts', () => {
    const props = {projectId: 'p', busy: false, onRun: vi.fn(), onError: vi.fn()};
    const {rerender} = render(
      <RunAllButton {...props} cardIds={['a']} runs={[{card_id: 'a', outputs: ['image']}]} />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    expect(
      screen.getByText('1 of 1 card already has generated images. What would you like to do?'),
    ).toBeInTheDocument();
    rerender(
      <RunAllButton {...props} cardIds={['a', 'b']} runs={[{card_id: 'a', outputs: ['image']}]} />,
    );
    expect(
      screen.getByText('1 of 2 cards already have generated images. What would you like to do?'),
    ).toBeInTheDocument();
  });

  it('updates translated UI when the language changes and falls back to English', async () => {
    i18n.addResourceBundle('fr', 'translation', {runAll: {button: 'Tout lancer'}}, true, true);
    render(
      <RunAllButton
        projectId="p"
        cardIds={['a']}
        runs={[{card_id: 'a', outputs: ['image']}]}
        busy={false}
        onRun={vi.fn()}
        onError={vi.fn()}
      />,
    );
    await act(async () => {
      await i18n.changeLanguage('fr');
    });
    expect(document.documentElement.lang).toBe('fr');
    fireEvent.click(screen.getByRole('button', {name: 'Tout lancer'}));
    expect(screen.getByRole('dialog', {name: 'Existing images found'})).toBeInTheDocument();
  });

  it('hides diagnostics until debug mode and never shows backend language', async () => {
    const {rerender} = render(<LanguageSettings onError={vi.fn()} />);
    expect(screen.queryByLabelText('Frontend diagnostic language')).toBeNull();
    expect(screen.queryByLabelText('Backend language')).toBeNull();
    fireEvent.change(screen.getByLabelText('Interface language'), {target: {value: 'en'}});
    expect(window.localStorage.getItem('character-forge:frontend-language')).toBe('en');
    expect(window.localStorage.getItem('character-forge:diagnostic-language')).toBeNull();
    rerender(<LanguageSettings debugMode onError={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Frontend diagnostic language'), {
      target: {value: 'en'},
    });
    expect(window.localStorage.getItem('character-forge:diagnostic-language')).toBe('en');
    expect(screen.queryByLabelText('Backend language')).toBeNull();
  });

  it('applies the configured interface default only when no browser preference exists', async () => {
    const change = vi.spyOn(i18n, 'changeLanguage');
    try {
      await applyFrontendDefault('en');
      expect(change).toHaveBeenCalledWith('en');
      change.mockClear();
      window.localStorage.setItem('character-forge:frontend-language', 'en');
      await applyFrontendDefault('en');
      expect(change).not.toHaveBeenCalled();
      await expect(applyFrontendDefault('xx')).rejects.toThrow(
        'Unsupported configured interface language',
      );
    } finally {
      change.mockRestore();
    }
  });

  it('keeps diagnostic language independent of user-visible errors', async () => {
    diagnosticsI18n.addResourceBundle(
      'fr',
      'translation',
      {projectRefreshFailed: 'Erreur de mise à jour.'},
      true,
      true,
    );
    i18n.addResourceBundle(
      'fr',
      'translation',
      {runAll: {exportFailed: 'Erreur de téléchargement.'}},
      true,
      true,
    );
    const fetch = vi.fn().mockResolvedValue({ok: false});
    vi.stubGlobal('fetch', fetch);
    try {
      render(
        <RunAllButton
          projectId="p"
          cardIds={['a']}
          runs={[{card_id: 'a', outputs: ['image']}]}
          busy={false}
          onRun={vi.fn()}
          onError={vi.fn()}
        />,
      );
      await act(async () => {
        await diagnosticsI18n.changeLanguage('fr');
      });
      expect(diagnosticsI18n.t('projectRefreshFailed')).toBe('Erreur de mise à jour.');
      expect(i18n.language).toBe('en');
      fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
      fireEvent.click(screen.getByRole('button', {name: 'Export assets and run all'}));
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not export images.');
      await act(async () => {
        await i18n.changeLanguage('fr');
      });
      expect(diagnosticsI18n.language).toBe('fr');
      expect(i18n.t('runAll.exportFailed')).toBe('Erreur de téléchargement.');
      await act(async () => {
        await diagnosticsI18n.changeLanguage('en');
      });
      expect(i18n.language).toBe('fr');
      expect(diagnosticsI18n.t('projectRefreshFailed')).toBe(
        'Could not refresh the project after an update.',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('interpolates user text without treating it as markup', () => {
    render(
      <CardOptions
        title="<Hero>"
        hasParent={false}
        busy={false}
        onDelete={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Options for <Hero>'}));
    fireEvent.click(screen.getByRole('menuitem', {name: 'Delete card'}));
    expect(
      screen.getByText('Delete <Hero>? Generated images and run history will remain.'),
    ).toBeInTheDocument();
  });
});
