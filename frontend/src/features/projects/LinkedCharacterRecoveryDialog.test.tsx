// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '../../i18n/i18n';
import {api} from '../../shared/api';
import {LinkedCharacterRecoveryDialog} from './LinkedCharacterRecoveryDialog';

vi.mock('../../shared/api', () => ({api: vi.fn()}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('offers a source restore and a snapshot recovery with explicit missing-tag choices', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({
      version: 'review-v1',
      character: {id: 'child', name: 'Child', marker: {color: 'rose', shapes: ['star']}},
      source_chain: [
        {id: 'child', name: 'Child', trashed: true},
        {id: 'root', name: 'Root', trashed: true, marker: {color: 'blue', shapes: ['moon']}},
      ],
      source_chain_available: true,
      source_chain_error: null,
      snapshot_available: true,
      snapshot_error: null,
      snapshot_captured_at: '2026-01-02T00:00:00Z',
      missing_tags: [
        {id: 'old-tag', name: 'Red', matching_tag: {id: 'new-tag', name: 'Red'}},
        {id: 'gone-tag', name: 'Rare', matching_tag: null},
      ],
      available_folders: [{id: 'folder', name: 'Family'}],
    })
    .mockResolvedValueOnce({id: 'child'});
  const done = vi.fn(async () => {});
  render(<LinkedCharacterRecoveryDialog id="child" onClose={() => {}} onDone={done} />);
  const dialog = screen.getByRole('dialog');
  expect(await within(dialog).findByText(/complete independent snapshot/)).toBeInTheDocument();
  expect(within(dialog).getByRole('img', {name: 'Rose marker: Star'})).toBeInTheDocument();
  expect(
    within(dialog).getByRole('img', {name: 'Blue marker: Moon'}).closest('li'),
  ).toHaveTextContent('Root');
  fireEvent.click(within(dialog).getByLabelText('Family'));
  fireEvent.change(within(dialog).getByLabelText('Red'), {target: {value: 'skip'}});
  fireEvent.change(within(dialog).getByLabelText('Rare'), {target: {value: 'skip'}});
  fireEvent.click(
    within(dialog).getByRole('button', {name: 'Recover independently from snapshot'}),
  );
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(api).toHaveBeenLastCalledWith('/projects/child/restore/snapshot', 'POST', {
    expected_version: 'review-v1',
    folder_ids: [],
    confirmed: true,
    tag_choices: {'old-tag': 'skip', 'gone-tag': 'skip'},
  });
});

it('keeps keyboard focus within all recovery controls', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    version: 'v1',
    character: {id: 'child', name: 'Child'},
    source_chain: [],
    source_chain_available: true,
    source_chain_error: null,
    snapshot_available: true,
    snapshot_error: null,
    snapshot_captured_at: null,
    missing_tags: [{id: 'tag', name: 'Red', matching_tag: null}],
    available_folders: [{id: 'folder', name: 'Family'}],
  });
  render(<LinkedCharacterRecoveryDialog id="child" onClose={() => {}} onDone={async () => {}} />);
  const folder = await screen.findByLabelText('Family');
  const tag = screen.getByLabelText('Red');
  const last = screen.getByRole('button', {name: 'Recover independently from snapshot'});
  await waitFor(() => expect(last).toBeEnabled());
  folder.focus();
  fireEvent.keyDown(folder, {key: 'Tab', shiftKey: true});
  expect(last).toHaveFocus();
  fireEvent.keyDown(last, {key: 'Tab'});
  expect(folder).toHaveFocus();
  tag.focus();
  const event = new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true});
  tag.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});
