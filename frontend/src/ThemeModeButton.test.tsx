// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ThemeModeButton} from './ThemeModeButton';
import {ThemeModeSelector} from './ThemeModeSelector';
import {ThemeSettings} from './ThemeSettings';
import {applyTheme, emptyTheme, initializeTheme, themeStorageKey} from './theme';

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  applyTheme({...emptyTheme, mode: 'dark'});
  document.getElementById('character-forge-theme')?.remove();
  delete document.documentElement.dataset.theme;
});

describe('theme mode button', () => {
  it('cycles all modes and preserves appearance customizations', () => {
    localStorage.setItem(
      themeStorageKey,
      JSON.stringify({...emptyTheme, bodyFont: 'Georgia, serif'}),
    );
    render(<ThemeModeButton onError={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', {name: 'Theme: System. Switch to Light.'}));
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!)).toMatchObject({
      mode: 'light',
      bodyFont: 'Georgia, serif',
    });
    fireEvent.click(screen.getByRole('button', {name: 'Theme: Light. Switch to Dark.'}));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    fireEvent.click(screen.getByRole('button', {name: 'Theme: Dark. Switch to System.'}));
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!).mode).toBe('system');
    expect(
      screen.getByRole('button', {name: 'Theme: System. Switch to Light.'}),
    ).toBeInTheDocument();
  });

  it('stays synchronized with the selector and Appearance settings', () => {
    render(
      <>
        <ThemeModeButton onError={vi.fn()} />
        <ThemeModeSelector />
        <ThemeSettings />
      </>,
    );
    fireEvent.change(screen.getByLabelText('Color mode'), {target: {value: 'light'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    fireEvent.click(screen.getByRole('button', {name: 'Theme: Light. Switch to Dark.'}));
    expect(screen.getByRole('combobox', {name: 'Theme mode'})).toHaveValue('dark');
  });

  it.each([
    {clicks: 1, mode: 'light', label: 'Theme: Light. Switch to Dark.'},
    {clicks: 2, mode: 'dark', label: 'Theme: Dark. Switch to System.'},
    {clicks: 3, mode: 'system', label: 'Theme: System. Switch to Light.'},
  ])('restores $mode after restarting the app', ({clicks, mode, label}) => {
    const {unmount} = render(<ThemeModeButton onError={vi.fn()} />);
    for (let count = 0; count < clicks; count++) {
      fireEvent.click(screen.getByRole('button'));
    }
    unmount();
    applyTheme({...emptyTheme, mode: 'dark'});

    initializeTheme();
    render(<ThemeModeButton onError={vi.fn()} />);

    expect(screen.getByRole('button', {name: label})).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!).mode).toBe(mode);
    if (mode !== 'system') expect(document.documentElement).toHaveAttribute('data-theme', mode);
  });

  it('reports a storage failure without changing modes', () => {
    const onError = vi.fn();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    render(<ThemeModeButton onError={onError} />);
    fireEvent.click(screen.getByRole('button', {name: 'Theme: System. Switch to Light.'}));
    expect(onError).toHaveBeenCalledOnce();
    expect(
      screen.getByRole('button', {name: 'Theme: System. Switch to Light.'}),
    ).toBeInTheDocument();
  });
});
