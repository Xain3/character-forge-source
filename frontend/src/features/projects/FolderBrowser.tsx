import {BulkCharacterTrash, type CharacterFolderReview} from './BulkCharacterTrash';
import React, {useEffect, useRef, useState} from 'react';
import {Folder as FolderIcon} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import {InterfaceError, interfaceError} from '../../i18n/i18n';
import '../../styles/folder-browser.css';
import {
  BulkReferencePreservationDialog,
  type BulkReferenceReview,
  type ReferenceChoices,
} from '../cards/BulkReferencePreservationDialog';

export type Folder = {id: string; name: string; item_ids: string[]};
type Item = {id: string; name: string};
type Request = (path: string, method?: string, body?: unknown) => Promise<unknown>;
type Dialog =
  {kind: 'create' | 'rename' | 'delete'; folder?: Folder} | {kind: 'membership'; item: Item};
type Props<T extends Item> = {
  scope: string;
  items: T[];
  request: Request;
  onContentsChanged: () => Promise<void>;
  onViewChanged?: () => void;
  renderHeader?: (reload: () => Promise<void>, shownItems: T[]) => React.ReactNode;
  children: (
    items: T[],
    membership: (item: T) => React.ReactNode,
    view: string,
    reload: () => Promise<void>,
  ) => React.ReactNode;
};

