// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import './i18n';
import {ReferencePreservationDialog} from './ReferencePreservationDialog';

afterEach(() => cleanup());
it('defaults to preserving each branch and submits explicit independent choices', async () => {
  const confirm = vi.fn(async () => {});
  render(
    <ReferencePreservationDialog
      name="Reference"
      preview={{
        branches: [
          {id: 'a', name: 'Alpha', visible: true},
          {id: 'b', name: 'Beta', visible: true},
        ],
        dependents: [],
        versions: {},
      }}
      onConfirm={confirm}
      onClose={() => {}}
    />,
  );
  const alpha = screen.getByRole('group', {name: 'Alpha'});
  const beta = screen.getByRole('group', {name: 'Beta'});
  expect((within(alpha).getByLabelText('Preserve the reference') as HTMLInputElement).checked).toBe(
    true,
  );
  fireEvent.click(within(beta).getByLabelText('Remove the reference'));
  fireEvent.click(screen.getByRole('button', {name: 'Apply choices and remove'}));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith({a: 'preserve', b: 'remove'}));
});
