import {useCharacterTags} from './CharacterTags';
import {BulkCharacterTrash} from './BulkCharacterTrash';
import {CharacterNameFields} from './CharacterNameFields';
import {
  characterName,
  compactCharacterName,
  matchesCharacterName,
  namePayload,
  type CharacterNames,
} from './characterNames';
import {LinkedCharacterRecoveryDialog} from './LinkedCharacterRecoveryDialog';
import React, {useEffect, useId, useImperativeHandle, useRef, useState} from 'react';
import {trapDialogTab} from '../../shared/dialogFocus';
import {
  CharacterMarker,
  MarkerPicker,
  useMarkerDescription,
  type Marker,
  type MarkerChoice,
} from './CharacterMarker';
import {Grid2X2, List, MoreHorizontal, Plus, Search, Trash2, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError} from '../../i18n/i18n';
import {SavedIndicators} from '../cards/SavedCardEditor';
import '../../styles/character-library.css';
import '../../styles/menu.css';

export type CharacterSummary = CharacterNames & {
  id: string;
  created?: string;
  last_edited_at?: string;
  last_opened_at?: string;
  cover_asset_id?: string | null;
  marker?: Marker;
  saved_card_changes?: number;
  linked_children?: number;
  variant?: {parent_id: string; mode: 'independent' | 'linked'; has_overrides?: boolean};
};
export type CoverOptions = {
  assets: {id: string; name: string; role: string}[];
  selected_asset_id: string | null;
  selection_unavailable: boolean;
};
type Action = 'rename' | 'duplicate' | 'createFrom' | 'delete' | 'variant';
type VariantOptions = {
  mode: 'independent' | 'linked';
  copy_generated: boolean;
  copy_finished: boolean;
};
type Props = {
  characters: CharacterSummary[];
  allCharacters?: CharacterSummary[];
  activeId?: string;
  busy: boolean;
  onOpen: (id: string) => void;
  onAction: (
    action: Action,
    character: CharacterSummary,
    names: CharacterNames,
    variant?: VariantOptions,
  ) => Promise<void>;
  loadTrash: () => Promise<CharacterSummary[]>;
  onRestore: (id: string) => Promise<void>;
  homeSidebarExpanded?: boolean;
  onSidebarExpandedChange?: (expanded: boolean) => void;
  onViewAll?: () => void;
  loading?: boolean;
  loadError?: unknown;
  onRetry?: () => void;
  showTrash?: boolean;
  full?: boolean;
  onCreate?: () => void;
  loadCovers?: (id: string) => Promise<CoverOptions>;
  onMarker?: (id: string, choice: MarkerChoice) => Promise<void>;
  onCover?: (id: string, asset: string | null) => Promise<void>;
  folderControls?: React.ReactNode;
  folderAction?: (character: CharacterSummary) => React.ReactNode;
  folderFiltered?: boolean;
  onBulkTrashDone?: () => Promise<void>;
  onRecoveryDone?: () => Promise<void>;
};

export type CharacterLibraryHandle = {openTrash: () => Promise<void>};

