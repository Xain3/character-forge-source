import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {RadioChoices} from '../shared/RadioChoices';
import {Editor, TagDialog} from '../features/assets/TagControls';
import {hasRule, rule} from '../features/assets/tagRules';
import type {Tag} from '../features/assets/ImageTags';
import {hasTagFilter, initialTagFilter, type TagFilterState} from './workspaceTagFilterModel';
export {initialTagFilter, hasTagFilter, matchesTagFilter} from './workspaceTagFilterModel';
export type {TagFilterState} from './workspaceTagFilterModel';
import type {WorkspaceSearchFields} from './WorkspaceSearch';
import {caseFold} from '../shared/caseFold';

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
  const hasAdvancedState = value.advanced || hasRule(value.expression);
  return (
    <>
      <fieldset className="workspace-filter-fields" disabled={!enabled}>
        <label className="inline workspace-filter-option">
          <input
            type="checkbox"
            checked={value.untagged}
            onChange={(e) => onChange({...value, untagged: e.target.checked})}
          />
          <span>{t(noOtherTags ? 'imageTags.noOtherTags' : 'imageTags.untagged')}</span>
        </label>
        <RadioChoices
          legend={t('imageTags.match')}
          variant="segmented"
          value={value.mode}
          onChange={(mode) => onChange({...value, mode: mode as 'all' | 'any'})}
          options={[
            {value: 'all', label: t('imageTags.matchAll')},
            {value: 'any', label: t('imageTags.matchAny')},
          ]}
        />
        {options.length > 0 ? (
          <div className="workspace-filter-tags">
            {options.map((tag) => (
              <label key={tag.id} className="inline workspace-filter-option">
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
                <span>{tag.name}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="muted workspace-filter-empty">{t('imageTags.noTags')}</p>
        )}
      </fieldset>
      <div className="workspace-filter-actions">
        <button type="button" onClick={() => setDialog(true)}>
          {t('imageTags.advanced')}
        </button>
        {hasTagFilter(value) && (
          <button type="button" className="secondary" onClick={() => onChange(initialTagFilter())}>
            {t('imageTags.clearFilters')}
          </button>
        )}
      </div>
      {dialog && (
        <TagDialog title={t('imageTags.advanced')} onClose={() => setDialog(false)}>
          <label className="inline workspace-advanced-toggle">
            <input
              type="checkbox"
              checked={value.advanced}
              onChange={(e) => {
                if (!e.target.checked || enabled || onAdvancedEnable())
                  onChange({...value, advanced: e.target.checked});
              }}
            />
            <span>{t('imageTags.enableAdvanced')}</span>
          </label>
          <Editor
            value={value.expression}
            set={(expression) => onChange({...value, expression})}
            tags={options}
          />
          {hasAdvancedState && (
            <div className="form-actions">
              <button
                type="button"
                className="secondary"
                onClick={(event) => {
                  event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
                  onChange({...value, advanced: false, expression: rule('and')});
                }}
              >
                {t('imageTags.resetRules')}
              </button>
            </div>
          )}
        </TagDialog>
      )}
    </>
  );
}
