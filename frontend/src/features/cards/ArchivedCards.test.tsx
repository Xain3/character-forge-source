// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '../../i18n/i18n';
import {ArchivedCards} from './ArchivedCards';

afterEach(() => cleanup());
it('shows a missing archived parent and keeps restore and save actions available', () => {
  const onRestore = vi.fn(),
    onSave = vi.fn();
  const card = {
    id: 'local',
    title: 'Local work',
    prompt: 'Keep',
    parameters: {},
    edit_version: 'v1',
    parent_unavailable: true,
  };
  render(
    <ArchivedCards
      cards={[card]}
      busy={false}
      formatNumber={String}
      onRestore={onRestore}
      onSave={onSave}
      onDeletePermanently={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Archived card (1)'));
  expect(screen.getByText('The original input card is unavailable.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Restore'}));
  expect(onRestore).toHaveBeenCalledWith(card);
  fireEvent.click(screen.getByTitle('More options for Local work'));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Save card'}));
  expect(onSave).toHaveBeenCalledWith(card);
});
