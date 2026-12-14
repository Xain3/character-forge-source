import {expect, it} from 'vitest';
import {referenceCapacityAfterAdd, referencePolicy} from './referenceCapacity';
import type {Asset} from '../../workspace/workspaceTypes';

it('allows unknown models, honors disabled editing and applies model totals across roles', () => {
  const policy = referencePolicy(
    ['custom', 'disabled', 'limited'].map((id) => ({
      id,
      provider: 'openai',
      workflow_id: null,
      model_override: id,
    })),
    {openai_model: null},
    [
      {
        id: 'openai',
        name: 'OpenAI',
        configured: true,
        models: [
          {
            id: 'disabled',
            label: 'Disabled',
            catalogued: true,
            capabilities: {image_editing: false},
            parameters: {},
          },
          {
            id: 'limited',
            label: 'Limited',
            catalogued: true,
            capabilities: {max_reference_images: 1},
            parameters: {},
          },
        ],
      },
    ],
    [],
  );
  expect(policy.supportedReferenceRolesForCard('custom')).toContain('style');
  expect(policy.supportedReferenceRolesForCard('disabled')).toEqual([]);
  const capacity = referenceCapacityAfterAdd({
    references: [{id: 'original', role: 'source', name: 'Source', path: 'original.png'}],
    cardIds: ['limited'],
    targetCardId: null,
    role: 'style',
    limitForCard: policy.referenceLimitForCard,
    totalLimitForCard: policy.totalLimitForCard,
    totalLimit: 5,
  });
  expect(capacity).toMatchObject({fits: false, roleOverflow: 0, totalOverflow: 1});
});

it('applies model totals only when a shared addition reaches the card', () => {
  const capacity = (removals: string[]) =>
    referenceCapacityAfterAdd({
      references: [
        {id: 'shared', role: 'source', name: 'Source', path: 'source.png'},
        {id: 'own', role: 'style', card_id: 'limited', name: 'Style', path: 'style.png'},
      ],
      cardIds: ['limited', 'other'],
      targetCardId: null,
      role: 'style',
      limitForCard: () => 1,
      totalLimitForCard: (id) => (id === 'limited' ? 1 : 5),
      totalLimit: 5,
      removals,
    });

  expect(capacity([])).toMatchObject({fits: true, totalOverflow: 0});
  expect(capacity(['own'])).toMatchObject({fits: false, totalOverflow: 1});
});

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
