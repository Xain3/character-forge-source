import {RadioChoices} from '../../shared/RadioChoices';
import {ActiveFilterSummary} from '../../shared/ActiveFilterSummary';
import {SelectionFeedback} from '../../shared/SelectionFeedback';
import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {formatList, formatNumber, InterfaceError, interfaceError} from '../../i18n/i18n';
import {caseFold} from '../../shared/caseFold';
import {ChevronDown, Download, Layers, Tag as TagIcon, Trash2, X} from '../../shared/icons';
import {BatchImageExportDialog} from './ImageExport';
import {downloadGalleryExport} from './imageExport';
import {Editor, TagDialog} from './TagControls';
import {
  BulkReferencePreservationDialog,
  type BulkReferenceReview,
  type ReferenceChoices,
} from '../cards/BulkReferencePreservationDialog';
export {Editor, TagDialog} from './TagControls';
import {matchesSearch, type WorkspaceSearchFields} from '../../workspace/WorkspaceSearch';
import '../../styles/selected-card-actions.css';
import '../../styles/menu.css';
import '../../styles/image-tags.css';
import {rule, hasRule, matches, type Rule} from './tagRules';
export {rule, hasRule, matches} from './tagRules';
export type {Rule} from './tagRules';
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
type Request = (path: string, method?: string, body?: unknown) => Promise<unknown>;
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
            <label key={tag.id} className="inline image-tag-choice">
              <input
                type="checkbox"
                checked={assigned.includes(tag.id)}
                onChange={(event) => void toggle(tag.id, event.target.checked)}
              />
              <span>{tag.name}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="muted">{t('imageTags.noTags')}</p>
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
  const [bulkReview, setBulkReview] = useState<{
    ids: string[];
    references: BulkReferenceReview;
    versions: Record<string, string>;
  } | null>(null);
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
    setPending(true);
    setError(null);
    try {
      const base = '/projects/' + encodeURIComponent(projectId) + '/assets/batch-delete';
      const preview = (await request(base + '/preview', 'POST', {
        asset_ids: ids,
      })) as {references?: BulkReferenceReview; versions: Record<string, string>};
      const references = (preview.references || []) as BulkReferenceReview;
      if (references.some((reference) => reference.branches.length > 0)) {
        setBulkReview({ids, references, versions: preview.versions});
        return;
      }
      if (!window.confirm(t('imageTags.deleteSelectedConfirm', {count: ids.length}))) return;
      await request(base + '/apply', 'POST', {
        asset_ids: ids,
        expected_versions: preview.versions,
        choices: Object.fromEntries(references.map((reference) => [reference.id, {}])),
        confirmed: true,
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
  async function confirmBulkDelete(choices: ReferenceChoices) {
    if (!bulkReview) return;
    setPending(true);
    setError(null);
    try {
      await request(
        '/projects/' + encodeURIComponent(projectId) + '/assets/batch-delete/apply',
        'POST',
        {
          asset_ids: bulkReview.ids,
          expected_versions: bulkReview.versions,
          choices,
          confirmed: true,
        },
      );
      const ids = bulkReview.ids;
      setBulkReview(null);
      clearSelection();
      await afterDelete(ids);
      await refresh();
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
      <div className="gallery-bulk-actions" hidden={!chosen.length && !error && !pending}>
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
      {bulkReview && (
        <BulkReferencePreservationDialog
          references={bulkReview.references}
          onClose={() => setBulkReview(null)}
          onConfirm={confirmBulkDelete}
        />
      )}
    </>
  );
}
export type TagType = 'images' | 'cards';
export type TagRename = {oldName: string; newName: string; oldId?: string; newId?: string};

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
  onImagesChanged: (rename?: TagRename) => Promise<void>;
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
        <ul className="manage-tag-list">
          {[...tags].map(([key, {name, cardIds}]) => (
            <li key={key} className="manage-tag-row">
              <span className="manage-tag-name">
                {name} ({formatNumber(cardIds.size)})
              </span>
              <div className="manage-tag-actions">
                <button
                  type="button"
                  className="secondary manage-tag-delete"
                  disabled={busy}
                  onClick={(event) => void remove(event.currentTarget, name, cardIds)}
                >
                  {t('imageTags.remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ImageTagManager({
  request,
  onChanged,
}: {
  request: Request;
  onChanged: (rename?: TagRename) => Promise<void>;
}) {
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

  async function act(mutate: () => Promise<unknown>, rename?: TagRename) {
    setBusy(true);
    setError(null);
    try {
      await mutate();
      const [tags] = await Promise.all([fetchImageTags(request), onChanged(rename)]);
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
        className="manage-tag-create"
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
        <button className="primary" disabled={busy}>
          {t('imageTags.create')}
        </button>
      </form>
      {!busy && tags.length === 0 ? (
        <p className="muted">{t('imageTags.noTags')}</p>
      ) : (
        <ul className="manage-tag-list">
          {tags.map((x) => (
            <li key={x.id} className="manage-tag-row">
              <span className="manage-tag-name">
                {x.name} ({formatNumber(x.count)})
              </span>
              <div className="manage-tag-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    const n = window.prompt(t('imageTags.renamePrompt'), x.name);
                    if (!n?.trim()) return;
                    const other = tags.find(
                      (y) => y.id !== x.id && caseFold(y.name) === caseFold(n.trim()),
                    );
                    if (other && !window.confirm(t('imageTags.mergeConfirm', {name: other.name})))
                      return;
                    void act(
                      () => request('/image-tags/' + x.id, 'PATCH', {name: n, merge: !!other}),
                      {
                        oldName: x.name,
                        newName: other?.name ?? n.trim().toLowerCase(),
                        oldId: x.id,
                        newId: other?.id ?? x.id,
                      },
                    );
                  }}
                >
                  {t('imageTags.rename')}
                </button>
                <button
                  type="button"
                  className="secondary manage-tag-delete"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(t('imageTags.deleteConfirm', {name: x.name, count: x.count}))
                    )
                      void act(() => request('/image-tags/' + x.id, 'DELETE'), {
                        oldName: x.name,
                        newName: '',
                        oldId: x.id,
                      });
                  }}
                >
                  {t('imageTags.delete')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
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
  onAssetsChanged?: (rename?: TagRename) => Promise<void>;
  children?: (
    visibleIds: Set<string>,
    selection: (id: string, name: string) => ReactNode,
    clearSelection: () => void,
    tagAction: (asset: Asset) => ReactNode,
    bulkActions: (afterDelete: (ids: string[]) => Promise<void>) => ReactNode,
    toggleSelection: (ids: string[]) => void,
    selectionState: (ids: string[]) => boolean,
    selectedIds: string[],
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
  function reconcile(catalog: Tag[], change?: TagRename) {
    const valid = new Set(catalog.map((item) => item.id));
    const map = (id: string) => (id === change?.oldId ? change.newId || '' : id);
    const rewrite = (value: Rule): Rule | null => {
      if (value.op === 'tag' && value.tag) {
        const id = map(value.tag);
        return valid.has(id) ? {...value, tag: id} : null;
      }
      if (!value.children.length) return value;
      const children = value.children.map(rewrite).filter((child): child is Rule => child !== null);
      return children.length ? {...value, children} : null;
    };
    setFilter((current) => [...new Set(current.map(map).filter((id) => valid.has(id)))]);
    setTag((current) => (valid.has(map(current)) ? map(current) : ''));
    setExpr((current) => rewrite(current) ?? rule('and'));
  }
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
    reconcile(a);
    setTags(a);
    setAssets(projectId ? b.filter((x: Asset) => x.project_id === projectId) : b);
  }
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const versionRef = loadVersion;
    void loadRef.current().catch(setError);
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
  const allAssets = projectAssets ?? assets;
  const visible = allAssets.filter((a) => {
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
  const visibleIdSet = new Set(visible.map((asset) => asset.id));
  const chosen = visible.filter((a) => selected.includes(a.id));
  const hiddenSelectedIds = selected.filter((id) => !visibleIdSet.has(id));
  const selectedTagNames = filter
    .map((id) => tags.find((item) => item.id === id)?.name)
    .filter((value): value is string => Boolean(value));
  const activeFilterItems = [
    ...(selectedTagNames.length > 0
      ? [
          formatList(selectedTagNames, {
            type: mode === 'all' ? 'conjunction' : 'disjunction',
          }),
        ]
      : []),
    ...(untagged ? [t('imageTags.untagged')] : []),
    ...(advanced && hasRule(expr) ? [t('imageTags.advanced')] : []),
    ...(trash ? [t('imageTags.includeTrash')] : []),
  ];
  function clearTagFilters(includeSearch = false) {
    setFilter([]);
    setMode('all');
    setUntagged(false);
    setAdvanced(false);
    setExpr(rule('and'));
    setTrash(false);
    if (includeSearch) setQuery('');
  }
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
            {!children && (
              <span
                className="gallery-count image-tag-results-count"
                role="status"
                aria-label={t('imageTags.results', {
                  count: visible.length,
                  number: formatNumber(visible.length),
                })}
              >
                {formatNumber(visible.length)}
              </span>
            )}
          </div>
        )}
        {!workspaceFilter && (
          <button type="button" className="secondary" onClick={() => setDialog('manage')}>
            {t('manageTags.title')}
          </button>
        )}
        {dialog === 'manage' && (
          <ManageTagsDialog
            request={request}
            initialTab="images"
            onClose={() => setDialog(null)}
            onImagesChanged={async (rename) => {
              const catalog = await fetchImageTags(request);
              reconcile(catalog, rename);
              await onAssetsChanged?.(rename);
              await load();
            }}
          />
        )}
        {!workspaceFilter && (
          <details className="image-tag-filter">
            <summary>{t('imageTags.filter')}</summary>
            <fieldset aria-label={t('imageTags.filter')}>
              {!projectId && (
                <label className="inline image-tag-filter-option">
                  <input
                    type="checkbox"
                    checked={trash}
                    onChange={(e) => setTrash(e.target.checked)}
                  />
                  <span>{t('imageTags.includeTrash')}</span>
                </label>
              )}
              <label className="inline image-tag-filter-option">
                <input
                  type="checkbox"
                  checked={untagged}
                  onChange={(e) => setUntagged(e.target.checked)}
                />
                <span>{t('imageTags.untagged')}</span>
              </label>
              <RadioChoices
                legend={t('imageTags.match')}
                variant="segmented"
                value={mode}
                onChange={setMode}
                options={[
                  {value: 'all', label: t('imageTags.matchAll')},
                  {value: 'any', label: t('imageTags.matchAny')},
                ]}
              />
              {tags.length > 0 ? (
                <div className="image-tag-filter-tags">
                  {tags.map((x) => (
                    <label key={x.id} className="inline image-tag-filter-option">
                      <input
                        type="checkbox"
                        checked={filter.includes(x.id)}
                        onChange={(e) =>
                          setFilter(
                            e.target.checked ? [...filter, x.id] : filter.filter((y) => y !== x.id),
                          )
                        }
                      />
                      <span>{x.name}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="muted image-tag-filter-empty">{t('imageTags.noTags')}</p>
              )}
              <div className="image-tag-filter-actions">
                <button type="button" onClick={() => setDialog('advanced')}>
                  {t('imageTags.advanced')}
                </button>
                {activeFilterItems.length > 0 && (
                  <button type="button" className="secondary" onClick={() => clearTagFilters()}>
                    {t('imageTags.clearFilters')}
                  </button>
                )}
              </div>
            </fieldset>
          </details>
        )}
        {dialog === 'advanced' && (
          <TagDialog title={t('imageTags.advanced')} onClose={() => setDialog(null)}>
            <label className="inline workspace-advanced-toggle">
              <input
                type="checkbox"
                checked={advanced}
                onChange={(e) => setAdvanced(e.target.checked)}
              />
              <span>{t('imageTags.enableAdvanced')}</span>
            </label>
            <Editor value={expr} set={setExpr} tags={tags} />
            {(advanced || hasRule(expr)) && (
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={(event) => {
                    event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
                    setAdvanced(false);
                    setExpr(rule('and'));
                  }}
                >
                  {t('imageTags.resetRules')}
                </button>
              </div>
            )}
          </TagDialog>
        )}
      </div>
      {error != null && dialog !== 'manage' && <p role="alert">{interfaceError(error)}</p>}
      <ActiveFilterSummary
        className="image-tag-active"
        label={t('imageTags.activeFilters')}
        items={activeFilterItems}
        clearLabel={t('imageTags.clearFilters')}
        onClear={() => clearTagFilters()}
      />
      {!children && (
        <SelectionFeedback
          className="selection-feedback-surface image-tag-hidden-selection"
          selectedCount={selected.length}
          hiddenCount={hiddenSelectedIds.length}
          onClear={() => setSelected((ids) => ids.filter((id) => visibleIdSet.has(id)))}
          clearLabel={t('imageTags.clearHiddenSelection')}
          detail={
            <>
              <strong>
                {t('imageTags.selected', {
                  count: selected.length,
                  number: formatNumber(selected.length),
                })}
              </strong>
              {' · '}
              <span>{t('imageTags.filteredSelected', {count: hiddenSelectedIds.length})}</span>
            </>
          }
        />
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
      ) : children ? null : (
        <p className="image-tag-hint">{t('imageTags.selectHint')}</p>
      )}
      {children ? (
        children(
          new Set(visible.map((asset) => asset.id)),
          selection,
          () => setSelected([]),
          (asset) => {
            const names = tags
              .filter((tag) =>
                (committedTags[asset.id] ?? asset.image_tag_ids ?? []).includes(tag.id),
              )
              .map((tag) => tag.name);
            return (
              <>
                {names.length > 0 && (
                  <span className="gallery-tag-names">
                    {formatList(names, {style: 'short', type: 'unit'})}
                  </span>
                )}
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
              </>
            );
          },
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
          selected,
        )
      ) : !allAssets.length ? (
        <p className="muted image-tag-empty">{t('imageTags.noImages')}</p>
      ) : !visible.length ? (
        <div className="image-tag-empty">
          <p className="muted">{t('imageTags.noResults')}</p>
          {(activeFilterItems.length > 0 || !!query.trim()) && (
            <button type="button" onClick={() => clearTagFilters(true)}>
              {t('imageTags.clearFilters')}
            </button>
          )}
        </div>
      ) : (
        <div className="gallery">
          {visible.map((a) => {
            const tagNames = tags.filter((x) => a.image_tag_ids?.includes(x.id)).map((x) => x.name);
            return (
              <article key={a.id}>
                <div className="gallery-image">
                  <img src={'/api/image-tags/assets/' + a.id + '/file'} alt={a.name} />
                  {selection(a.id, a.name)}
                </div>
                <div className="gallery-info">
                  <h3>{a.name}</h3>
                  {!projectId && (
                    <p className="muted image-tag-meta">
                      {a.project_name} — {t('imageTags.role.' + a.role)}
                      {a.trashed ? ' (' + t('imageTags.trashed') + ')' : ''}
                    </p>
                  )}
                  <p className="image-tag-card-tags">
                    {tagNames.length
                      ? formatList(tagNames, {style: 'short', type: 'unit'})
                      : t('imageTags.noTags')}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
