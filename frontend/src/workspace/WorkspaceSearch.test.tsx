// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {matchesSearch, WorkspaceSearch, WorkspaceSearchResult} from './WorkspaceSearch';
import '../i18n/i18n';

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

it('cycles the search fields and matches names or tags', () => {
  const onFieldsChange = vi.fn();
  const props = {
    value: '',
    onChange: vi.fn(),
    scope: 'current' as const,
    onScopeChange: vi.fn(),
    onFieldsChange,
  };
  const {rerender} = render(<WorkspaceSearch {...props} fields="name" />);
  fireEvent.click(screen.getByRole('button', {name: 'Searching names only; switch to tags'}));
  expect(onFieldsChange).toHaveBeenLastCalledWith('tag');
  rerender(<WorkspaceSearch {...props} fields="tag" />);
  fireEvent.click(
    screen.getByRole('button', {name: 'Searching tags only; switch to names and tags'}),
  );
  expect(onFieldsChange).toHaveBeenLastCalledWith('both');
  rerender(<WorkspaceSearch {...props} fields="both" />);
  fireEvent.click(screen.getByRole('button', {name: 'Searching names and tags; switch to names'}));
  expect(onFieldsChange).toHaveBeenLastCalledWith('name');
  expect(matchesSearch('Landscape', ['Portrait'], 'portrait', 'name')).toBe(false);
  expect(matchesSearch('Landscape', ['Portrait'], 'portrait', 'tag')).toBe(true);
  expect(matchesSearch('Portrait', [], 'portrait', 'both')).toBe(true);
});

it('keeps a preview open over the popup and dismisses it with Escape', () => {
  vi.useFakeTimers();
  try {
    render(
      <WorkspaceSearchResult
        item={{id: 'one', name: 'One', preview: {description: 'Details'}}}
        onClick={() => {}}
      />,
    );
    const button = screen.getByRole('button', {name: 'One'});
    act(() => button.focus());
    act(() => vi.advanceTimersByTime(500));
    const preview = screen.getByRole('tooltip');
    fireEvent.pointerLeave(button.parentElement!);
    act(() => vi.advanceTimersByTime(100));
    fireEvent.pointerEnter(preview);
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole('tooltip')).toBeVisible();
    fireEvent.keyDown(button, {key: 'Escape'});
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(button).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
});
