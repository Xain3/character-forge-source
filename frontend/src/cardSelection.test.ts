import {describe, expect, it} from 'vitest';
import {retainCards, selectAllCards, selectCard, selectionState} from './cardSelection';

describe('card selection', () => {
  it('distinguishes empty, partial and complete selections', () => {
    expect(selectionState([], [])).toEqual({all: false, some: false});
    expect(selectionState(['a', 'b'], [])).toEqual({all: false, some: false});
    expect(selectionState(['a', 'b'], ['a', 'stale'])).toEqual({all: false, some: true});
    expect(selectionState(['a', 'b'], ['a', 'b'])).toEqual({all: true, some: false});
  });
  it('selects cards without duplicates and removes unavailable cards', () => {
    expect(selectCard(['a'], 'a', true)).toEqual(['a']);
    expect(selectCard(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(selectCard(['a', 'b'], 'a', false)).toEqual(['b']);
    expect(retainCards(['a', 'b'], ['b', 'c'])).toEqual(['b']);
    const cards = ['a', 'b'];
    expect(selectAllCards(cards)).toEqual(cards);
    expect(selectAllCards(cards)).not.toBe(cards);
  });
});
