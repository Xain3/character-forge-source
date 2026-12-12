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

it.each([
  {cards: ['overridden', 'multi'], configured: 3, fits: false},
  {cards: ['overridden'], configured: 3, fits: false},
  {cards: ['overridden', 'single'], configured: 3, fits: true},
  {cards: ['overridden'], configured: 1, fits: true},
])(
  'respects project and consuming card limits for $cards with cap $configured',
  ({cards, configured, fits}) => {
    const result = referenceCapacityAfterAdd({
      references: [
        {id: 'shared', role: 'character', name: 'Shared', path: 's.png'},
        {id: 'override', role: 'character', name: 'Override', path: 'o.png', card_id: 'overridden'},
      ],
      cardIds: cards,
      targetCardId: null,
      role: 'character',
      projectLimits: {character: configured},
      limitForCard: (id) => (id === 'multi' ? 3 : 1),
      totalLimit: 1,
    });
    expect(result.fits).toBe(fits);
  },
);
