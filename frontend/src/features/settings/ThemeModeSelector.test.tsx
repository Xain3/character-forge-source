// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ThemeModeSelector} from './ThemeModeSelector';
import {ThemeSettings} from './ThemeSettings';
import {applyTheme, emptyTheme, themeStorageKey} from './theme';

afterEach(() => {
  cleanup();
  localStorage.clear();
  applyTheme({...emptyTheme, mode: 'dark'});
  document.getElementById('character-forge-theme')?.remove();
  delete document.documentElement.dataset.theme;
});

describe('theme mode selector', () => {
  it('switches modes immediately while preserving the saved appearance', () => {
    localStorage.setItem(
      themeStorageKey,
      JSON.stringify({...emptyTheme, bodyFont: 'Georgia, serif'}),
    );
    render(<ThemeModeSelector />);

    fireEvent.change(screen.getByRole('combobox', {name: 'Theme mode'}), {
      target: {value: 'light'},
    });

    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!)).toMatchObject({
      mode: 'light',
      bodyFont: 'Georgia, serif',
    });
  });

  it('tracks mode changes applied from Appearance settings', () => {
    render(
      <>
        <ThemeModeSelector />
        <ThemeSettings />
      </>,
    );

    fireEvent.change(screen.getByLabelText('Color mode'), {target: {value: 'light'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));

    expect(screen.getByRole('combobox', {name: 'Theme mode'})).toHaveValue('light');
  });
});