export const CharacterLibrary = React.forwardRef<CharacterLibraryHandle, Props>(
  function CharacterLibrary(
    {
      characters,
      allCharacters = characters,
      activeId,
      busy,
      onOpen,
      onAction,
      loadTrash,
      onRestore,
      homeSidebarExpanded = false,
      onSidebarExpandedChange,
      onViewAll,
      full = false,
      onCreate,
      loadCovers,
      onMarker,
      onCover,
      loading = false,
      loadError = null,
      onRetry,
      showTrash = true,
      folderControls,
      folderAction,
      folderFiltered = false,
      onBulkTrashDone,
      onRecoveryDone,
    },
    ref,
  ) {
    const {t} = useTranslation();
    const describeMarker = useMarkerDescription();
    const [markerTarget, setMarkerTarget] = useState<CharacterSummary | null>(null);
    const [bulkSelected, setBulkSelected] = useState<string[]>([]);
    const [bulkReview, setBulkReview] = useState<string[] | null>(null);
    const [menu, setMenu] = useState<string | null>(null);
    const [dialog, setDialog] = useState<{action: Action; character: CharacterSummary} | null>(
      null,
    );
    const [trashOpen, setTrashOpen] = useState(false),
      [trash, setTrash] = useState<CharacterSummary[]>([]);
    const [recovering, setRecovering] = useState<CharacterSummary | null>(null);
    const [names, setNames] = useState<CharacterNames>({name: ''}),
      [pending, setPending] = useState(false);
    const [error, setError] = useState<unknown>(null);
    const [copyGenerated, setCopyGenerated] = useState(false);
    const [copyFinished, setCopyFinished] = useState(false);
    const [variantMode, setVariantMode] = useState<'independent' | 'linked'>('independent');
    const [query, setQuery] = useState(''),
      [sort, setSort] = useState('opened'),
      [view, setView] = useState<'grid' | 'list'>('grid');
    const [coverCharacter, setCoverCharacter] = useState<CharacterSummary | null>(null),
      [covers, setCovers] = useState<{id: string; name: string; role: string}[]>([]);
    const [loadFailed, setLoadFailed] = useState(false),
      [selectedCover, setSelectedCover] = useState<string | null>(null),
      [coverUnavailable, setCoverUnavailable] = useState(false),
      [coversLoaded, setCoversLoaded] = useState(false),
      [recentExpanded, setRecentExpanded] = useState(false);
    const recentId = useId();
    const menuRef = useRef<HTMLDivElement>(null),
      triggerRef = useRef<HTMLButtonElement | null>(null);
    const dialogRef = useRef<HTMLElement>(null),
      returnFocus = useRef<HTMLElement | null>(null),
      trashRef = useRef<HTMLButtonElement>(null);
    const isDialogOpen = !!dialog || trashOpen || !!coverCharacter || !!markerTarget;

    useEffect(() => {
      if (!menu) return;
      menuRef.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
      const outside = (event: PointerEvent) => {
        if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
      };
      document.addEventListener('pointerdown', outside);
      return () => document.removeEventListener('pointerdown', outside);
    }, [menu]);
    useEffect(() => {
      if (!isDialogOpen) return;
      const node = dialogRef.current;
      (
        node?.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)') || node
      )?.focus();
      const keydown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !pending) {
          event.preventDefault();
          setDialog(null);
          setTrashOpen(false);
          setCoverCharacter(null);
          setMarkerTarget(null);
        }
        if (event.key === 'Tab') trapDialogTab(event, node);
      };
      document.addEventListener('keydown', keydown);
      return () => document.removeEventListener('keydown', keydown);
    }, [isDialogOpen, pending]);
    useEffect(() => {
      if (!isDialogOpen && returnFocus.current) {
        if (returnFocus.current.isConnected) returnFocus.current.focus();
        else trashRef.current?.focus();
        returnFocus.current = null;
      }
    }, [isDialogOpen]);
    useEffect(() => {
      if (activeId) onSidebarExpandedChange?.(false);
    }, [activeId, onSidebarExpandedChange]);
    useEffect(() => {
      if (!activeId && !homeSidebarExpanded) setRecentExpanded(false);
    }, [activeId, homeSidebarExpanded]);
    function showAction(action: Action, character: CharacterSummary) {
      setCopyGenerated(false);
      setCopyFinished(false);
      setVariantMode('independent');
      returnFocus.current = triggerRef.current;
      setError(null);
      setLoadFailed(false);
      setMenu(null);
      setNames(
        action === 'rename'
          ? {name: character.name, display_name: character.display_name}
          : {name: t('workspace.characterCopyName', {name: character.name})},
      );
      setDialog({action, character});
    }
    async function reloadTrash() {
      setError(null);
      setLoadFailed(false);
      setPending(true);
      try {
        setTrash(await loadTrash());
      } catch (error) {
        setError(error);
        setLoadFailed(true);
      } finally {
        setPending(false);
      }
    }
    async function openTrash(trigger?: HTMLElement) {
      returnFocus.current =
        trigger || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setTrash([]);
      setTrashOpen(true);
      await reloadTrash();
    }
    const openTrashRef = useRef(openTrash);
    openTrashRef.current = openTrash;
    useImperativeHandle(ref, () => ({openTrash: () => openTrashRef.current()}), []);
    async function submit() {
      if (!dialog) return;
      setError(null);
      setPending(true);
      try {
        const payload = namePayload(
          names,
          dialog.action === 'rename' ? dialog.character : undefined,
        );
        if (dialog.action === 'variant') {
          await onAction(dialog.action, dialog.character, payload, {
            mode: variantMode,
            copy_generated: copyGenerated,
            copy_finished: copyFinished,
          });
        } else {
          await onAction(dialog.action, dialog.character, payload);
        }
        setDialog(null);
      } catch (error) {
        setError(error);
      } finally {
        setPending(false);
      }
    }
    const title = markerTarget
      ? t('workspace.marker.choose')
      : dialog
        ? t(`workspace.characterActions.${dialog.action}`)
        : coverCharacter
          ? t('workspace.library.coverTitle', {name: coverCharacter.name})
          : t('workspace.trash');
    const tags = useCharacterTags(full, allCharacters);
    const shown = [...characters]
      .filter((c) => matchesCharacterName(c, query) && tags.matches(c.id))
      .sort((a, b) => {
        const value =
          sort === 'opened' ? 'last_opened_at' : sort === 'edited' ? 'last_edited_at' : null;
        const date = value ? (b[value] || '').localeCompare(a[value] || '') : 0;
        return (
          date ||
          characterName(a).localeCompare(characterName(b)) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id)
        );
      })
      .map((character) => ({
        character,
        label: full ? characterName(character) : compactCharacterName(character, allCharacters),
      }));
    const shownIds = new Set(shown.map(({character}) => character.id));
    const hiddenSelected = bulkSelected.filter((id) => !shownIds.has(id));
    function renderVariantBranch(character: CharacterSummary, seen: Set<string>): React.ReactNode {
      if (seen.has(character.id)) return null;
      const visited = new Set(seen).add(character.id);
      const children = characters.filter((item) => item.variant?.parent_id === character.id);
      return (
        <li
          key={character.id}
          className={character.variant ? `variant-branch ${character.variant.mode}` : undefined}
        >
          <button type="button" title={character.name} onClick={() => onOpen(character.id)}>
            <CharacterMarker marker={character.marker} />
            {compactCharacterName(character, allCharacters)}
          </button>
          {character.variant && (
            <small>
              {' '}
              {t(
                character.variant.mode === 'linked'
                  ? 'workspace.variant.linked'
                  : 'workspace.variant.independent',
              )}
              {character.variant.has_overrides ? ` ${t('workspace.variant.overridden')}` : ''}
            </small>
          )}
          {children.length > 0 && (
            <ul>{children.map((child) => renderVariantBranch(child, visited))}</ul>
          )}
        </li>
      );
    }
    const familyRoots = characters.filter(
      (character) =>
        !character.variant ||
        !characters.some((parent) => parent.id === character.variant?.parent_id),
    );
    async function reloadCovers(character: CharacterSummary) {
      setError(null);
      setLoadFailed(false);
      setPending(true);
      try {
        const result = await loadCovers!(character.id);
        setCovers(result.assets);
        setSelectedCover(result.selected_asset_id);
        setCoverUnavailable(result.selection_unavailable);
        setCoversLoaded(true);
      } catch (error) {
        setError(error);
        setLoadFailed(true);
      } finally {
        setPending(false);
      }
    }
    async function openCovers(character: CharacterSummary) {
      returnFocus.current = triggerRef.current;
      setMenu(null);
      setCovers([]);
      setSelectedCover(null);
      setCoverUnavailable(false);
      setCoversLoaded(false);
      setCoverCharacter(character);
      await reloadCovers(character);
    }
    async function chooseCover(asset: string | null) {
      if (!coverCharacter) return;
      setPending(true);
      setError(null);
      try {
        await onCover!(coverCharacter.id, asset);
        setCoverCharacter(null);
      } catch (error) {
        setError(error);
      } finally {
        setPending(false);
      }
    }
    async function saveMarker(choice: MarkerChoice) {
      if (!markerTarget || !onMarker) return;
      setPending(true);
      setError(null);
      try {
        await onMarker(markerTarget.id, choice);
        setMarkerTarget(null);
      } catch (reason) {
        setError(reason);
      } finally {
        setPending(false);
      }
    }
    const trashButton = (
      <button
        ref={trashRef}
        aria-label={t('workspace.trash')}
        title={t('workspace.trash')}
        type="button"
        className="trash-link"
        onClick={(event) => void openTrash(event.currentTarget)}
      >
        <Trash2 size={17} />
        <span>{t('workspace.trash')}</span>
      </button>
    );
    return (
      <>
        {bulkReview && onBulkTrashDone && (
          <BulkCharacterTrash
            ids={bulkReview}
            onClose={() => setBulkReview(null)}
            onDone={async () => {
              setBulkReview(null);
              setBulkSelected([]);
              await onBulkTrashDone();
            }}
          />
        )}
        {recovering && (
          <LinkedCharacterRecoveryDialog
            id={recovering.id}
            onClose={() => setRecovering(null)}
            onDone={async () => {
              setRecovering(null);
              setTrash((items) => items.filter((item) => item.id !== recovering.id));
              await onRecoveryDone?.();
            }}
          />
        )}
        {full && (
          <>
            <div className="library-heading">
              <div className="library-title">
                <h1>{t('workspace.characterLibrary')}</h1>
                {!loading && !loadError && (
                  <span
                    className="library-count"
                    role="status"
                    aria-label={t('workspace.tags.results', {number: formatNumber(shown.length)})}
                  >
                    {formatNumber(shown.length)}
                  </span>
                )}
              </div>
              <button className="primary" onClick={onCreate}>
                <Plus size={17} aria-hidden="true" />
                {t('workspace.newCharacter')}
              </button>
            </div>
            <div className="library-controls">
              <label className="library-search">
                <Search size={17} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={t('workspace.library.search')}
                  placeholder={t('workspace.library.search')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              {folderControls}
              {tags.toggle}
              <select
                className="library-sort"
                aria-label={t('workspace.library.sort')}
                value={sort}
                onChange={(event) => setSort(event.target.value)}
              >
                <option value="opened">{t('workspace.library.recentlyOpened')}</option>
                <option value="edited">{t('workspace.library.recentlyEdited')}</option>
                <option value="name">{t('workspace.library.name')}</option>
              </select>
              <div className="library-view-controls">
                <div
                  className="library-view-switch"
                  role="group"
                  aria-label={t('workspace.library.view')}
                >
                  <button
                    type="button"
                    className="icon"
                    aria-label={t('workspace.library.grid')}
                    title={t('workspace.library.grid')}
                    aria-pressed={view === 'grid'}
                    onClick={() => setView('grid')}
                  >
                    <Grid2X2 size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-label={t('workspace.library.list')}
                    title={t('workspace.library.list')}
                    aria-pressed={view === 'list'}
                    onClick={() => setView('list')}
                  >
                    <List size={18} aria-hidden="true" />
                  </button>
                </div>
                {showTrash && <div className="library-trash-control">{trashButton}</div>}
              </div>
            </div>
            {tags.controls}
            {onBulkTrashDone && bulkSelected.length > 0 && (
              <div className="actions">
                {hiddenSelected.length > 0 && (
                  <div
                    className="library-hidden-selection"
                    role="status"
                    aria-label={t('workspace.bulkTrash.selectionStatus')}
                  >
                    <span>
                      <strong>
                        {t('workspace.bulkTrash.selectedCount', {count: bulkSelected.length})}
                      </strong>
                      {' · '}
                      {t('workspace.bulkTrash.hiddenCount', {count: hiddenSelected.length})}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setBulkSelected((current) => current.filter((id) => shownIds.has(id)))
                      }
                    >
                      {t('workspace.bulkTrash.clearHidden')}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setBulkReview([...bulkSelected])}
                >
                  {t('workspace.bulkTrash.review', {count: bulkSelected.length})}
                </button>
              </div>
            )}
            {characters.some((character) => character.variant) && (
              <details className="variant-families">
                <summary>{t('workspace.variant.families')}</summary>
                <p>{t('workspace.variant.connectionsHelp')}</p>
                <ul>
                  {familyRoots
                    .filter(
                      (character) =>
                        character.variant ||
                        characters.some((item) => item.variant?.parent_id === character.id),
                    )
                    .map((character) => (
                      <React.Fragment key={character.id}>
                        {character.variant && <li>{t('workspace.variant.sourceUnavailable')}</li>}
                        {renderVariantBranch(character, new Set())}
                      </React.Fragment>
                    ))}
                </ul>
              </details>
            )}
            {loading ? (
              <p role="status">{t('workspace.library.loading')}</p>
            ) : loadError ? (
              <div role="alert" className="character-dialog-error">
                {interfaceError(loadError)}{' '}
                {onRetry && <button onClick={onRetry}>{t('workspace.retry')}</button>}
              </div>
            ) : (
              !shown.length &&
              (!folderFiltered || characters.length > 0) && (
                <p className="muted">
                  {t(characters.length ? 'workspace.library.noResults' : 'workspace.library.empty')}
                </p>
              )
            )}
          </>
        )}
        {!full && shown.length > 0 && (
          <button
            type="button"
            className="recent-toggle"
            aria-expanded={recentExpanded}
            aria-controls={recentId}
            onClick={() => {
              if (!recentExpanded && !activeId && !homeSidebarExpanded)
                onSidebarExpandedChange?.(true);
              setRecentExpanded((value) => !value);
              setMenu(null);
            }}
          >
            {t(recentExpanded ? 'workspace.library.hideRecent' : 'workspace.library.showRecent', {
              count: shown.length,
              number: formatNumber(shown.length),
            })}
          </button>
        )}
        <div
          id={full ? undefined : recentId}
          className={
            full
              ? 'full-character-list ' + view
              : 'project-list' +
                (recentExpanded ? '' : ' recent-collapsed') +
                (!activeId && !homeSidebarExpanded ? ' sidebar-collapsed' : '')
          }
        >
          {(full || activeId || homeSidebarExpanded) &&
            shown.map(({character, label}) => (
              <div
                className={'project-row' + (activeId === character.id ? ' active' : '')}
                key={character.id}
              >
                {full && onBulkTrashDone && (
                  <label className="character-bulk-select">
                    <input
                      type="checkbox"
                      checked={bulkSelected.includes(character.id)}
                      aria-label={t('workspace.bulkTrash.selectCharacter', {name: character.name})}
                      aria-description={describeMarker(character.marker)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setBulkSelected((current) =>
                          checked
                            ? [...current, character.id]
                            : current.filter((id) => id !== character.id),
                        );
                      }}
                    />
                  </label>
                )}
                <button
                  className={'project ' + (activeId === character.id ? 'active' : '')}
                  title={character.name}
                  aria-label={
                    !full && label !== character.name
                      ? t('workspace.characterIdentity', {label, name: character.name})
                      : undefined
                  }
                  aria-description={
                    !full && label !== character.name ? describeMarker(character.marker) : undefined
                  }
                  onClick={() => onOpen(character.id)}
                >
                  <CharacterMarker marker={character.marker} />
                  {full && character.cover_asset_id ? (
                    <img
                      className="character-cover"
                      src={'/api/assets/' + character.cover_asset_id + '/file'}
                      alt=""
                    />
                  ) : (
                    <span className="avatar">{label.charAt(0).toUpperCase()}</span>
                  )}{' '}
                  <span className="project-name">
                    {label}
                    <SavedIndicators count={character.saved_card_changes} />
                    {full && label !== character.name && (
                      <small className="muted">{character.name}</small>
                    )}
                    {full && tags.labels(character.id)}
                  </span>
                </button>
                {full && folderAction && (
                  <div className="folder-item-action">{folderAction(character)}</div>
                )}
                <div className="character-menu" ref={menu === character.id ? menuRef : undefined}>
                  <button
                    className="icon character-menu-trigger"
                    aria-label={t('workspace.characterMenu', {name: character.name})}
                    aria-description={describeMarker(character.marker)}
                    aria-haspopup="menu"
                    aria-expanded={menu === character.id}
                    onClick={(event) => {
                      triggerRef.current = event.currentTarget;
                      setMenu(menu === character.id ? null : character.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowDown') {
                        event.preventDefault();
                        triggerRef.current = event.currentTarget;
                        setMenu(character.id);
                      }
                    }}
                  >
                    <MoreHorizontal size={18} />
                  </button>
                  {menu === character.id && (
                    <div
                      className="character-menu-popup"
                      role="menu"
                      onKeyDown={(event) => {
                        const items = Array.from(
                          event.currentTarget.querySelectorAll<HTMLButtonElement>(
                            '[role=menuitem]:not(:disabled)',
                          ),
                        );
                        const index = items.indexOf(document.activeElement as HTMLButtonElement);
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          setMenu(null);
                          triggerRef.current?.focus();
                        } else if (event.key === 'Tab') {
                          setMenu(null);
                        } else if (
                          event.key === 'ArrowDown' ||
                          event.key === 'ArrowUp' ||
                          event.key === 'Home' ||
                          event.key === 'End'
                        ) {
                          event.preventDefault();
                          const next =
                            event.key === 'Home'
                              ? 0
                              : event.key === 'End'
                                ? items.length - 1
                                : event.key === 'ArrowDown'
                                  ? (index + 1) % items.length
                                  : index <= 0
                                    ? items.length - 1
                                    : index - 1;
                          items[next]?.focus();
                        }
                      }}
                    >
                      {(['rename', 'duplicate', 'createFrom'] as const).map((action) => (
                        <button
                          type="button"
                          role="menuitem"
                          key={action}
                          onClick={() => showAction(action, character)}
                        >
                          {t(`workspace.characterActions.${action}`)}
                        </button>
                      ))}
                      {full && (
                        <button
                          role="menuitem"
                          disabled={!tags.ready}
                          onClick={() => {
                            setMenu(null);
                            tags.edit(character, triggerRef.current);
                          }}
                        >
                          {t('workspace.tags.edit')}
                        </button>
                      )}
                      {onMarker && character.marker && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            returnFocus.current = triggerRef.current;
                            setMenu(null);
                            setError(null);
                            setLoadFailed(false);
                            setMarkerTarget(character);
                          }}
                        >
                          {t('workspace.marker.choose')}
                        </button>
                      )}
                      {full && loadCovers && onCover && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void openCovers(character)}
                        >
                          {t('workspace.library.chooseCover')}
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => showAction('variant', character)}
                      >
                        {t('workspace.characterActions.variant')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="menu-danger"
                        onClick={() => showAction('delete', character)}
                      >
                        {t('workspace.characterActions.delete')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          {!full && onViewAll && (
            <button type="button" className="library-view-all" onClick={onViewAll}>
              {t('workspace.library.viewAll')}
            </button>
          )}
        </div>
        {!full && showTrash && trashButton}
        {isDialogOpen && (
          <div
            className="overlay"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget && !pending) {
                setDialog(null);
                setTrashOpen(false);
                setCoverCharacter(null);
                setMarkerTarget(null);
              }
            }}
          >
            <section
              ref={dialogRef}
              className="modal"
              role="dialog"
              aria-modal="true"
              aria-label={title}
              tabIndex={-1}
            >
              <div className="modal-heading">
                <h2>{title}</h2>
                <button
                  className="icon"
                  aria-label={t('workspace.closeDialog')}
                  disabled={pending}
                  onClick={() => {
                    setDialog(null);
                    setTrashOpen(false);
                    setCoverCharacter(null);
                    setMarkerTarget(null);
                  }}
                >
                  <X />
                </button>
              </div>
              {!!error && (
                <div className="character-dialog-error" role="alert">
                  {interfaceError(error)}
                </div>
              )}
              {pending && <p role="status">{t('workspace.library.working')}</p>}
              {loadFailed && (
                <button
                  onClick={() =>
                    void (coverCharacter ? reloadCovers(coverCharacter) : reloadTrash())
                  }
                >
                  {t('workspace.retry')}
                </button>
              )}
              {markerTarget?.marker ? (
                <>
                  <p className="marker-caption">
                    <CharacterMarker marker={markerTarget.marker} />
                    {markerTarget.name}
                  </p>
                  <MarkerPicker
                    marker={markerTarget.marker}
                    disabled={pending || busy}
                    onCancel={() => setMarkerTarget(null)}
                    onSave={(choice) => void saveMarker(choice)}
                  />
                </>
              ) : coverCharacter ? (
                <>
                  <CharacterMarker marker={coverCharacter.marker} />
                  <p>{t('workspace.library.coverHelp')}</p>
                  {coverUnavailable && (
                    <p role="status">{t('workspace.library.coverUnavailable')}</p>
                  )}
                  {coversLoaded && (
                    <div className="cover-options">
                      <button
                        disabled={pending || loadFailed}
                        aria-label={t('workspace.library.automaticCover')}
                        aria-pressed={!coverUnavailable && selectedCover === null}
                        onClick={() => void chooseCover(null)}
                      >
                        {t('workspace.library.automaticCover')}
                        {!coverUnavailable && selectedCover === null && (
                          <span className="cover-selected">
                            {t('workspace.library.selectedCover')}
                          </span>
                        )}
                      </button>
                      {covers.map((asset, index) => (
                        <button
                          key={asset.id}
                          disabled={pending}
                          aria-pressed={selectedCover === asset.id}
                          aria-label={t('workspace.library.coverOption', {
                            name: asset.name,
                            role: t(`workspace.library.coverRoles.${asset.role}`),
                            number: formatNumber(index + 1),
                            total: formatNumber(covers.length),
                          })}
                          onClick={() => void chooseCover(asset.id)}
                        >
                          <img src={'/api/assets/' + asset.id + '/file'} alt="" />
                          <span>{asset.name}</span>
                          <small>
                            {t('workspace.library.coverOptionDetail', {
                              role: t(`workspace.library.coverRoles.${asset.role}`),
                              number: formatNumber(index + 1),
                            })}
                          </small>
                          {selectedCover === asset.id && (
                            <span className="cover-selected">
                              {t('workspace.library.selectedCover')}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : dialog ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                  }}
                >
                  <p className="marker-caption">
                    <CharacterMarker marker={dialog.character.marker} />
                    {t(`workspace.characterActionHelp.${dialog.action}`, {
                      name: dialog.character.name,
                    })}
                  </p>
                  {dialog.action !== 'delete' && (
                    <CharacterNameFields value={names} onChange={setNames} />
                  )}
                  {dialog.action === 'variant' && (
                    <fieldset className="variant-options">
                      <legend>{t('workspace.variant.mode')}</legend>
                      <label>
                        <input
                          type="radio"
                          name="variant-mode"
                          checked={variantMode === 'independent'}
                          onChange={() => setVariantMode('independent')}
                        />
                        {t('workspace.variant.independentChoice')}
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="variant-mode"
                          checked={variantMode === 'linked'}
                          onChange={() => setVariantMode('linked')}
                        />
                        {t('workspace.variant.linkedChoice')}
                      </label>
                      <p>
                        {t(
                          variantMode === 'linked'
                            ? 'workspace.variant.linkedHelp'
                            : 'workspace.variant.independentHelp',
                        )}
                      </p>
                      {variantMode === 'independent' && (
                        <>
                          <strong>{t('workspace.variant.copyOptions')}</strong>
                          <label>
                            <input
                              type="checkbox"
                              checked={copyGenerated}
                              onChange={(event) => setCopyGenerated(event.target.checked)}
                            />
                            {t('workspace.variant.copyGenerated')}
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              checked={copyFinished}
                              onChange={(event) => setCopyFinished(event.target.checked)}
                            />
                            {t('workspace.variant.copyFinished')}
                          </label>
                        </>
                      )}
                    </fieldset>
                  )}
                  <div className="form-actions">
                    <button type="button" disabled={pending} onClick={() => setDialog(null)}>
                      {t('workspace.cancel')}
                    </button>
                    <button
                      className="primary"
                      disabled={
                        pending || busy || (dialog.action !== 'delete' && !names.name.trim())
                      }
                    >
                      {title}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <p>{t('workspace.trashHelp')}</p>
                  {!trash.length && !pending && !error && <p>{t('workspace.trashEmpty')}</p>}
                  <ul className="trash-list">
                    {trash.map((character) => (
                      <li key={character.id}>
                        <span className="marker-caption">
                          <CharacterMarker marker={character.marker} />
                          {character.name}
                        </span>
                        <button
                          aria-description={describeMarker(character.marker)}
                          disabled={pending}
                          onClick={() => {
                            setError(null);
                            if (character.variant?.mode === 'linked') {
                              setRecovering(character);
                              return;
                            }
                            setPending(true);
                            void onRestore(character.id)
                              .then(() =>
                                setTrash((items) =>
                                  items.filter((item) => item.id !== character.id),
                                ),
                              )
                              .catch(setError)
                              .finally(() => setPending(false));
                          }}
                        >
                          {t('workspace.restoreCharacter', {name: character.name})}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>
        )}
      </>
    );
  },
);
