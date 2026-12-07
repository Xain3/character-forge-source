import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber, InterfaceError, interfaceError} from './i18n';
import {caseFold} from './caseFold';
import {ChevronDown, Download, Layers, Tag as TagIcon, Trash2, X} from './icons';
import {BatchImageExportDialog} from './ImageExport';
import {downloadGalleryExport} from './imageExport';
import {matchesSearch, type WorkspaceSearchFields} from './WorkspaceSearch';
import './selected-card-actions.css';
import './menu.css';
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
function ImageTagEditor({
  asset,
  tags,
  request,
  refresh,
  assigned,
  onAssigned,
  onClose,
  fallbackFocus,
}: {
  asset: Asset;
  tags: Tag[];
  request: Request;
  refresh: () => Promise<void>;
  assigned: string[];
  onAssigned: (ids: string[]) => void;
  onClose: () => void;
  fallbackFocus: React.RefObject<HTMLElement | null>;
}) {
  const {t} = useTranslation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function toggle(id: string, checked: boolean) {
    setPending(true);
    setError(null);
    try {
      await request('/image-tags/batch', 'POST', {
        asset_ids: [asset.id],
        tag_id: id,
        action: checked ? 'add' : 'remove',
      });
      onAssigned(checked ? [...assigned, id] : assigned.filter((value) => value !== id));
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <TagDialog
      title={t('imageTags.manageImage', {name: asset.name})}
      fallbackFocus={fallbackFocus}
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      {tags.length ? (
        <fieldset className="image-tag-choices" disabled={pending}>
          <legend>{t('imageTags.tag')}</legend>
          {tags.map((tag) => (
            <label key={tag.id}>
              <input
                type="checkbox"
                checked={assigned.includes(tag.id)}
                onChange={(event) => void toggle(tag.id, event.target.checked)}
              />
              {tag.name}
            </label>
          ))}
        </fieldset>
      ) : (
        <p>{t('imageTags.noTags')}</p>
      )}
      {error != null && <p role="alert">{interfaceError(error)}</p>}
    </TagDialog>
  );
}

function GalleryBulkActions({
  projectId,
  chosen,
  tags,
  request,
  clearSelection,
  refresh,
  afterDelete,
}: {
  projectId: string;
  chosen: Asset[];
  tags: Tag[];
  request: Request;
  clearSelection: () => void;
  refresh: () => Promise<void>;
  afterDelete: (ids: string[]) => Promise<void>;
}) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false),
    [dialog, setDialog] = useState<'tag' | 'export' | null>(null);
  const [snapshot, setSnapshot] = useState<string[]>([]),
    [tag, setTag] = useState('');
  const [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null);
  const menu = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const dismiss = (event: MouseEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  useEffect(() => {
    if (!chosen.length) setOpen(false);
  }, [chosen.length]);
  function show(next: 'tag' | 'export') {
    setSnapshot(chosen.map((asset) => asset.id));
    setError(null);
    setOpen(false);
    trigger.current?.focus();
    setDialog(next);
  }
  async function applyTag(action: 'add' | 'remove') {
    if (
      !window.confirm(
        t('imageTags.confirm', {action: t('imageTags.' + action), count: snapshot.length}),
      )
    )
      return;
    setPending(true);
    setError(null);
    try {
      await request('/image-tags/batch', 'POST', {asset_ids: snapshot, tag_id: tag, action});
      clearSelection();
      setDialog(null);
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  async function remove() {
    const ids = chosen.map((asset) => asset.id);
    setOpen(false);
    if (!window.confirm(t('imageTags.deleteSelectedConfirm', {count: ids.length}))) return;
    setPending(true);
    setError(null);
    try {
      await request('/projects/' + encodeURIComponent(projectId) + '/assets/batch-delete', 'POST', {
        asset_ids: ids,
      });
      clearSelection();
      await afterDelete(ids);
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  async function download() {
    setOpen(false);
    setPending(true);
    setError(null);
    try {
      await downloadGalleryExport(
        projectId,
        chosen.map((asset) => asset.id),
        null,
      );
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className="gallery-bulk-actions">
        <div className="selected-run-actions">
          <button
            type="button"
            className="secondary"
            disabled={pending || !chosen.length}
            onClick={() => show('tag')}
          >
            <TagIcon size={16} aria-hidden="true" /> {t('imageTags.tagSelected')}
            {chosen.length > 0 && ` (${formatNumber(chosen.length)})`}
          </button>
          <div className="selected-actions" ref={menu}>
            <button
              ref={trigger}
              type="button"
              className="secondary selected-actions-trigger"
              aria-label={t('imageTags.bulkActions')}
              aria-haspopup="menu"
              aria-expanded={open}
              disabled={pending || !chosen.length}
              onClick={() => setOpen(!open)}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            {open && (
              <div
                className="selected-actions-menu"
                role="menu"
                onKeyDown={(event) => {
                  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const items = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
                  );
                  const index = items.indexOf(document.activeElement as HTMLButtonElement);
                  const next =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? items.length - 1
                        : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) %
                          items.length;
                  items[next]?.focus();
                }}
              >
                <button type="button" role="menuitem" onClick={() => show('tag')}>
                  <TagIcon size={15} />
                  {t('imageTags.tagSelected')}
                </button>
                <button type="button" role="menuitem" onClick={() => void download()}>
                  <Download size={15} />
                  {t('imageTags.downloadSelected')}
                </button>
                <button type="button" role="menuitem" onClick={() => show('export')}>
                  <Download size={15} />
                  {t('imageTags.downloadSelectedAs')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    clearSelection();
                  }}
                >
                  <X size={15} />
                  {t('imageTags.clearSelection')}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-danger"
                  onClick={() => void remove()}
                >
                  <Trash2 size={15} />
                  {t('imageTags.deleteSelected')}
                </button>
              </div>
            )}
          </div>
        </div>
        {error != null && dialog !== 'tag' && <span role="alert">{interfaceError(error)}</span>}
      </div>
      {dialog === 'tag' && (
        <TagDialog
          title={t('imageTags.batch')}
          onClose={() => {
            if (!pending) setDialog(null);
          }}
        >
          <p>{t('imageTags.selected', {count: snapshot.length})}</p>
          <div className="image-tag-batch" role="group" aria-label={t('imageTags.batch')}>
            <select
              aria-label={t('imageTags.tag')}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            >
              <option value="">{t('imageTags.choose')}</option>
              {tags.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {(['add', 'remove'] as const).map((action) => (
              <button
                key={action}
                type="button"
                disabled={pending || !tag}
                onClick={() => void applyTag(action)}
              >
                {t('imageTags.' + action)}
              </button>
            ))}
          </div>
          {error != null && <p role="alert">{interfaceError(error)}</p>}
        </TagDialog>
      )}
      {dialog === 'export' && (
        <BatchImageExportDialog
          onClose={() => setDialog(null)}
          onDownload={(options) => downloadGalleryExport(projectId, snapshot, options)}
        />
      )}
    </>
  );
}
export type Rule = {op: 'tag' | 'untagged' | 'and' | 'or' | 'not'; tag: string; children: Rule[]};
export function TagDialog({
  title,
  onClose,
  children,
  fallbackFocus,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  fallbackFocus?: React.RefObject<HTMLElement | null>;
}) {
  const {t} = useTranslation();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const fallback = fallbackFocus?.current;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
      else if (fallback?.isConnected) fallback.focus();
    };
  }, [fallbackFocus]);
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
              'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((item) => !item.closest('[hidden]'));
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
export type TagType = 'images' | 'cards';

export function ManageTagsDialog({
  request,
  initialTab,
  onClose,
  onImagesChanged,
  cardScope,
}: {
  request: Request;
  initialTab: TagType;
  onClose: () => void;
  onImagesChanged: () => Promise<void>;
  cardScope?: {
    id: string;
    cards: {id: string; tags?: string[]}[];
    onChanged: () => Promise<void>;
  };
}) {
  const {t} = useTranslation();
  const id = useId();
  const [activeTab, setActiveTab] = useState(initialTab);
  const tabs: TagType[] = cardScope ? ['images', 'cards'] : ['images'];
  return (
    <TagDialog title={t('manageTags.title')} onClose={onClose}>
      <div className="tabs manage-tag-tabs" role="tablist" aria-label={t('manageTags.types')}>
        {tabs.map((tab, index) => (
          <button
            key={tab}
            id={id + '-' + tab}
            type="button"
            role="tab"
            className={tab === activeTab ? 'active' : ''}
            aria-selected={tab === activeTab}
            aria-controls={id + '-panel-' + tab}
            tabIndex={tab === activeTab ? 0 : -1}
            onClick={() => setActiveTab(tab)}
            onKeyDown={(event) => {
              const nextIndex = {
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                ArrowRight: (index + 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1,
              }[event.key];
              if (nextIndex === undefined) return;
              event.preventDefault();
              const next = tabs[nextIndex];
              setActiveTab(next);
              document.getElementById(id + '-' + next)?.focus();
            }}
          >
            {t('manageTags.' + tab)}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab}
          id={id + '-panel-' + tab}
          role="tabpanel"
          aria-labelledby={id + '-' + tab}
          hidden={tab !== activeTab}
          tabIndex={0}
        >
          {tab === 'images' ? (
            <ImageTagManager request={request} onChanged={onImagesChanged} />
          ) : (
            cardScope && <CardTagManager request={request} scope={cardScope} />
          )}
        </div>
      ))}
    </TagDialog>
  );
}

function CardTagManager({
  request,
  scope,
}: {
  request: Request;
  scope: NonNullable<Parameters<typeof ManageTagsDialog>[0]['cardScope']>;
}) {
  const {t} = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const tags = new Map<string, {name: string; cardIds: Set<string>}>();
  for (const card of scope.cards) {
    for (const name of card.tags ?? []) {
      const key = caseFold(name);
      const entry = tags.get(key) ?? {name, cardIds: new Set<string>()};
      entry.cardIds.add(card.id);
      tags.set(key, entry);
    }
  }

  async function remove(button: HTMLButtonElement, name: string, cardIds: Set<string>) {
    if (!window.confirm(t('manageTags.removeCardsConfirm', {name, count: cardIds.size}))) return;
    button.closest<HTMLElement>('[role="tabpanel"]')?.focus();
    setBusy(true);
    setError(null);
    try {
      await request('/projects/' + scope.id + '/cards/batch-tags', 'POST', {
        card_ids: [...cardIds],
        tag: name,
        action: 'remove',
      });
      await scope.onChanged();
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error != null && <p role="alert">{interfaceError(error)}</p>}
      {tags.size === 0 ? (
        <p className="muted">{t('manageTags.noCardTags')}</p>
      ) : (
        <ul>
          {[...tags].map(([key, {name, cardIds}]) => (
            <li key={key}>
              {name} ({formatNumber(cardIds.size)}){' '}
              <button
                type="button"
                disabled={busy}
                onClick={(event) => void remove(event.currentTarget, name, cardIds)}
              >
                {t('imageTags.remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ImageTagManager({request, onChanged}: {request: Request; onChanged: () => Promise<void>}) {
  const {t} = useTranslation();
  const [tags, setTags] = useState<Tag[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(true);
  const [name, setName] = useState('');

  useEffect(() => {
    let active = true;
    void fetchImageTags(request)
      .then((tags) => {
        if (active) setTags(tags);
      })
      .catch((error) => {
        if (active) setError(error);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [request]);

  async function act(mutate: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await mutate();
      const [tags] = await Promise.all([fetchImageTags(request), onChanged()]);
      setTags(tags);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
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
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
        </label>
        <button disabled={busy}>{t('imageTags.create')}</button>
      </form>
      <ul>
        {tags.map((x) => (
          <li key={x.id}>
            {x.name} ({formatNumber(x.count)}){' '}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const n = window.prompt(t('imageTags.renamePrompt'), x.name);
                if (!n?.trim()) return;
                const other = tags.find((y) => y.id !== x.id && y.name === n.trim().toLowerCase());
                if (other && !window.confirm(t('imageTags.mergeConfirm', {name: other.name})))
                  return;
                void act(() => request('/image-tags/' + x.id, 'PATCH', {name: n, merge: !!other}));
              }}
            >
              {t('imageTags.rename')}
            </button>{' '}
            <button
              type="button"
              disabled={busy}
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
    </>
  );
}

async function fetchImageTags(request: Request): Promise<Tag[]> {
  const tags = await request('/image-tags');
  if (
    !Array.isArray(tags) ||
    !tags.every((tag) => tag && typeof tag.id === 'string' && typeof tag.name === 'string')
  )
    throw new InterfaceError('imageTags.loadError');
  return tags;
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
  children?: (
    visibleIds: Set<string>,
    selection: (id: string, name: string) => ReactNode,
    clearSelection: () => void,
    tagAction: (asset: Asset) => ReactNode,
    bulkActions: (afterDelete: (ids: string[]) => Promise<void>) => ReactNode,
    toggleSelection: (ids: string[]) => void,
    selectionState: (ids: string[]) => boolean,
  ) => ReactNode;
}) {
  const {t} = useTranslation();
  const workspaceRef = useRef<HTMLElement>(null);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [assigned, setAssigned] = useState<string[]>([]);
  const [committedTags, setCommittedTags] = useState<Record<string, string[]>>({});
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
    [tag, setTag] = useState(''),
    [query, setQuery] = useState('');
  const loadVersion = useRef(0);
  useEffect(() => {
    setCommittedTags((current) => {
      const next = {...current};
      let changed = false;
      for (const asset of projectAssets ?? assets) {
        const committed = current[asset.id];
        const actual = asset.image_tag_ids ?? [];
        if (
          committed &&
          committed.length === actual.length &&
          committed.every((id) => actual.includes(id))
        ) {
          delete next[asset.id];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [projectAssets, assets]);
  async function load() {
    const version = ++loadVersion.current;
    let a: Tag[], b: unknown;
    try {
      [a, b] = await Promise.all([
        fetchImageTags(request),
        projectAssets
          ? Promise.resolve([])
          : request('/image-tags/assets?include_trashed=' + trash),
      ]);
    } catch (error) {
      if (version === loadVersion.current) throw error;
      return;
    }
    if (version !== loadVersion.current) return;
    if (!Array.isArray(b)) throw new InterfaceError('imageTags.loadError');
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
  const toggleSelection = (ids: string[]) => {
    if (!ids.length) return;
    setSelected((current) =>
      ids.every((id) => current.includes(id))
        ? current.filter((id) => !ids.includes(id))
        : [...new Set([...current, ...ids])],
    );
  };
  const selectionState = (ids: string[]) =>
    ids.length > 0 && ids.every((id) => selected.includes(id));
  const selection = (id: string, assetName: string) => (
    <label className="card-check">
      <input
        type="checkbox"
        aria-label={t('imageTags.selectImage', {name: assetName})}
        checked={selected.includes(id)}
        onChange={(e) => {
          const checked = e.target.checked;
          setSelected((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
        }}
      />
    </label>
  );
  return (
    <section
      className={children ? 'image-tag-workspace gallery-workspace' : 'image-tag-workspace'}
      ref={workspaceRef}
      tabIndex={-1}
    >
      {editingAsset && (
        <ImageTagEditor
          key={editingAsset.id}
          asset={editingAsset}
          tags={tags}
          request={request}
          assigned={assigned}
          onAssigned={(ids) => {
            setAssigned(ids);
            setCommittedTags((current) => ({...current, [editingAsset.id]: ids}));
          }}
          onClose={() => setEditingAsset(null)}
          fallbackFocus={workspaceRef}
          refresh={async () => {
            await onAssetsChanged?.();
            await load();
          }}
        />
      )}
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
            {t('manageTags.title')}
          </button>
        )}
        {dialog === 'manage' && (
          <ManageTagsDialog
            request={request}
            initialTab="images"
            onClose={() => setDialog(null)}
            onImagesChanged={async () => {
              await onAssetsChanged?.();
              await load();
            }}
          />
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
      {error != null && dialog !== 'manage' && <p role="alert">{interfaceError(error)}</p>}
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
          selection,
          () => setSelected([]),
          (asset) => (
            <button
              type="button"
              className="icon image-tag-manage"
              aria-label={t('imageTags.manageImage', {name: asset.name})}
              title={t('imageTags.manageImage', {name: asset.name})}
              onClick={() => {
                setAssigned(committedTags[asset.id] ?? asset.image_tag_ids ?? []);
                setEditingAsset(asset);
              }}
            >
              <TagIcon size={18} aria-hidden="true" />
            </button>
          ),
          (afterDelete) =>
            projectId && (
              <GalleryBulkActions
                projectId={projectId}
                chosen={chosen}
                tags={tags}
                request={request}
                clearSelection={() => setSelected([])}
                afterDelete={afterDelete}
                refresh={async () => {
                  await onAssetsChanged?.();
                  await load();
                }}
              />
            ),
          toggleSelection,
          selectionState,
        )
      ) : (
        <div className="gallery">
          {visible.map((a) => (
            <article key={a.id}>
              <div className="gallery-image">
                <img src={'/api/image-tags/assets/' + a.id + '/file'} alt={a.name} />
                {selection(a.id, a.name)}
              </div>
              <div className="gallery-info">
                <h3>{a.name}</h3>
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
