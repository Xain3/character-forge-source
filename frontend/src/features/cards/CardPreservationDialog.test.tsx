// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '../../i18n/i18n';
import {CardPreservationDialog} from './CardPreservationDialog';

afterEach(() => cleanup());
it('defaults to preserving, explains blockers and submits per-branch choices', async () => {
  const confirm = vi.fn(async () => {});
  render(
    <CardPreservationDialog
      name="Portrait"
      preview={{
        versions: {root: 'r'},
        dependents: [
          {id: 'a', name: 'Alpha'},
          {id: 'b', name: 'Beta'},
        ],
        branches: [
          {
            id: 'a',
            name: 'Alpha',
            visible: true,
            blockers: [
              {id: 'grand', name: 'Grandchild', reasons: ['local_changes', 'active_connections']},
            ],
          },
          {id: 'b', name: 'Beta', visible: false, blockers: []},
        ],
      }}
      onConfirm={confirm}
      onClose={() => {}}
    />,
  );
  const alpha = screen.getByRole('group', {name: 'Alpha'});
  const beta = screen.getByRole('group', {name: 'Beta'});
  expect(document.activeElement).toBe(within(alpha).getByLabelText('Preserve the card'));
  expect((within(alpha).getByLabelText('Preserve the card') as HTMLInputElement).checked).toBe(
    true,
  );
  expect((within(alpha).getByLabelText('Remove the card') as HTMLInputElement).disabled).toBe(true);
  expect(
    within(alpha).getByText(
      'This card cannot be removed from Alpha while descendant work depends on it. Choose “Preserve the card” to keep it in this branch, or resolve the listed work first:',
    ),
  ).toBeTruthy();
  expect(
    within(alpha).getByText(
      'Grandchild has local changes or frozen fields and connected active cards.',
    ),
  ).toBeTruthy();
  expect(within(beta).getByText('This card is already hidden in this branch.')).toBeTruthy();
  fireEvent.click(within(beta).getByLabelText('Remove the card'));
  fireEvent.click(screen.getByRole('button', {name: 'Apply choices and remove'}));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith({a: 'preserve', b: 'remove'}));
});

it('keeps choices visible if the reviewed state is stale', async () => {
  const close = vi.fn();
  render(
    <CardPreservationDialog
      name="Portrait"
      preview={{
        versions: {root: 'old'},
        dependents: [],
        branches: [{id: 'a', name: 'Alpha', visible: true, blockers: []}],
      }}
      onConfirm={async () => {
        throw new Error('Linked dependencies changed. Review them again.');
      }}
      onClose={close}
    />,
  );
  fireEvent.click(screen.getByLabelText('Remove the card'));
  fireEvent.click(screen.getByRole('button', {name: 'Apply choices and remove'}));
  expect((await screen.findByRole('alert')).textContent).toContain('Linked dependencies changed');
  expect((screen.getByLabelText('Remove the card') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
  expect(close).toHaveBeenCalledOnce();
});
