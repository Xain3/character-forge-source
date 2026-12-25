// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import styles from '../styles/style.css?raw';
import sidebarStyles from '../styles/character-sidebar.css?raw';
import {SidebarSection} from './SidebarSection';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function renderInstructions() {
  render(
    <SidebarSection
      storageKey="instructions"
      title="Instructions"
      contentId="instructions"
      className="shared"
    >
      <textarea />
    </SidebarSection>,
  );
  return screen.getByRole('button');
}

it('keeps toggling in memory when storage is full', () => {
  const button = renderInstructions();
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(write).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
});

it('keeps the controlled panel available while collapsed', () => {
  const button = renderInstructions();
  const id = button.getAttribute('aria-controls')!;
  fireEvent.click(button);
  expect(document.getElementById(id)?.hidden).toBe(true);
  fireEvent.click(button);
  expect(document.getElementById(id)?.hidden).toBe(false);
});

it('uses the heading font size for instructions', () => {
  render(<style>{styles + sidebarStyles}</style>);
  const button = renderInstructions();
  expect(getComputedStyle(screen.getByText('Instructions')).fontSize).toBe(
    getComputedStyle(button).fontSize,
  );
});
