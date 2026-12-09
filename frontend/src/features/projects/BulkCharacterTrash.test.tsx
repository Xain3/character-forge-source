// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '../../i18n/i18n';
import {BulkCharacterTrash} from './BulkCharacterTrash';
import {api} from '../../shared/api';

vi.mock('../../shared/api', () => ({api: vi.fn()}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('reviews selected characters and submits the reviewed boundaries', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({
      selected: [{id: 'root', name: 'Root'}],
      affected: [
        {id: 'root', name: 'Root'},
        {id: 'child', name: 'Child'},
        {id: 'leaf', name: 'Grandchild'},
      ],
      boundary: [
        {id: 'child', name: 'Child', descendants: ['leaf'], card_count: 1, reference_count: 2},
      ],
      blockers: [],
      version: 'review-version',
    })
    .mockResolvedValueOnce({ok: true});
  const done = vi.fn(async () => {});
  render(<BulkCharacterTrash ids={['root']} onClose={() => {}} onDone={done} />);
  const dialog = screen.getByRole('dialog');
  expect(await within(dialog).findByText('Root')).toBeTruthy();
  expect(within(dialog).getByText(/Child/)).toBeTruthy();
  expect(within(dialog).getByText('Linked descendants: Grandchild')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', {name: 'Move to trash'}));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(api).toHaveBeenLastCalledWith('/projects/bulk-trash/apply', 'POST', {
    project_ids: ['root'],
    folder_review: undefined,
    expected_version: 'review-version',
    detach_ids: ['child'],
    confirmed: true,
  });
});

it('blocks confirmation when a required reference is missing', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    selected: [{id: 'root', name: 'Root'}],
    affected: [],
    boundary: [],
    blockers: [{id: 'child', name: 'Child', reason: 'missing_reference'}],
    version: 'v',
  });
  render(<BulkCharacterTrash ids={['root']} onClose={() => {}} onDone={async () => {}} />);
  expect(await screen.findByText(/A reference file is missing or unavailable/)).toBeTruthy();
  expect((screen.getByRole('button', {name: 'Move to trash'}) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