export function FolderBrowser<T extends Item>({
  scope,
  items,
  request,
  onContentsChanged,
  onViewChanged,
  renderHeader,
  children,
}: Props<T>) {
  const {t} = useTranslation();
  const [folders, setFolders] = useState<Folder[]>([]),
    [view, setView] = useState('all');
  const [loaded, setLoaded] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState<unknown>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null),
    [name, setName] = useState(''),
    [selected, setSelected] = useState<string[]>([]);
  const [deleteContents, setDeleteContents] = useState(false),
    [deleteIds, setDeleteIds] = useState<string[]>([]),
    [reviewFolders, setReviewFolders] = useState<Folder[]>([]);
  const [expectedMemberships, setExpectedMemberships] = useState<string[]>([]);
  const [bulkReview, setBulkReview] = useState<{
    assetIds: string[];
    references: BulkReferenceReview;
    versions: Record<string, string>;
    folderReview: {
      folder_id: string;
      expected_members: string[];
      expected_shared: string[];
      delete_item_ids: string[];
      retain_item_ids: string[];
      expected_version: string;
    };
  } | null>(null);
  const [characterReview, setCharacterReview] = useState<{
    ids: string[];
    folder: CharacterFolderReview;
  } | null>(null);
  const [sharedChoices, setSharedChoices] = useState<Record<string, 'retain' | 'delete'>>({});
  const dialogRef = useRef<HTMLElement>(null),
    viewRef = useRef<HTMLSelectElement>(null),
    returnFocus = useRef<HTMLElement | null>(null),
    generation = useRef(0);
  const base = '/folders/' + encodeURIComponent(scope);
  async function load() {
    const result = (await request(base)) as Folder[];
    if (!Array.isArray(result)) throw new InterfaceError('workspace.folders.invalidResponse');
    return result;
  }
  const loadRef = useRef(load);
  loadRef.current = load;
  async function reload() {
    const version = generation.current;
    setError(null);
    setLoaded(false);
    try {
      const result = await load();
      if (generation.current !== version) return;
      await onContentsChanged();
      if (generation.current !== version) return;
      setFolders(result);
      setView((current) =>
        current === 'all' || current === 'unfiled' || result.some((folder) => folder.id === current)
          ? current
          : 'all',
      );
      setLoaded(true);
    } catch (e) {
      if (generation.current === version) setError(e);
    }
  }
  useEffect(() => {
    const version = ++generation.current;
    setFolders([]);
    setView('all');
    setLoaded(false);
    setPending(false);
    setDialog(null);
    setCharacterReview(null);
    setBulkReview(null);
    setError(null);
    void loadRef
      .current()
      .then((result) => {
        if (generation.current === version) {
          setFolders(result);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (generation.current === version) setError(e);
      });
    return () => {
      const requestGeneration = generation.current;
      if (requestGeneration === version) generation.current = requestGeneration + 1;
    };
  }, [scope]);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (dialog?.kind === 'membership' || pending) return;
      const version = generation.current;
      void loadRef
        .current()
        .then((result) => {
          if (!active || generation.current !== version) return;
          setFolders(result);
          setView((current) =>
            current === 'all' ||
            current === 'unfiled' ||
            result.some((folder) => folder.id === current)
              ? current
              : 'all',
          );
          setLoaded(true);
        })
        .catch((e) => {
          if (active && generation.current === version) setError(e);
        });
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [scope, dialog?.kind, pending]);
  useEffect(() => {
    if (bulkReview || characterReview) return;
    if (!dialog) {
      if (pending) return;
      if (returnFocus.current) {
        if (returnFocus.current.isConnected) returnFocus.current.focus();
        else viewRef.current?.focus();
      }
      returnFocus.current = null;
      return;
    }
    const node = dialogRef.current;
    node
      ?.querySelector<HTMLElement>(
        'input:not(:disabled), select:not(:disabled), button:not(:disabled)',
      )
      ?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pending) {
        event.preventDefault();
        setDialog(null);
      }
      if (event.key === 'Tab' && node) {
        const elements = Array.from(
          node.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary',
          ),
        ).filter(
          (element) => !element.closest('details:not([open])') || element.tagName === 'SUMMARY',
        );
        if (!elements.length) {
          event.preventDefault();
          return;
        }
        const first = elements[0],
          last = elements[elements.length - 1];
        if (!node.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [dialog, pending, bulkReview, characterReview]);
  function open(next: Dialog, trigger?: HTMLElement | null) {
    returnFocus.current =
      trigger || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setError(null);
    setDialog(next);
  }
  async function openDelete(folder: Folder) {
    const version = generation.current,
      trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPending(true);
    setError(null);
    try {
      const current = await load();
      if (generation.current !== version) return;
      const target = current.find((f) => f.id === folder.id);
      if (!target) throw new InterfaceError('workspace.folders.missing');
      setFolders(current);
      setReviewFolders(current);
      setDeleteContents(false);
      setDeleteIds([]);
      setSharedChoices({});
      open({kind: 'delete', folder: target}, trigger);
    } catch (e) {
      if (generation.current === version) setError(e);
    } finally {
      if (generation.current === version) setPending(false);
    }
  }
  async function reloadReview() {
    if (dialog?.kind !== 'delete' || !dialog.folder) return;
    const version = generation.current;
    setPending(true);
    setError(null);
    try {
      const current = await load();
      if (generation.current !== version) return;
      const target = current.find((f) => f.id === dialog.folder!.id);
      if (!target) throw new InterfaceError('workspace.folders.missing');
      await onContentsChanged();
      if (generation.current !== version) return;
      setFolders(current);
      setReviewFolders(current);
      setDeleteContents(false);
      setDeleteIds([]);
      setSharedChoices({});
      setDialog({kind: 'delete', folder: target});
    } catch (e) {
      if (generation.current === version) setError(e);
    } finally {
      if (generation.current === version) setPending(false);
    }
  }
  function memberships(id: string) {
    return folders.filter((folder) => folder.item_ids.includes(id)).map((folder) => folder.id);
  }
  async function startMembership(item: T) {
    const version = generation.current,
      trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPending(true);
    setError(null);
    try {
      const current = await load();
      if (generation.current !== version) return;
      const ids = current
        .filter((folder) => folder.item_ids.includes(item.id))
        .map((folder) => folder.id);
      setFolders(current);
      setSelected(ids);
      setExpectedMemberships(ids);
      open({kind: 'membership', item}, trigger);
    } catch (e) {
      if (generation.current === version) setError(e);
    } finally {
      if (generation.current === version) setPending(false);
    }
  }
  async function submit() {
    if (!dialog || pending || reviewIncomplete) return;
    const version = generation.current;
    setPending(true);
    setError(null);
    try {
      if (dialog.kind === 'create' || dialog.kind === 'rename') {
        const trimmed = name.trim();
        if (!trimmed || trimmed.length > 120)
          throw new InterfaceError('workspace.folders.invalidName');
        await request(
          dialog.kind === 'create' ? base : base + '/' + encodeURIComponent(dialog.folder!.id),
          dialog.kind === 'create' ? 'POST' : 'PATCH',
          {name: trimmed},
        );
      } else if (dialog.kind === 'membership')
        await request(base + '/items/' + encodeURIComponent(dialog.item.id), 'PUT', {
          folder_ids: selected,
          expected_folder_ids: expectedMemberships,
        });
      else if (dialog.kind === 'delete') {
        const target = dialog.folder!;
        if (deleteContents) {
          const members = target.item_ids;
          const shared = members.filter((id) =>
            reviewFolders.some((f) => f.id !== target.id && f.item_ids.includes(id)),
          );
          const deletions = members.filter(
            (id) =>
              items.some((item) => item.id === id) &&
              (shared.includes(id) ? sharedChoices[id] === 'delete' : deleteIds.includes(id)),
          );
          if (scope !== 'characters') {
            const folderReview = {
              folder_id: target.id,
              expected_members: members,
              expected_shared: shared,
              delete_item_ids: deletions,
              retain_item_ids: members.filter((id) => !deletions.includes(id)),
            };
            const batch = '/projects/' + encodeURIComponent(scope) + '/assets/batch-delete';
            const preview = (await request(batch + '/preview', 'POST', {
              asset_ids: deletions,
              folder_review: folderReview,
            })) as {
              references?: BulkReferenceReview;
              folder_version: string;
              versions: Record<string, string>;
            };
            const references = (preview.references || []) as BulkReferenceReview;
            const reviewedFolder = {
              ...folderReview,
              expected_version: preview.folder_version as string,
            };
            if (references.some((reference) => reference.branches.length > 0)) {
              setBulkReview({
                assetIds: deletions,
                references,
                versions: preview.versions,
                folderReview: reviewedFolder,
              });
              return;
            }
            await request(batch + '/apply', 'POST', {
              asset_ids: deletions,
              folder_review: reviewedFolder,
              expected_versions: preview.versions,
              choices: Object.fromEntries(references.map((reference) => [reference.id, {}])),
              confirmed: true,
            });
          } else if (deletions.length) {
            const folderReview = {
              folder_id: target.id,
              expected_members: members,
              expected_shared: shared,
              delete_item_ids: deletions,
              retain_item_ids: members.filter((id) => !deletions.includes(id)),
            };
            const preview = (await request('/projects/bulk-trash/preview', 'POST', {
              project_ids: deletions,
              folder_review: folderReview,
            })) as {requires_review: boolean; boundary: unknown[]; blockers: unknown[]};
            if (preview.requires_review || preview.boundary.length || preview.blockers.length) {
              setCharacterReview({ids: deletions, folder: folderReview});
              return;
            }
            await request(base + '/' + encodeURIComponent(target.id) + '/delete', 'POST', {
              expected_members: members,
              expected_shared: shared,
              delete_item_ids: deletions,
              retain_item_ids: members.filter((id) => !deletions.includes(id)),
            });
          } else {
            await request(base + '/' + encodeURIComponent(target.id) + '/delete', 'POST', {
              expected_members: members,
              expected_shared: shared,
              delete_item_ids: deletions,
              retain_item_ids: members.filter((id) => !deletions.includes(id)),
            });
          }
        } else await request(base + '/' + encodeURIComponent(target.id), 'DELETE');
        if (generation.current === version) setView('all');
      }
      if (generation.current !== version) return;
      setDialog(null);
      try {
        const updated = await load();
        if (generation.current !== version) return;
        setFolders(updated);
        setLoaded(true);
        await onContentsChanged();
      } catch (e) {
        if (generation.current === version) {
          setLoaded(false);
          setError(e);
        }
      }
    } catch (e) {
      if (generation.current === version) setError(e);
    } finally {
      if (generation.current === version) setPending(false);
    }
  }
  async function confirmBulkFolderDelete(choices: ReferenceChoices) {
    if (!bulkReview) return;
    const version = generation.current;
    setPending(true);
    setError(null);
    try {
      const batch = '/projects/' + encodeURIComponent(scope) + '/assets/batch-delete';
      await request(batch + '/apply', 'POST', {
        asset_ids: bulkReview.assetIds,
        folder_review: bulkReview.folderReview,
        expected_versions: bulkReview.versions,
        choices,
        confirmed: true,
      });
      if (generation.current !== version) return;
      setBulkReview(null);
      setDialog(null);
      const updated = await load();
      if (generation.current !== version) return;
      setFolders(updated);
      setLoaded(true);
      await onContentsChanged();
    } catch (e) {
      if (generation.current === version) throw e;
    } finally {
      if (generation.current === version) setPending(false);
    }
  }
  const folder = folders.find((f) => f.id === view);
  const shown = items.filter(
    (item) =>
      view === 'all' ||
      (view === 'unfiled'
        ? memberships(item.id).length === 0
        : !!folder?.item_ids.includes(item.id)),
  );
  const review = dialog?.kind === 'delete' ? dialog.folder : undefined;
  const visibleById = new Map(items.map((item) => [item.id, item]));
  const shared = (id: string) =>
    reviewFolders.some((f) => f.id !== review?.id && f.item_ids.includes(id));
  const reviewIncomplete =
    !!review &&
    deleteContents &&
    review.item_ids.some(
      (id) =>
        shared(id) &&
        (!sharedChoices[id] || (sharedChoices[id] === 'delete' && !visibleById.has(id))),
    );
  const title =
    dialog?.kind === 'membership'
      ? t('workspace.folders.membershipTitle', {name: dialog.item.name})
      : t(`workspace.folders.${dialog?.kind || 'create'}Title`, {
          name: dialog && 'folder' in dialog ? dialog.folder?.name : '',
        });
  return (
    <>
      {renderHeader?.(reload, shown)}
      <div className="folder-browser" role="group" aria-label={t('workspace.folders.browser')}>
        <select
          ref={viewRef}
          aria-label={t('workspace.folders.view')}
          value={view}
          disabled={!loaded || pending}
          onChange={(event) => {
            setView(event.target.value);
            onViewChanged?.();
          }}
        >
          <option value="all">{t('workspace.folders.all')}</option>
          <option value="unfiled">{t('workspace.folders.unfiled')}</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!loaded || pending}
          onClick={() => {
            setName('');
            open({kind: 'create'});
          }}
        >
          {t('workspace.folders.create')}
        </button>
        {folder && (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setName(folder.name);
                open({kind: 'rename', folder});
              }}
            >
              {t('workspace.folders.rename')}
            </button>
            <button type="button" disabled={pending} onClick={() => void openDelete(folder)}>
              {t('workspace.folders.delete')}
            </button>
          </>
        )}
      </div>
      {!loaded && !error && <p role="status">{t('workspace.folders.loading')}</p>}
      {!!error && !dialog && (
        <div role="alert" className="character-dialog-error">
          {interfaceError(error)}{' '}
          <button type="button" onClick={() => void reload()}>
            {t('workspace.retry')}
          </button>
        </div>
      )}
      {loaded && !shown.length && view !== 'all' && <p>{t('workspace.folders.empty')}</p>}
      {children(
        shown,
        (item) => (
          <button
            type="button"
            className="icon folder-manage"
            disabled={!loaded || pending}
            onClick={() => void startMembership(item)}
            aria-label={t('workspace.folders.manageItem', {name: item.name})}
            title={t('workspace.folders.manageItem', {name: item.name})}
          >
            <FolderIcon size={18} aria-hidden="true" />
          </button>
        ),
        view,
        reload,
      )}
      {dialog && (
        <div
          className="overlay"
          aria-hidden={!!characterReview || !!bulkReview}
          inert={!!characterReview || !!bulkReview}
        >
          <section
            className="modal folder-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            ref={dialogRef}
            tabIndex={-1}
          >
            <h2>{title}</h2>
            {!!error && (
              <div role="alert" className="character-dialog-error">
                {interfaceError(error)}
              </div>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {(dialog.kind === 'create' || dialog.kind === 'rename') && (
                <label>
                  {t('workspace.folders.name')}
                  <input
                    required
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
              )}
              {dialog.kind === 'membership' && (
                <>
                  <label>
                    {t('workspace.folders.move')}
                    <select
                      value={selected.length > 1 ? 'multiple' : selected[0] || ''}
                      onChange={(event) =>
                        setSelected(event.target.value ? [event.target.value] : [])
                      }
                    >
                      {selected.length > 1 && (
                        <option value="multiple" disabled>
                          {t('workspace.folders.multiple')}
                        </option>
                      )}
                      <option value="">{t('workspace.folders.unfiled')}</option>
                      {folders.map((f) => (
                        <option value={f.id} key={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <details>
                    <summary>{t('workspace.folders.additional')}</summary>
                    <p>{t('workspace.folders.membershipHelp')}</p>
                    {folders.map((f) => (
                      <label className="folder-choice" key={f.id}>
                        <input
                          type="checkbox"
                          checked={selected.includes(f.id)}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            setSelected((ids) =>
                              checked ? [...ids, f.id] : ids.filter((id) => id !== f.id),
                            );
                          }}
                        />
                        {f.name}
                      </label>
                    ))}
                  </details>
                  {!folders.length && <p>{t('workspace.folders.noFolders')}</p>}
                </>
              )}
              {review && (
                <>
                  <p>{t('workspace.folders.deleteHelp', {name: review.name})}</p>
                  <label className="folder-choice">
                    <input
                      type="checkbox"
                      checked={deleteContents}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setDeleteContents(checked);
                        setDeleteIds(
                          checked
                            ? review.item_ids.filter((id) => visibleById.has(id) && !shared(id))
                            : [],
                        );
                        setSharedChoices({});
                      }}
                    />
                    {t('workspace.folders.deleteContents')}
                  </label>
                  {deleteContents && (
                    <>
                      <p>
                        {t(
                          scope === 'characters'
                            ? 'workspace.folders.characterDeleteHelp'
                            : 'workspace.folders.galleryDeleteHelp',
                        )}
                      </p>
                      <p>{t('workspace.folders.reviewHelp')}</p>
                      {review.item_ids.length === 0 && <p>{t('workspace.folders.noMembers')}</p>}
                      <ul className="folder-review">
                        {review.item_ids.map((id) => {
                          const item = visibleById.get(id),
                            itemName = item?.name || t('workspace.folders.unavailable', {id});
                          return (
                            <li key={id}>
                              {shared(id) ? (
                                <fieldset>
                                  <legend>
                                    {itemName} — {t('workspace.folders.shared')}
                                  </legend>
                                  {!item && <p>{t('workspace.folders.retained')}</p>}
                                  <label className="folder-choice">
                                    <input
                                      type="radio"
                                      name={'folder-review-' + id}
                                      checked={sharedChoices[id] === 'retain'}
                                      onChange={() =>
                                        setSharedChoices((choices) => ({
                                          ...choices,
                                          [id]: 'retain',
                                        }))
                                      }
                                    />
                                    {t('workspace.folders.retainItem')}
                                  </label>
                                  <label className="folder-choice">
                                    <input
                                      type="radio"
                                      name={'folder-review-' + id}
                                      disabled={!item}
                                      checked={!!item && sharedChoices[id] === 'delete'}
                                      onChange={() =>
                                        setSharedChoices((choices) => ({
                                          ...choices,
                                          [id]: 'delete',
                                        }))
                                      }
                                    />
                                    {t('workspace.folders.deleteItem')}
                                  </label>
                                </fieldset>
                              ) : (
                                <label className="folder-choice">
                                  <input
                                    type="checkbox"
                                    disabled={!item}
                                    checked={!!item && deleteIds.includes(id)}
                                    onChange={(event) => {
                                      const checked = event.target.checked;
                                      setDeleteIds((ids) =>
                                        checked
                                          ? [...ids, id]
                                          : ids.filter((value) => value !== id),
                                      );
                                    }}
                                  />
                                  <span>
                                    {itemName}
                                    {!item && <small> {t('workspace.folders.retained')}</small>}
                                  </span>
                                </label>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      {reviewIncomplete && (
                        <p role="status">{t('workspace.folders.chooseShared')}</p>
                      )}
                    </>
                  )}
                  <button type="button" disabled={pending} onClick={() => void reloadReview()}>
                    {t('workspace.folders.reloadReview')}
                  </button>
                </>
              )}
              <div className="form-actions">
                <button type="button" disabled={pending} onClick={() => setDialog(null)}>
                  {t('workspace.cancel')}
                </button>
                <button
                  className="primary"
                  disabled={
                    pending ||
                    reviewIncomplete ||
                    ((dialog.kind === 'create' || dialog.kind === 'rename') && !name.trim())
                  }
                >
                  {dialog.kind === 'delete'
                    ? t('workspace.folders.confirmDelete')
                    : t('workspace.folders.save')}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {characterReview && (
        <BulkCharacterTrash
          ids={characterReview.ids}
          folderReview={characterReview.folder}
          request={request}
          onClose={() => setCharacterReview(null)}
          onDone={async () => {
            setCharacterReview(null);
            setDialog(null);
            setView('all');
            await reload();
          }}
        />
      )}
      {bulkReview && (
        <BulkReferencePreservationDialog
          references={bulkReview.references}
          onClose={() => setBulkReview(null)}
          onConfirm={confirmBulkFolderDelete}
        />
      )}
    </>
  );
}
