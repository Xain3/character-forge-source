// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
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
        {id: 'child', name: 'Child', marker: {color: 'rose', shapes: ['star']}},
        {id: 'leaf', name: 'Grandchild', marker: {color: 'blue', shapes: ['moon']}},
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
  expect(
    within(dialog).getByRole('img', {name: 'Rose marker: Star'}).closest('li'),
  ).toHaveTextContent('Child');
  expect(
    within(dialog).getByRole('img', {name: 'Blue marker: Moon'}).closest('li'),
  ).toHaveTextContent('Grandchild');
  const move = within(dialog).getByRole('button', {name: 'Move to trash'});
  await waitFor(() => expect(move).toBeEnabled());
  fireEvent.click(move);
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
    affected: [{id: 'child', name: 'Child', marker: {color: 'rose', shapes: ['star']}}],
    boundary: [],
    blockers: [{id: 'child', name: 'Child', reason: 'missing_reference'}],
    version: 'v',
  });
  render(<BulkCharacterTrash ids={['root']} onClose={() => {}} onDone={async () => {}} />);
  expect(await screen.findByRole('img', {name: 'Rose marker: Star'})).toBeInTheDocument();
  expect(await screen.findByText(/A reference file is missing or unavailable/)).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Move to trash'})).toBeDisabled();
});

it('lists snapshot failures and requires one explicit confirmation', async () => {
  const failure = Object.assign(new Error('snapshot failed'), {
    detail: {
      code: 'recovery_snapshot_failed',
      token: 'failure-token',
      failures: [
        {id: 'one', name: 'One', reason: 'Missing image.', fallback_captured_at: null},
        {
          id: 'two',
          name: 'Two',
          reason: 'Disk full.',
          fallback_captured_at: '2026-01-02T00:00:00Z',
        },
      ],
    },
  });
  vi.mocked(api)
    .mockResolvedValueOnce({
      selected: [
        {id: 'one', name: 'One'},
        {id: 'two', name: 'Two'},
      ],
      affected: [],
      boundary: [],
      blockers: [],
      version: 'v',
    })
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ok: true});
  const done = vi.fn(async () => {});
  render(<BulkCharacterTrash ids={['one', 'two']} onClose={() => {}} onDone={done} />);
  const move = screen.getByRole('button', {name: 'Move to trash'});
  await waitFor(() => expect(move).toBeEnabled());
  fireEvent.click(move);
  expect(api).toHaveBeenLastCalledWith(
    '/projects/bulk-trash/apply',
    'POST',
    expect.not.objectContaining({snapshot_failure_token: expect.anything()}),
  );
  expect(await screen.findByText(/One: Missing image/)).toBeTruthy();
  expect(screen.getByText(/Two: Disk full/)).toBeTruthy();
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Move to trash anyway'}));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(api).toHaveBeenLastCalledWith('/projects/bulk-trash/apply', 'POST', {
    project_ids: ['one', 'two'],
    folder_review: undefined,
    expected_version: 'v',
    detach_ids: [],
    confirmed: true,
    snapshot_failure_token: 'failure-token',
  });
});
