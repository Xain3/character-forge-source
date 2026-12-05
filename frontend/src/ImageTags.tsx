import {useEffect, useState, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {InterfaceError, interfaceError} from './i18n';
import {Layers, X} from './icons';
import './image-tags.css';
type Tag = {id: string; name: string; count: number};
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
type Rule = {op: 'tag' | 'untagged' | 'and' | 'or' | 'not'; tag: string; children: Rule[]};
const rule = (op: Rule['op'] = 'tag'): Rule => ({
  op,
  tag: '',
  children: ['and', 'or', 'not'].includes(op) ? [rule()] : [],
});
function matches(r: Rule, ids: string[]): boolean {
  if (r.op === 'tag') return !r.tag || ids.includes(r.tag);
  if (r.op === 'untagged') return !ids.length;
  if (r.op === 'not') return !matches(r.children[0], ids);
  return r.op === 'and'
    ? r.children.every((c) => matches(c, ids))
    : r.children.some((c) => matches(c, ids));
}
function Editor({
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
  projectAssets,
  onAssetsChanged,
  children,
}: {
  request: Request;
  projectId?: string;
  revision?: string;
  searchQuery?: string;
  projectAssets?: Asset[];
  onAssetsChanged?: () => Promise<void>;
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
    [expr, setExpr] = useState<Rule>(() => rule('and')),
    [name, setName] = useState(''),
    [tag, setTag] = useState(''),
    [query, setQuery] = useState('');
  async function load() {
    const [a, b] = await Promise.all([
      request('/image-tags'),
      projectAssets ? Promise.resolve([]) : request('/image-tags/assets?include_trashed=' + trash),
    ]);
    if (!Array.isArray(a) || !Array.isArray(b)) throw new InterfaceError('imageTags.loadError');
    setTags(a);
    setAssets(projectId ? b.filter((x: Asset) => x.project_id === projectId) : b);
  }
  useEffect(() => {
    void load().catch(setError);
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
      a.name.toLocaleLowerCase().includes((searchQuery ?? query).trim().toLocaleLowerCase()) &&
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
        <details>
          <summary>{t('imageTags.manage')}</summary>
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
        </details>
        <details className="image-tag-filter">
          <summary>{t('imageTags.filter')}</summary>
          <fieldset>
            <legend>{t('imageTags.filter')}</legend>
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
            <label>
              <input
                type="checkbox"
                checked={advanced}
                onChange={(e) => setAdvanced(e.target.checked)}
              />
              {t('imageTags.advanced')}
            </label>
            {advanced && <Editor value={expr} set={setExpr} tags={tags} />}
          </fieldset>
        </details>
      </div>
      {error != null && <p role="alert">{interfaceError(error)}</p>}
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
