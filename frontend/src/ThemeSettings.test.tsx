// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ThemeSettings} from './ThemeSettings';
import {applyTheme, emptyTheme, initializeTheme, themeStorageKey} from './theme';

afterEach(() => {
  cleanup();
  localStorage.clear();
  applyTheme({...emptyTheme, mode: 'dark'});
  document.getElementById('character-forge-theme')?.remove();
  document.getElementById('character-forge-custom-theme')?.remove();
  delete document.documentElement.dataset.theme;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('appearance settings', () => {
  it('applies and restores saved font, color and component styles, then resets them', () => {
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText('Body font stack'), {target: {value: 'Georgia, serif'}});
    fireEvent.change(screen.getByLabelText('Accent color'), {target: {value: '#123456'}});
    fireEvent.change(screen.getByLabelText('Button corner radius'), {target: {value: '12px'}});
    fireEvent.click(screen.getByText('Advanced styles'));
    fireEvent.change(screen.getByLabelText('Theme CSS'), {
      target: {value: '.modal { border-radius: 20px; }'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    const style = document.getElementById('character-forge-theme')!;
    expect(style.textContent).toContain('--font-body: Georgia, serif');
    expect(style.textContent).toContain('--color-accent: #123456');
    for (const property of [
      '--color-accent-hover',
      '--color-accent-muted',
      '--color-focus',
      '--color-border-selected',
    ]) {
      expect(style.textContent).toContain(`${property}: var(--color-accent)`);
    }
    expect(style.textContent).toContain('--radius-button: 12px');
    expect(document.getElementById('character-forge-custom-theme')?.textContent).toContain(
      '.modal { border-radius: 20px; }',
    );
    style.remove();
    initializeTheme();
    expect(document.getElementById('character-forge-theme')?.textContent).toContain(
      'Georgia, serif',
    );
    fireEvent.click(screen.getByRole('button', {name: 'Reset appearance'}));
    expect(document.getElementById('character-forge-theme')?.textContent).not.toContain('Georgia');
    expect(document.getElementById('character-forge-theme')?.textContent).not.toContain(
      '--color-focus',
    );
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!).css).toBe('');
  });

  it('persists light and dark modes while preserving customizations', () => {
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText('Body font stack'), {target: {value: 'Georgia, serif'}});
    fireEvent.change(screen.getByLabelText('Color mode'), {target: {value: 'light'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!)).toMatchObject({
      mode: 'light',
      bodyFont: 'Georgia, serif',
    });
    document.documentElement.removeAttribute('data-theme');
    initializeTheme();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    fireEvent.change(screen.getByLabelText('Color mode'), {target: {value: 'dark'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!)).toMatchObject({
      mode: 'dark',
      bodyFont: 'Georgia, serif',
    });
    fireEvent.click(screen.getByRole('button', {name: 'Reset appearance'}));
    expect(screen.getByLabelText('Color mode')).toHaveValue('system');
    expect(screen.getByLabelText('Body font stack')).toHaveValue('');
  });

  it('keeps existing saved themes and defaults missing or invalid modes to system', () => {
    localStorage.setItem(
      themeStorageKey,
      JSON.stringify({bodyFont: 'Georgia, serif', css: ':root { --radius-card: 5px; }'}),
    );
    initializeTheme();
    render(<ThemeSettings />);
    expect(screen.getByLabelText('Color mode')).toHaveValue('system');
    expect(screen.getByLabelText('Body font stack')).toHaveValue('Georgia, serif');
    expect(document.getElementById('character-forge-custom-theme')).toHaveTextContent(
      '--radius-card: 5px',
    );
    localStorage.setItem(themeStorageKey, JSON.stringify({mode: 'unknown'}));
    initializeTheme();
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('follows system changes until an explicit mode is applied', () => {
    let dark = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        get matches() {
          return dark;
        },
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      })),
    );
    const setSystemMode = (value: boolean) => {
      dark = value;
      listeners.forEach((listener) => listener());
    };

    initializeTheme();
    render(<ThemeSettings />);
    expect(screen.getByLabelText('Color mode')).toHaveValue('system');
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    fireEvent.change(screen.getByLabelText('Body font stack'), {target: {value: 'Georgia, serif'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    expect(JSON.parse(localStorage.getItem(themeStorageKey)!)).toMatchObject({
      mode: 'system',
      bodyFont: 'Georgia, serif',
    });
    expect(listeners.size).toBe(1);
    setSystemMode(true);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.getElementById('character-forge-theme')).toHaveTextContent('Georgia, serif');

    fireEvent.change(screen.getByLabelText('Color mode'), {target: {value: 'light'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    expect(listeners.size).toBe(0);
    setSystemMode(false);
    setSystemMode(true);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');

    fireEvent.click(screen.getByRole('button', {name: 'Reset appearance'}));
    expect(screen.getByLabelText('Color mode')).toHaveValue('system');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    setSystemMode(false);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });

  it('prevents Enter in appearance inputs from submitting the surrounding form', () => {
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <ThemeSettings />
        <button type="submit">Save settings</button>
      </form>,
    );
    const input = screen.getByLabelText('Body font stack');
    expect(fireEvent.keyDown(input, {key: 'Enter'})).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Advanced styles'));
    expect(fireEvent.keyDown(screen.getByLabelText('Theme CSS'), {key: 'Enter'})).toBe(true);
  });

  it('keeps CSS imports first in a separate stylesheet after generated tokens', () => {
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText('Button corner radius'), {target: {value: '4px 8px'}});
    fireEvent.click(screen.getByText('Advanced styles'));
    const css = '@import url("fonts.css");\n:root { --radius-button: 3px; }';
    fireEvent.change(screen.getByLabelText('Theme CSS'), {target: {value: css}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    const tokens = document.getElementById('character-forge-theme')!;
    const custom = document.getElementById('character-forge-custom-theme')!;
    expect(tokens.textContent).toContain('--radius-button: 4px 8px');
    expect(tokens.nextElementSibling).toBe(custom);
    expect(custom.textContent).toBe(css);
    initializeTheme();
    expect(tokens.nextElementSibling).toBe(custom);
  });

  it('rejects invalid values and leaves the applied theme unchanged', () => {
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText('Accent color'), {target: {value: 'not-a-color'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter valid');
    expect(localStorage.getItem(themeStorageKey)).toBeNull();
    expect(document.getElementById('character-forge-theme')).toBeNull();
  });

  it('reports a storage failure without applying the draft', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('unavailable');
    });
    render(<ThemeSettings />);
    fireEvent.change(screen.getByLabelText('Body font stack'), {target: {value: 'Georgia, serif'}});
    fireEvent.click(screen.getByRole('button', {name: 'Apply appearance'}));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
    expect(document.getElementById('character-forge-theme')).toBeNull();
  });
});
