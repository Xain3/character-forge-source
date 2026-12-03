// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ThemeSettings} from './ThemeSettings';
import {initializeTheme, themeStorageKey} from './theme';

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.getElementById('character-forge-theme')?.remove();
  vi.restoreAllMocks();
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
    expect(style.textContent).toContain('.modal { border-radius: 20px; }');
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
