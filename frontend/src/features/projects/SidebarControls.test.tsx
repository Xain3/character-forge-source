// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import '../../i18n/i18n';
import {SidebarSection} from '../../workspace/SidebarSection';
import {SidebarControls} from './SidebarControls';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('reflects the saved order and returns focus to the trigger on Escape', () => {
  const onChange = vi.fn();
  const view = render(
    <SidebarControls order="hybrid" busy={false} hasProject onChange={onChange} />,
  );
  const trigger = screen.getByLabelText('Customize character sidebar');
  fireEvent.click(trigger);
  const select = screen.getByLabelText('Character sidebar order');
  expect(select).toHaveValue('hybrid');
  fireEvent.change(select, {target: {value: 'images_first'}});
  expect(onChange).toHaveBeenCalledWith('images_first');
  view.rerender(
    <SidebarControls order="instructions_first" busy={false} hasProject onChange={onChange} />,
  );
  expect(select).toHaveValue('instructions_first');
  select.focus();
  fireEvent.keyDown(select, {key: 'Escape'});
  expect(trigger).toHaveFocus();
  expect(trigger.closest('details')).not.toHaveAttribute('open');
});

it('bulk changes only the active viewport and survives a remount', () => {
  const media = Object.assign(new EventTarget(), {matches: true});
  vi.stubGlobal('matchMedia', () => media);
  localStorage.setItem('character-forge:sidebar-sections', JSON.stringify({source: true}));
  function content() {
    return (
      <>
        <SidebarControls order="hybrid" busy={false} hasProject onChange={vi.fn()} />
        <SidebarSection storageKey="source" title="Source" contentId="source">
          Content
        </SidebarSection>
        <SidebarSection storageKey="instructions" title="Instructions" contentId="instructions">
          Content
        </SidebarSection>
      </>
    );
  }
  const view = render(content());
  fireEvent.click(screen.getByLabelText('Customize character sidebar'));
  fireEvent.click(screen.getByRole('button', {name: 'Expand all sections'}));
  expect(screen.getByRole('button', {name: 'Source'})).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('button', {name: 'Collapse all sections'}));
  expect(screen.getByRole('button', {name: 'Instructions'})).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(JSON.parse(localStorage.getItem('character-forge:sidebar-sections')!)).toEqual({
    source: true,
  });
  view.unmount();
  render(content());
  expect(screen.getByRole('button', {name: 'Source'})).toHaveAttribute('aria-expanded', 'false');
});
