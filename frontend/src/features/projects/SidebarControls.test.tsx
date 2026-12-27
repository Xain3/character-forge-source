// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import '../../i18n/i18n';
import {SidebarControls} from './SidebarControls';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('reflects the saved order and returns focus to the trigger on Escape', () => {
  const onChange = vi.fn();
  const view = render(<SidebarControls order="hybrid" busy={false} onChange={onChange} />);
  const trigger = screen.getByLabelText('Character sidebar layout');
  fireEvent.click(trigger);
  expect(screen.getByRole('button', {pressed: true})).toHaveTextContent('Hybrid');
  fireEvent.click(screen.getByText('Reference images first'));
  expect(onChange).toHaveBeenCalledWith('images_first');
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  view.rerender(<SidebarControls order="instructions_first" busy={false} onChange={onChange} />);
  const select = screen.getByRole('button', {pressed: true});
  expect(select).toHaveTextContent(/Instructions first/i);
  select.focus();
  fireEvent.keyDown(select, {key: 'Escape'});
  expect(trigger).toHaveFocus();
  expect(trigger.closest('details')).not.toHaveAttribute('open');
});
