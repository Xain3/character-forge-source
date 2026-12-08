import {hasRule, matches, rule, type Rule} from '../features/assets/tagRules';
import {matchesTag, type WorkspaceSearchFields} from './WorkspaceSearch';
import {caseFold} from '../shared/caseFold';

export type TagFilterState = {
  selected: string[];
  mode: 'all' | 'any';
  untagged: boolean;
  advanced: boolean;
  expression: Rule;
};

export const initialTagFilter = (): TagFilterState => ({
  selected: [],
  mode: 'all',
  untagged: false,
  advanced: false,
  expression: rule('and'),
});

export const hasTagFilter = (filter: TagFilterState) =>
  filter.selected.length > 0 || filter.untagged || (filter.advanced && hasRule(filter.expression));

export function matchesTagFilter(
  tags: string[],
  filter: TagFilterState,
  query: string,
  fields: WorkspaceSearchFields,
) {
  const normalized = tags.map(caseFold);
  const tagQuery = fields !== 'name' && !!query.trim();
  return (
    (!filter.untagged || normalized.every((tag) => tagQuery && matchesTag(tag, query))) &&
    (!filter.selected.length ||
      (filter.mode === 'all'
        ? filter.selected.every((tag) => normalized.includes(tag))
        : filter.selected.some((tag) => normalized.includes(tag)))) &&
    (!filter.advanced || matches(filter.expression, normalized))
  );
}
