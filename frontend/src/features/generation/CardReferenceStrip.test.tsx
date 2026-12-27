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
        onViewReference={vi.fn()}
      />,
    );
    expect(screen.queryByRole('img', {name: 'Image shared'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Show sources'}));
    const dialog = within(screen.getByRole('dialog'));
    const rowElement = dialog.getByRole('listitem');
    const row = within(rowElement);
    expect(row.getByText('Style reference')).toBeTruthy();
    expect(row.getByRole('button', {name: 'Image shared'})).toBeTruthy();
    expect(rowElement.querySelector('span')?.textContent).toContain('Project-wide');
  });

  it('shows up to three overrides inline without a link', () => {
    render(
      <CardReferenceStrip
        cardId="c1"
        references={[asset('a', 'c1'), asset('b', 'c1'), asset('shared')]}
        busy={false}
        onRemoveReference={vi.fn()}
        onViewReference={vi.fn()}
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
        onViewReference={vi.fn()}
      />,
    );
    expect(screen.queryByRole('img', {name: 'Image d'})).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Show all 4 overrides'}));
    const dialog = within(screen.getByRole('dialog'));
    const rows = dialog.getAllByRole('listitem');
    expect(within(rows[3]).getByText('Style reference')).toBeTruthy();
    expect(within(rows[3]).getByRole('button', {name: 'Image d'})).toBeTruthy();
    expect(rows[3].querySelector('span')?.textContent).toContain('Card override');
    expect(rows).toHaveLength(4);
  });

  it('opens the selected gallery image and closes the references dialog', () => {
    const shared = asset('shared');
    const onViewReference = vi.fn();
    render(
      <CardReferenceStrip
        cardId="c1"
        references={[shared]}
        busy={false}
        onRemoveReference={vi.fn()}
        onViewReference={onViewReference}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Show sources'}));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', {name: 'Image shared'}));

    expect(onViewReference).toHaveBeenCalledWith(shared);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can use a reference from the card popup and passes the selected card', () => {
    const shared = asset('shared');
    const onUseReference = vi.fn();
    render(
      <CardReferenceStrip
        cardId="c1"
        references={[shared]}
        busy={false}
        onRemoveReference={vi.fn()}
        onViewReference={vi.fn()}
        onUseReference={onUseReference}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Show sources'}));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {name: 'Use as reference'}),
    );

    expect(onUseReference).toHaveBeenCalledWith(shared);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('loads the original image and removes only its scoped link', () => {
  const link = {...asset('link', 'c1'), asset_id: 'original'};
  const remove = vi.fn();
  render(
    <CardReferenceStrip
      cardId="c1"
      references={[link]}
      busy={false}
      onRemoveReference={remove}
      onViewReference={vi.fn()}
    />,
  );
  expect(screen.getByRole('img').getAttribute('src')).toBe('/api/assets/original/file');
  fireEvent.click(screen.getByRole('button', {name: /Remove/}));
  expect(remove).toHaveBeenCalledWith(link);
});
