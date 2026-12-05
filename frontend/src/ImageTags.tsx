import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {InterfaceError, interfaceError} from './i18n';
import {Layers, X} from './icons';
import {matchesSearch, type WorkspaceSearchFields} from './WorkspaceSearch';
import './image-tags.css';
export type Tag = {id: string; name: string; count: number};
type Asset = {
  id: string;
  name: string;
  role: string;
  project_id?: string;
  project_name?: string;
  trashed?: boolean;
  image_tag_ids?: string[];
};
type Request = (path: string, method?: string, body?: unknown) => Promise<any>;
export type Rule = {op: 'tag' | 'untagged' | 'and' | 'or' | 'not'; tag: string; children: Rule[]};
export function TagDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const {t} = useTranslation();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      className="overlay image-tag-dialog-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className="modal image-tag-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
          if (event.key !== 'Tab') return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
            ),
          );
          const first = items[0],
            last = items[items.length - 1];
          if (!items.length) {
            event.preventDefault();
            event.currentTarget.focus();
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon"
            aria-label={t('common.closeDialog')}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
export const rule = (op: Rule['op'] = 'tag'): Rule => ({
  op,
  tag: '',
  children: ['and', 'or', 'not'].includes(op) ? [rule()] : [],
});
export function hasRule(r: Rule): boolean {
  if (r.op === 'tag') return !!r.tag;
  if (r.op === 'untagged') return true;
  return r.children.some(hasRule);
}
function evaluateRule(r: Rule, ids: string[]): boolean | undefined {
  if (r.op === 'tag') return r.tag ? ids.includes(r.tag) : undefined;
  if (r.op === 'untagged') return !ids.length;
  if (r.op === 'not') {
    const child = r.children[0] && evaluateRule(r.children[0], ids);
    return child === undefined ? undefined : !child;
  }
  const children = r.children
    .map((child) => evaluateRule(child, ids))
    .filter((value) => value !== undefined);
  if (!children.length) return undefined;
  return r.op === 'and' ? children.every(Boolean) : children.some(Boolean);
}
export function matches(r: Rule, ids: string[]): boolean {
  return evaluateRule(r, ids) ?? true;
}
export function Editor({
  value,
  set,
  tags,
  remove,
}: {
  value: Rule;
  set: (v: Rule) => void;
  tags: Tag[];
  remove?: () => void;
}) {
  const {t} = useTranslation();
  return (
    <fieldset>
      <legend>{t('imageTags.rule')}</legend>
      <label>
        {t('imageTags.operation')}
        <select value={value.op} onChange={(e) => set(rule(e.target.value as Rule['op']))}>
          {(['tag', 'untagged', 'and', 'or', 'not'] as const).map((x) => (
            <option key={x} value={x}>
              {t('imageTags.op.' + x)}
            </option>
          ))}
        </select>
      </label>
      {value.op === 'tag' && (
        <label>
          {t('imageTags.tag')}
          <select value={value.tag} onChange={(e) => set({...value, tag: e.target.value})}>
            <option value="">{t('imageTags.choose')}</option>
            {value.tag && !tags.some((tag) => tag.id === value.tag) && (
              <option value={value.tag}>{value.tag}</option>
            )}
            {tags.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {value.children.map((c, i) => (
        <Editor
          key={i}
          value={c}
          tags={tags}
          set={(v) => set({...value, children: value.children.map((x, j) => (i === j ? v : x))})}
          remove={
            value.op !== 'not' && value.children.length > 1
              ? () => set({...value, children: value.children.filter((_, j) => i !== j)})
              : undefined
          }
        />
      ))}
      {['and', 'or'].includes(value.op) && (
        <button
          type="button"
          onClick={() => set({...value, children: [...value.children, rule()]})}
        >
          {t('imageTags.addRule')}
        </button>
      )}
      {remove && (
        <button type="button" onClick={remove}>
          {t('imageTags.removeRule')}
        </button>
      )}
    </fieldset>
  );
}
export function ImageTags({
  request,
  projectId,
  revision,
  searchQuery,
  searchFields = 'name',
  workspaceFilter,
  projectAssets,
  onAssetsChanged,
  manageOpen = false,
  onManageClose,
  children,
}: {
  request: Request;
  projectId?: string;
  revision?: string;
  searchQuery?: string;
  searchFields?: WorkspaceSearchFields;
  workspaceFilter?: (tags: string[], tagsKnown: boolean) => boolean;
  projectAssets?: Asset[];
  onAssetsChanged?: () => Promise<void>;
  manageOpen?: boolean;
  onManageClose?: () => void;
  children?: (
    visibleIds: Set<string>,
    selection: (id: string, name: string) => ReactNode,
    clearSelection: () => void,
  ) => ReactNode;
}) {
  const {t} = useTranslation();
  const [tags, setTags] = useState<Tag[]>([]),
    [assets, setAssets] = useState<Asset[]>([]),
    [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false),
    [trash, setTrash] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [filter, setFilter] = useState<string[]>([]),
    [mode, setMode] = useState('all'),
    [untagged, setUntagged] = useState(false),
    [advanced, setAdvanced] = useState(false),
    [dialog, setDialog] = useState<'manage' | 'advanced' | null>(null),
    [expr, setExpr] = useState<Rule>(() => rule('and')),
    [name, setName] = useState(''),
    [tag, setTag] = useState(''),
    [query, setQuery] = useState('');
  const loadVersion = useRef(0);
  async function load() {
    const version = ++loadVersion.current;
    let a: unknown, b: unknown;
    try {
      [a, b] = await Promise.all([
        request('/image-tags'),
        projectAssets
          ? Promise.resolve([])
          : request('/image-tags/assets?include_trashed=' + trash),
      ]);
    } catch (error) {
      if (version === loadVersion.current) throw error;
      return;
    }
    if (version !== loadVersion.current) return;
    if (
      !Array.isArray(a) ||
      !Array.isArray(b) ||
      !a.every((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
    )
      throw new InterfaceError('imageTags.loadError');
    setTags(a);
    setAssets(projectId ? b.filter((x: Asset) => x.project_id === projectId) : b);
  }
  useEffect(() => {
    const versionRef = loadVersion;
    void load().catch(setError);
    return () => {
      versionRef.current++;
    };
  }, [request, projectId, trash, revision]);
  async function act(f: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await f();
      if (onAssetsChanged) await onAssetsChanged();
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const visible = (projectAssets ?? assets).filter((a) => {
    const ids = a.image_tag_ids || [];
    return (
      matchesSearch(
        a.name,
        tags.filter((tag) => ids.includes(tag.id)).map((tag) => tag.name),
        searchQuery ?? query,
        searchFields,
      ) &&
      (!workspaceFilter ||
        workspaceFilter(
          tags.filter((tag) => ids.includes(tag.id)).map((tag) => tag.name),
          ids.every((id) => tags.some((tag) => tag.id === id)),
        )) &&
      (!untagged || !ids.length) &&
      (!filter.length ||
        (mode === 'all'
          ? filter.every((x) => ids.includes(x))
          : filter.some((x) => ids.includes(x)))) &&
      (!advanced || matches(expr, ids))
    );
  });
  const chosen = visible.filter((a) => selected.includes(a.id));
  return (
    <section className="image-tag-workspace">
      <div className="image-tag-controls">
        {searchQuery === undefined && (
          <div className="image-tag-toolbar">
            <label>
              {t('imageTags.search')}
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
        )}
        {!workspaceFilter && (
          <button type="button" onClick={() => setDialog('manage')}>
            {t('imageTags.manage')}
          </button>
        )}
        {(dialog === 'manage' || manageOpen) && (
          <TagDialog
            title={t('imageTags.manage')}
            onClose={() => {
              setDialog(null);
              onManageClose?.();
            }}
          >
            {error != null && <p role="alert">{interfaceError(error)}</p>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(async () => {
                  await request('/image-tags', 'POST', {name});
                  setName('');
                });
              }}
            >
              <label>
                {t('imageTags.newTag')}
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  required
                />
              </label>
              <button disabled={busy}>{t('imageTags.create')}</button>
            </form>
            <ul>
              {tags.map((x) => (
                <li key={x.id}>
                  {x.name} ({x.count}){' '}
                  <button
                    type="button"
                    onClick={() => {
                      const n = window.prompt(t('imageTags.renamePrompt'), x.name);
                      if (!n?.trim()) return;
                      const other = tags.find(
                        (y) => y.id !== x.id && y.name === n.trim().toLowerCase(),
                      );
                      if (other && !window.confirm(t('imageTags.mergeConfirm', {name: other.name})))
                        return;
                      void act(() =>
                        request('/image-tags/' + x.id, 'PATCH', {name: n, merge: !!other}),
                      );
                    }}
                  >
                    {t('imageTags.rename')}
                  </button>{' '}
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(t('imageTags.deleteConfirm', {name: x.name, count: x.count}))
                      )
                        void act(() => request('/image-tags/' + x.id, 'DELETE'));
                    }}
                  >
                    {t('imageTags.delete')}
                  </button>
                </li>
              ))}
            </ul>
          </TagDialog>
        )}
        {!workspaceFilter && (
          <details className="image-tag-filter">
            <summary>{t('imageTags.filter')}</summary>
            <fieldset aria-label={t('imageTags.filter')}>
              {!projectId && (
                <label>
                  <input
                    type="checkbox"
                    checked={trash}
                    onChange={(e) => setTrash(e.target.checked)}
                  />
                  {t('imageTags.includeTrash')}
                </label>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={untagged}
                  onChange={(e) => setUntagged(e.target.checked)}
                />
                {t('imageTags.untagged')}
              </label>
              <label>
                {t('imageTags.match')}
                <select value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="all">{t('imageTags.all')}</option>
                  <option value="any">{t('imageTags.any')}</option>
                </select>
              </label>
              <div>
                {tags.map((x) => (
                  <label key={x.id}>
                    <input
                      type="checkbox"
                      checked={filter.includes(x.id)}
                      onChange={(e) =>
                        setFilter(
                          e.target.checked ? [...filter, x.id] : filter.filter((y) => y !== x.id),
                        )
                      }
                    />
                    {x.name}{' '}
                  </label>
                ))}
              </div>
              <button type="button" onClick={() => setDialog('advanced')}>
                {t('imageTags.advanced')}
              </button>
            </fieldset>
          </details>
        )}
        {dialog === 'advanced' && (
          <TagDialog title={t('imageTags.advanced')} onClose={() => setDialog(null)}>
            <label>
              <input
                type="checkbox"
                checked={advanced}
                onChange={(e) => setAdvanced(e.target.checked)}
              />
              {t('imageTags.enableAdvanced')}
            </label>
            <Editor value={expr} set={setExpr} tags={tags} />
          </TagDialog>
        )}
      </div>
      {error != null && dialog !== 'manage' && !manageOpen && (
        <p role="alert">{interfaceError(error)}</p>
      )}
      {(filter.length > 0 || untagged || advanced || trash) && (
        <p className="image-tag-active">
          {t('imageTags.activeFilters')}:{' '}
          {filter
            .map((id) => tags.find((item) => item.id === id)?.name)
            .filter(Boolean)
            .join(', ')}{' '}
          {untagged && t('imageTags.untagged')} {advanced && t('imageTags.advanced')}{' '}
          {trash && t('imageTags.includeTrash')}
        </p>
      )}
      {chosen.length > 0 ? (
        <div className="image-tag-batch" role="group" aria-label={t('imageTags.batch')}>
          <span
            className="image-tag-count"
            aria-label={t('imageTags.selected', {count: chosen.length})}
            title={t('imageTags.selected', {count: chosen.length})}
          >
            <Layers size={16} aria-hidden="true" />
            <span aria-hidden="true">{chosen.length}</span>
          </span>
          <button
            type="button"
            className="image-tag-clear"
            aria-label={t('imageTags.clearSelection')}
            title={t('imageTags.clearSelection')}
            onClick={() => setSelected([])}
          >
            <X size={16} aria-hidden="true" />
          </button>
          <select
            aria-label={t('imageTags.tag')}
            value={tag}
            onChange={(e) => setTag(e.target.value)}
          >
            <option value="">{t('imageTags.choose')}</option>
            {tags.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          {workspaceFilter && (
            <button type="button" onClick={() => setDialog('manage')}>
              {t('imageTags.manage')}
            </button>
          )}
          {(['add', 'remove'] as const).map((action) => (
            <button
              type="button"
              key={action}
              disabled={busy || !tag || !chosen.length}
              onClick={() => {
                if (
                  window.confirm(
                    t('imageTags.confirm', {
                      action: t('imageTags.' + action),
                      count: chosen.length,
                    }),
                  )
                )
                  void act(async () => {
                    await request('/image-tags/batch', 'POST', {
                      asset_ids: chosen.map((a) => a.id),
                      tag_id: tag,
                      action,
                    });
                    setSelected([]);
                  });
              }}
            >
              {t('imageTags.' + action)}
            </button>
          ))}
        </div>
      ) : (
        <p className="image-tag-hint">{t('imageTags.selectHint')}</p>
      )}
      {children ? (
        children(
          new Set(visible.map((asset) => asset.id)),
          (id, assetName) => (
            <label className="image-tag-select">
              <input
                type="checkbox"
                checked={selected.includes(id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked ? [...selected, id] : selected.filter((item) => item !== id),
                  )
                }
              />
              {t('imageTags.selectImage', {name: assetName})}
            </label>
          ),
          () => setSelected([]),
        )
      ) : (
        <div className="gallery">
          {visible.map((a) => (
            <article key={a.id}>
              <img src={'/api/image-tags/assets/' + a.id + '/file'} alt={a.name} />
              <div className="gallery-info">
                <label>
                  <input
                    type="checkbox"
                    checked={selected.includes(a.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked ? [...selected, a.id] : selected.filter((x) => x !== a.id),
                      )
                    }
                  />
                  {a.name}
                </label>
                {!projectId && (
                  <p>
                    {a.project_name} — {t('imageTags.role.' + a.role)}
                    {a.trashed ? ' (' + t('imageTags.trashed') + ')' : ''}
                  </p>
                )}
                <p>
                  {tags
                    .filter((x) => a.image_tag_ids?.includes(x.id))
                    .map((x) => x.name)
                    .join(', ') || t('imageTags.noTags')}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
