import {expect, it} from 'vitest';
import {referenceCapacityAfterAdd} from './referenceCapacity';
import type {Asset} from '../../workspace/workspaceTypes';

it('checks the exposed role after removing a singleton override even when the total fits', () => {
  const references: Asset[] = [
    {id: 'one', role: 'character', name: 'One', path: 'one.png'},
    {id: 'two', role: 'character', name: 'Two', path: 'two.png'},
    {id: 'local', role: 'character', name: 'Override', path: 'local.png', card_id: 'card'},
    {id: 'hidden', role: 'style', name: 'Hidden', path: 'hidden.png', card_id: 'hidden-card'},
  ];
  const capacity = (removals: string[]) =>
    referenceCapacityAfterAdd({
      references,
      cardIds: ['card'],
      targetCardId: null,
      role: 'style',
      limitForCard: () => 1,
      totalLimit: 3,
      removals,
    });

  expect(capacity([]).fits).toBe(true);
  expect(capacity(['local'])).toMatchObject({totalOverflow: 0, fits: false});
  expect(capacity(['local', 'one']).fits).toBe(true);
});
