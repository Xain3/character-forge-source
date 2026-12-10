// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {ReuseReferenceDialog} from './ReuseReferenceDialog';

afterEach(cleanup);

it('blocks submission when the only supported reference role is full', () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[{id: 'portrait', title: 'Portrait'}]}
      references={[{id: 'existing', role: 'character', name: 'Existing', path: 'existing.png'}]}
      supportedRolesForCard={() => ['character']}
      characterLimitForCard={() => 1}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  const button = screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'});
  expect(button.disabled).toBe(true);
  fireEvent.submit(button.form!);
  expect(onConfirm).not.toHaveBeenCalled();
});
