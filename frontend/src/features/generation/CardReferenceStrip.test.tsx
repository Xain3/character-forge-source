// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {CardReferenceStrip} from './CardReferenceStrip';
import type {Asset} from '../../workspace/workspaceTypes';

afterEach(cleanup);

const asset = (id: string, cardId?: string): Asset =>
  ({
    id,
    name: `Image ${id}`,
    role: 'style',
    path: '',
    ...(cardId ? {card_id: cardId} : {}),
  }) as Asset;

describe('card reference strip', () => {
  it('shows a sources link instead of chips when the card has no overrides', () => {
    render(
      <CardReferenceStrip
        cardId="c1"
        references={[asset('shared')]}
        busy={false}
        onRemoveReference={vi.fn()}
      />,
    );
    expect(screen.queryByRole('img', {name: 'Image shared'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Show sources'}));
    expect(
      within(screen.getByRole('dialog')).getByRole('img', {name: 'Image shared'}),
    ).toBeTruthy();
  });

  it('shows up to three overrides inline without a link', () => {
    render(
      <CardReferenceStrip
        cardId="c1"
        references={[asset('a', 'c1'), asset('b', 'c1'), asset('shared')]}
        busy={false}
        onRemoveReference={vi.fn()}
      />,
    );
    expect(screen.getByRole('img', {name: 'Image a'})).toBeTruthy();
    expect(screen.getByRole('img', {name: 'Image b'})).toBeTruthy();
    expect(screen.queryByRole('button', {name: /Show/})).toBeNull();
  });

  it('shows three overrides inline and lists all of them in the popup beyond three', () => {
    render(
      <CardReferenceStrip
        cardId="c1"
        references={['a', 'b', 'c', 'd'].map((id) => asset(id, 'c1'))}
        busy={false}
        onRemoveReference={vi.fn()}
      />,
    );
    expect(screen.queryByRole('img', {name: 'Image d'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Show all 4 overrides'}));
    expect(within(screen.getByRole('dialog')).getByRole('img', {name: 'Image d'})).toBeTruthy();
  });
});
