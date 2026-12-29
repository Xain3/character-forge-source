// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import styles from '../styles/style.css?raw';
import sidebarStyles from '../styles/character-sidebar.css?raw';
import {SidebarSection, useSidebarSections} from './SidebarSection';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function Instructions() {
  const sections = useSidebarSections();
  return (
    <SidebarSection
      {...sections.instructions}
      title="Instructions"
      contentId="instructions"
      className="shared"
    >
      <textarea />
    </SidebarSection>
  );
}
function renderInstructions() {
  render(<Instructions />);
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
it('bulk changes only the active viewport and survives a remount', () => {
  const media = Object.assign(new EventTarget(), {matches: true});
  vi.stubGlobal('matchMedia', () => media);
  localStorage.setItem('character-forge:sidebar-sections', JSON.stringify({source: true}));
  function Content() {
    const sections = useSidebarSections();
    return (
      <>
        <button onClick={sections.toggleAll}>
          {sections.anyOpen ? 'Collapse all' : 'Expand all'}
        </button>
        <SidebarSection {...sections.source} title="Source" contentId="source">
          Content
        </SidebarSection>
        <SidebarSection {...sections.instructions} title="Instructions" contentId="instructions">
          Content
        </SidebarSection>
      </>
    );
  }
  const view = render(<Content />);
  fireEvent.click(screen.getByText('Collapse all'));
  fireEvent.click(screen.getByText('Expand all'));
  expect(screen.getByRole('button', {name: 'Source'}).getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByText('Source'));
  fireEvent.click(screen.getByText('Collapse all'));
  view.unmount();
  render(<Content />);
  expect(screen.getByText('Expand all')).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('character-forge:sidebar-sections')!)).toEqual({
    source: true,
  });
});
