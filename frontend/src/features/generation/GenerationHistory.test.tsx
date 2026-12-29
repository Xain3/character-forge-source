// @vitest-environment jsdom
import React from 'react';
import '../../i18n/i18n';
import {fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup} from '@testing-library/react';
import {GenerationHistory} from './GenerationHistory';
import type {Run} from '../../workspace/workspaceTypes';

const run = (id: string, status: string): Run => ({
  id,
  status,
  title: id,
  card_id: 'card',
  message: '',
  outputs: [],
  selected: null,
  snapshot: {},
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('generation history visibility', () => {
  it('clears all finished visible runs independently of search and restores cleared runs', () => {
    const change = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(
      <GenerationHistory
        runs={[
          run('done', 'completed'),
          run('failed', 'failed'),
          run('active', 'running'),
          run('hidden', 'completed'),
        ]}
        projectName="Project"
        clearedIds={['hidden']}
        busy={false}
        onVisibilityChange={change}
        searchQuery="done"
        searchFields="name"
        statusLabel={(status) => status}
        onRunAction={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Clear history'}));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('2 finished runs'));
    expect(change).toHaveBeenCalledWith('clear', ['done', 'failed']);
    fireEvent.click(screen.getByRole('button', {name: 'Show cleared'}));
    fireEvent.click(screen.getByRole('button', {name: 'Restore all'}));
    expect(change).toHaveBeenCalledWith('restore', ['hidden']);
  });
  it('shows a cleared run while it is active', () => {
    render(
      <GenerationHistory
        runs={[run('active', 'running')]}
        projectName="Project"
        clearedIds={['active']}
        busy={false}
        onVisibilityChange={vi.fn()}
        searchQuery=""
        searchFields="name"
        statusLabel={(status) => status}
        onRunAction={vi.fn()}
      />,
    );
    expect(screen.getByText('active')).toBeTruthy();
  });
  it('combines status and name filters, targets the matching run and resets status on view change', () => {
    const action = vi.fn();
    render(
      <GenerationHistory
        runs={[
          run('portrait failed', 'failed'),
          run('portrait running', 'running'),
          run('landscape', 'failed'),
          run('portrait archived', 'completed'),
        ]}
        projectName="Project"
        clearedIds={['portrait archived']}
        busy={false}
        onVisibilityChange={vi.fn()}
        searchQuery="portrait"
        searchFields="name"
        statusLabel={(status) => status}
        onRunAction={action}
      />,
    );
    const filter = screen.getByRole('combobox', {name: 'Filter by run status'});
    fireEvent.change(filter, {target: {value: 'failed'}});
    expect(screen.getAllByRole('article')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    expect(action).toHaveBeenCalledWith('portrait failed', 'retry');
    fireEvent.change(filter, {target: {value: 'running'}});
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(action).toHaveBeenCalledWith('portrait running', 'cancel');
    fireEvent.click(screen.getByRole('button', {name: 'Show cleared'}));
    expect(screen.getByText('portrait archived')).toBeTruthy();
  });
});
