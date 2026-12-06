import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Editor, hasRule, matches, rule, TagDialog, type Rule, type Tag} from './ImageTagRules';
import {matchesTag, type WorkspaceSearchFields} from './WorkspaceSearch';
import {caseFold} from './caseFold';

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

export function WorkspaceTagFilter({
  tags,
  value,
  onChange,
  enabled,
  query,
  fields,
  onAdvancedEnable,
}: {
  tags: string[];
  value: TagFilterState;
  onChange: (value: TagFilterState) => void;
  enabled: boolean;
  query: string;
  fields: WorkspaceSearchFields;
  onAdvancedEnable: () => boolean;
}) {
  const {t} = useTranslation();
  const [dialog, setDialog] = useState(false);
  // TODO: Track image-tag identity across renames without changing same-named card-tag filters.
  const options: Tag[] = Array.from(
    new Map([...value.selected, ...tags].map((name) => [caseFold(name), name])).entries(),
  )
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, name]) => ({id, name, count: 0}));
  const noOtherTags = fields !== 'name' && !!query.trim();
  return (
    <>
      <fieldset className="workspace-filter-fields" disabled={!enabled}>
        <label>
          <input
            type="checkbox"
            checked={value.untagged}
            onChange={(e) => onChange({...value, untagged: e.target.checked})}
          />
          {t(noOtherTags ? 'imageTags.noOtherTags' : 'imageTags.untagged')}
        </label>
        <label>
          {t('imageTags.match')}
          <select
            value={value.mode}
            onChange={(e) => onChange({...value, mode: e.target.value as 'all' | 'any'})}
          >
            <option value="all">{t('imageTags.all')}</option>
            <option value="any">{t('imageTags.any')}</option>
          </select>
        </label>
        {options.map((tag) => (
          <label key={tag.id}>
            <input
              type="checkbox"
              checked={value.selected.includes(tag.id)}
              onChange={(e) =>
                onChange({
                  ...value,
                  selected: e.target.checked
                    ? [...value.selected, tag.id]
                    : value.selected.filter((id) => id !== tag.id),
                })
              }
            />
            {tag.name}
          </label>
        ))}
      </fieldset>
      <button type="button" onClick={() => setDialog(true)}>
        {t('imageTags.advanced')}
      </button>
      {hasTagFilter(value) && (
        <button type="button" onClick={() => onChange(initialTagFilter())}>
          {t('imageTags.clearFilters')}
        </button>
      )}
      {dialog && (
        <TagDialog title={t('imageTags.advanced')} onClose={() => setDialog(false)}>
          <label>
            <input
              type="checkbox"
              checked={value.advanced}
              onChange={(e) => {
                if (!e.target.checked || enabled || onAdvancedEnable())
                  onChange({...value, advanced: e.target.checked});
              }}
            />
            {t('imageTags.enableAdvanced')}
          </label>
          <Editor
            value={value.expression}
            set={(expression) => onChange({...value, expression})}
            tags={options}
          />
        </TagDialog>
      )}
    </>
  );
}
