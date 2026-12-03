// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {RunAllButton} from './RunAllButton';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Run all confirmation', () => {
  const cards = ['a', 'b'];
  const runs = [{card_id: 'a', outputs: ['image']}];
  it('runs immediately if no images exist', async () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    render(
      <RunAllButton
        projectId="p"
        cardIds={cards}
        runs={[]}
        busy={false}
        onRun={onRun}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    await waitFor(() => expect(onRun).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('recommends running missing cards and allows cancelling', async () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    render(
      <RunAllButton
        projectId="p"
        cardIds={cards}
        runs={runs}
        busy={false}
        onRun={onRun}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    const dialog = screen.getByRole('dialog', {name: 'Existing images found'});
    const missing = within(dialog).getByRole('button', {name: 'Run missing only Recommended'});
    expect(document.activeElement).toBe(missing);
    fireEvent.click(within(dialog).getByRole('button', {name: 'Close dialog'}));
    expect(onRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    fireEvent.click(screen.getByRole('button', {name: 'Run missing only Recommended'}));
    await waitFor(() => expect(onRun).toHaveBeenCalledWith(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('runs all without exporting when explicitly chosen', async () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(
      <RunAllButton
        projectId="p"
        cardIds={cards}
        runs={runs}
        busy={false}
        onRun={onRun}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    fireEvent.click(screen.getByRole('button', {name: 'Run all without export'}));
    await waitFor(() => expect(onRun).toHaveBeenCalledWith(false));
    expect(fetch).not.toHaveBeenCalled();
  });
  it('downloads the export before running all and stops if export fails', async () => {
    const onRun = vi.fn().mockResolvedValue(undefined);
    const filename = 'Café_2026-11-25_01-00-33Z_1-card.zip';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ok: false})
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
        }),
        blob: async () => new Blob(['zip']),
      });
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {createObjectURL: vi.fn(() => 'blob:export'), revokeObjectURL: vi.fn()}),
    );
    const downloaded: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloaded.push(this.download);
    });
    render(
      <RunAllButton
        projectId="p"
        cardIds={cards}
        runs={runs}
        busy={false}
        onRun={onRun}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    fireEvent.click(screen.getByRole('button', {name: 'Export assets and run all'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not export images');
    expect(onRun).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Export assets and run all'}));
    await waitFor(() => expect(onRun).toHaveBeenCalledWith(false));
    expect(fetch).toHaveBeenCalledWith('/api/projects/p/export');
    expect(click).toHaveBeenCalledOnce();
    expect(downloaded).toEqual([filename]);
  });
  it('keeps the dialog open when generation fails', async () => {
    const onRun = vi.fn().mockRejectedValue(new Error('Select a result in the gallery'));
    render(
      <RunAllButton
        projectId="p"
        cardIds={cards}
        runs={runs}
        busy={false}
        onRun={onRun}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Run all'}));
    fireEvent.click(screen.getByRole('button', {name: 'Run missing only Recommended'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Select a result in the gallery');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
