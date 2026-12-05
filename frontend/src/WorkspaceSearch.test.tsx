// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {WorkspaceSearch} from './WorkspaceSearch';
import './i18n';

afterEach(cleanup);

it('supports fixed and collapsible search controls', () => {
  const onChange = vi.fn();
  const onScopeChange = vi.fn();
  const props = {value: '', onChange, scope: 'current' as const, onScopeChange};
  const {rerender} = render(<WorkspaceSearch {...props} />);
  expect(screen.getByRole('searchbox', {name: 'Search workspace by name'})).toBeVisible();
  expect(screen.getByRole('button', {name: 'Search all sections'})).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  expect(onScopeChange).toHaveBeenCalledWith('all');
  rerender(<WorkspaceSearch {...props} scope="all" />);
  expect(screen.getByRole('button', {name: 'Search all sections'})).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  fireEvent.click(screen.getByRole('button', {name: 'Search all sections'}));
  expect(onScopeChange).toHaveBeenCalledWith('current');
  rerender(<WorkspaceSearch {...props} collapsible />);
  // The expanded control remains open when its presentation changes.
  fireEvent.keyDown(screen.getByRole('searchbox'), {key: 'Escape'});
  expect(screen.getByRole('button', {name: 'Open workspace search'})).toHaveFocus();
  fireEvent.click(screen.getByRole('button', {name: 'Open workspace search'}));
  expect(screen.getByRole('searchbox')).toHaveFocus();
  fireEvent.click(screen.getByRole('button', {name: 'Close workspace search'}));
  expect(screen.getByRole('button', {name: 'Open workspace search'})).toHaveFocus();
  fireEvent.click(screen.getByRole('button', {name: 'Open workspace search'}));
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'Pose'}});
  expect(onChange).toHaveBeenCalledWith('Pose');
});
