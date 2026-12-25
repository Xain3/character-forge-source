import {expect, it} from 'vitest';
import {
  compactCharacterName,
  isAmbiguousCharacterName,
  matchesCharacterName,
} from './characterNames';

it('uses the same normalized keys for search, aliases and shortened labels', () => {
  const a = {id: 'a', name: 'Alexander', display_name: 'ΑΛΕΞΑΣ'};
  const b = {id: 'b', name: '  αλεξασ '};
  expect(matchesCharacterName(a, b.name)).toBe(true);
  expect(compactCharacterName(a, [a, b])).toBe(a.name);
  expect(isAmbiguousCharacterName(a.id, a.display_name, [a, {...b, name: 'αλεξαστρα'}], true)).toBe(
    true,
  );
});

it('indexes a list once, counting distinct owners and invalidating on rename', () => {
  let reads = 0;
  const a = {id: 'a', name: 'Alex Smith', display_name: 'Alex'};
  const b = {
    id: 'b',
    get name() {
      reads++;
      return 'Bob';
    },
    display_name: 'BOB',
  };
  const list = [a, b];
  expect(compactCharacterName(a, list)).toBe('Alex');
  expect(isAmbiguousCharacterName('b', 'Bob', list)).toBe(false);
  expect(reads).toBe(1);
  expect(compactCharacterName(a, [a, {...b, display_name: 'Alex'}])).toBe(a.name);
});
