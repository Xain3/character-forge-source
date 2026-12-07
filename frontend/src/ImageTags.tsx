import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {interfaceError} from './i18n';
import './image-tags.css';
type Tag = {id: string; name: string; count: number};
type Asset = {
  id: string;
  name: string;
  role: string;
  project_id: string;
  project_name: string;
  trashed: boolean;
  image_tag_ids?: string[];
};
type Request = (path: string, method?: string, body?: unknown) => Promise<any>;
type Rule = {op: 'tag' | 'untagged' | 'and' | 'or' | 'not'; tag: string; children: Rule[]};
export function ImageSearchDialog({children, onClose}: {children: ReactNode; onClose: () => void}) {
  const {t} = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    node?.querySelector<HTMLElement>('button')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => !item.closest('details:not([open])') || item.tagName === 'SUMMARY');
      if (!items.length) {
        event.preventDefault();
        node.focus();
        return;
      }
      if (!node.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0]).focus();
      } else if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items[items.length - 1].focus();
      } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('imageTags.open')}
      className="overlay"
      ref={dialog}
      tabIndex={-1}
    >
      <div className="modal wide">
        <button type="button" onClick={onClose}>
          {t('imageTags.close')}
        </button>
        {children}
      </div>
    </div>
  );
}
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
function reconcileRule(value: Rule, valid: Set<string>, from?: string, to?: string): Rule | null {
  if (value.op === 'tag' && value.tag) {
    const tag = value.tag === from ? to || '' : value.tag;
    return tag && valid.has(tag) ? {...value, tag} : null;
  }
  if (!value.children.length) return value;
  const children = value.children
    .map((child) => reconcileRule(child, valid, from, to))
    .filter((child): child is Rule => child !== null);
  return children.length ? {...value, children} : null;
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
  onChanged,
}: {
  request: Request;
  projectId?: string;
  revision?: string;
  onChanged?: () => void;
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
    [tag, setTag] = useState('');
  const loadVersion = useRef(0);
  function reconcile(catalog: Tag[], from?: string, to?: string) {
    const valid = new Set(catalog.map((item) => item.id));
    const map = (id: string) => (id === from ? to || '' : id);
    setFilter((current) => [...new Set(current.map(map).filter((id) => valid.has(id)))]);
    setTag((current) => (valid.has(map(current)) ? map(current) : ''));
    setExpr((current) => reconcileRule(current, valid, from, to) ?? rule('and'));
  }
  async function load() {
    const version = ++loadVersion.current;
    let a: Tag[], b: Asset[];
    try {
      [a, b] = await Promise.all([
        request('/image-tags'),
        request('/image-tags/assets?include_trashed=' + trash),
      ]);
    } catch (error) {
      if (version === loadVersion.current) throw error;
      return;
    }
    if (version !== loadVersion.current) return;
    reconcile(a);
    setTags(a);
    setAssets(projectId ? b.filter((x: Asset) => x.project_id === projectId) : b);
  }
  useEffect(() => {
    void load().catch(setError);
    return () => {
      loadVersion.current++;
    };
  }, [request, projectId, trash, revision]);
  async function act(f: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await f();
      onChanged?.();
      await load();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const visible = assets.filter((a) => {
    const ids = a.image_tag_ids || [];
    return (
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
      <h2>{t('imageTags.title')}</h2>
      {error != null && <p role="alert">{interfaceError(error)}</p>}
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
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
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
                  void act(async () => {
                    await request('/image-tags/' + x.id, 'PATCH', {name: n, merge: !!other});
                    if (other)
                      reconcile(
                        tags.filter((item) => item.id !== x.id),
                        x.id,
                        other.id,
                      );
                  });
                }}
              >
                {t('imageTags.rename')}
              </button>{' '}
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(t('imageTags.deleteConfirm', {name: x.name, count: x.count})))
                    void act(() => request('/image-tags/' + x.id, 'DELETE'));
                }}
              >
                {t('imageTags.delete')}
              </button>
            </li>
          ))}
        </ul>
      </details>
      <fieldset>
        <legend>{t('imageTags.filter')}</legend>
        {!projectId && (
          <label>
            <input type="checkbox" checked={trash} onChange={(e) => setTrash(e.target.checked)} />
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
                  setFilter(e.target.checked ? [...filter, x.id] : filter.filter((y) => y !== x.id))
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
      <fieldset>
        <legend>{t('imageTags.batch')}</legend>
        <label>
          {t('imageTags.tag')}
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">{t('imageTags.choose')}</option>
            {tags.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        {(['add', 'remove'] as const).map((action) => (
          <button
            type="button"
            key={action}
            disabled={busy || !tag || !chosen.length}
            onClick={() => {
              if (
                window.confirm(
                  t('imageTags.confirm', {action: t('imageTags.' + action), count: chosen.length}),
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
      </fieldset>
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
    </section>
  );
}
