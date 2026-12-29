import {LazyViewBoundary} from '../shared/LazyViewBoundary';
import React, {useEffect, useId, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Filter, Layers, Plus, Search, Tag, X} from '../shared/icons';
import {caseFold} from '../shared/caseFold';
import '../styles/workspace-search.css';

export type WorkspaceSection = 'board' | 'templates' | 'saved-cards' | 'gallery' | 'history';
export type WorkspaceSearchMode = 'current' | 'all';
export type WorkspaceSearchFields = 'name' | 'tag' | 'both';
export type WorkspaceSearchPreview = {
  description?: string;
  imageUrl?: string;
  metadata?: string;
};
export type WorkspaceSearchItem = {
  id: string;
  name: string;
  tags?: string[];
  tagsKnown?: boolean;
  preview?: WorkspaceSearchPreview;
  loadPreview?: () => Promise<WorkspaceSearchPreview>;
};
export const workspaceSections: WorkspaceSection[] = [
  'board',
  'templates',
  'saved-cards',
  'gallery',
  'history',
];
export const sectionKeys: Record<WorkspaceSection, string> = {
  board: 'workspace.generationCards',
  templates: 'workspace.layoutTemplates',
  'saved-cards': 'workspace.savedCards',
  gallery: 'workspace.assetGallery',
  history: 'workspace.runHistory',
};
export const matchesName = (name: string, query: string) =>
  name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
export const matchesTag = (tag: string, query: string) =>
  caseFold(tag).includes(caseFold(query.trim()));
export const matchesSearch = (
  name: string,
  tags: string[],
  query: string,
  fields: WorkspaceSearchFields,
) =>
  !query.trim() ||
  (fields !== 'tag' && matchesName(name, query)) ||
  (fields !== 'name' && tags.some((tag) => matchesTag(tag, query)));

export function WorkspaceSearchResult({
  item,
  onClick,
}: {
  item: WorkspaceSearchItem;
  onClick: () => void;
}) {
  const {t} = useTranslation();
  const previewId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const timeout = useRef<number | null>(null);
  const request = useRef(0);
  const dismissTimeout = useRef<number | null>(null);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState(item.preview);
  const [position, setPosition] = useState<{top: number; left: number; width: number}>({
    top: 0,
    left: 16,
    width: 320,
  });

  function dismiss() {
    if (timeout.current !== null) window.clearTimeout(timeout.current);
    if (dismissTimeout.current !== null) window.clearTimeout(dismissTimeout.current);
    dismissTimeout.current = null;
    timeout.current = null;
    request.current++;
    setVisible(false);
    setLoading(false);
  }

  function schedulePreview() {
    if (dismissTimeout.current !== null) window.clearTimeout(dismissTimeout.current);
    dismissTimeout.current = null;
    if (visible || timeout.current !== null) return;
    timeout.current = window.setTimeout(() => {
      timeout.current = null;
      const currentRequest = ++request.current;
      const rect = trigger.current?.getBoundingClientRect();
      const width = Math.max(200, Math.min(340, window.innerWidth - 32));
      const left = Math.max(16, Math.min(rect?.left || 16, window.innerWidth - width - 16));
      const below = (rect?.bottom || 0) + 8;
      const top = below + 250 < window.innerHeight ? below : Math.max(12, (rect?.top || 12) - 258);
      setPosition({top, left, width});
      setPreview(item.preview);
      setVisible(true);
      setLoading(!!item.loadPreview);
      if (item.loadPreview) {
        void item
          .loadPreview()
          .then((loadedPreview) => {
            if (request.current === currentRequest) setPreview(loadedPreview);
          })
          .catch(() => undefined)
          .finally(() => {
            if (request.current === currentRequest) setLoading(false);
          });
      }
    }, 500);
  }

  useEffect(
    () => () => {
      if (timeout.current !== null) window.clearTimeout(timeout.current);
      if (dismissTimeout.current !== null) window.clearTimeout(dismissTimeout.current);
      request.current++;
    },
    [],
  );

  return (
    <div
      className="workspace-search-result"
      onPointerEnter={schedulePreview}
      onPointerLeave={() => {
        dismissTimeout.current = window.setTimeout(dismiss, 200);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') dismiss();
      }}
      onFocusCapture={schedulePreview}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dismiss();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-describedby={visible ? previewId : undefined}
        onClick={onClick}
      >
        {item.name}
      </button>
      {visible && (
        <div
          className="workspace-search-preview"
          id={previewId}
          role="tooltip"
          style={{top: position.top, left: position.left, width: position.width}}
        >
          {preview?.imageUrl && <img src={preview.imageUrl} alt="" />}
          <strong>{item.name}</strong>
          {preview?.metadata && (
            <span className="workspace-search-preview-meta">{preview.metadata}</span>
          )}
          {loading ? (
            <p className="muted">{t('workspace.search.previewLoading')}</p>
          ) : (
            preview?.description && <p>{preview.description}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function WorkspaceSearch({
  value,
  onChange,
  scope,
  onScopeChange,
  fields = 'name',
  onFieldsChange,
  filterContent,
  filterActive = false,
  onFilterOpenChange,
  collapsible = false,
}: {
  value: string;
  onChange: (value: string) => void;
  scope: WorkspaceSearchMode;
  onScopeChange: (scope: WorkspaceSearchMode) => void;
  fields?: WorkspaceSearchFields;
  onFieldsChange?: (fields: WorkspaceSearchFields) => void;
  filterContent?: React.ReactNode;
  filterActive?: boolean;
  onFilterOpenChange?: (open: boolean) => void;
  collapsible?: boolean;
}) {
  const {t} = useTranslation();
  const [expanded, setExpanded] = useState(!collapsible);
  const input = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const filterGroup = useRef<HTMLDivElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  useEffect(() => {
    onFilterOpenChange?.(filterOpen);
  }, [filterOpen, onFilterOpenChange]);
  useEffect(() => {
    if (!filterOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!filterGroup.current?.contains(target) && !target?.closest('.image-tag-dialog-overlay'))
        setFilterOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [filterOpen]);
  useEffect(() => {
    if (collapsible && expanded) input.current?.focus();
    if (collapsible && !expanded && returnFocus.current) {
      toggle.current?.focus();
      returnFocus.current = false;
    }
  }, [collapsible, expanded]);
  if (collapsible && !expanded && !value) {
    return (
      <button
        type="button"
        ref={toggle}
        className="icon workspace-search-toggle"
        aria-label={t('workspace.search.open')}
        onClick={() => setExpanded(true)}
      >
        <Search size={18} />
      </button>
    );
  }
  return (
    <div
      className="workspace-search-group"
      ref={filterGroup}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && filterOpen && !event.defaultPrevented) {
          event.stopPropagation();
          setFilterOpen(false);
          filterButton.current?.focus();
        }
      }}
    >
      <div className="workspace-search" role="search">
        {collapsible && !value ? (
          <button
            type="button"
            className="icon workspace-search-clear"
            aria-label={t('workspace.search.close')}
            onClick={() => {
              returnFocus.current = true;
              setExpanded(false);
            }}
          >
            <Search size={17} aria-hidden="true" />
          </button>
        ) : (
          <Search size={17} aria-hidden="true" />
        )}
        <input
          ref={input}
          type="search"
          aria-label={t(`workspace.search.fieldLabel.${fields}`)}
          placeholder={t(`workspace.search.fieldPlaceholder.${fields}`)}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              if (value) onChange('');
              else if (collapsible) {
                returnFocus.current = true;
                setExpanded(false);
              }
            }
          }}
        />
        {value && (
          <button
            type="button"
            className="icon workspace-search-clear"
            aria-label={t('workspace.search.clear')}
            onClick={() => {
              onChange('');
              input.current?.focus();
            }}
          >
            <X size={15} />
          </button>
        )}
        {onFieldsChange && (
          <button
            type="button"
            className="workspace-search-scope-toggle workspace-search-tag-toggle"
            aria-label={t(`workspace.search.fieldMode.${fields}`)}
            title={t(`workspace.search.fieldMode.${fields}`)}
            onClick={() =>
              onFieldsChange(fields === 'name' ? 'tag' : fields === 'tag' ? 'both' : 'name')
            }
          >
            <Tag size={16} aria-hidden="true" />
            {fields === 'name' && (
              <span className="workspace-search-tag-slash" aria-hidden="true" />
            )}
            {fields === 'both' && (
              <Plus size={10} className="workspace-search-tag-plus" aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="button"
          className="workspace-search-scope-toggle"
          aria-label={t('workspace.search.searchAll')}
          aria-pressed={scope === 'all'}
          title={t(
            scope === 'all' ? 'workspace.search.switchToCurrent' : 'workspace.search.switchToAll',
          )}
          onClick={() => onScopeChange(scope === 'all' ? 'current' : 'all')}
        >
          <Layers size={16} aria-hidden="true" />
        </button>
      </div>
      <button
        ref={filterButton}
        type="button"
        className="icon workspace-search-filter"
        aria-label={t('workspace.search.filters')}
        title={t('workspace.search.filters')}
        aria-expanded={filterOpen}
        data-active={filterActive || undefined}
        aria-controls={filterOpen ? 'workspace-filter-panel' : undefined}
        disabled={!filterContent}
        onClick={() => setFilterOpen((open) => !open)}
      >
        <Filter size={17} aria-hidden="true" />
      </button>
      {filterOpen && (
        <div
          id="workspace-filter-panel"
          className="workspace-filter-panel"
          role="region"
          aria-label={t('workspace.search.filterTitle')}
        >
          <h2>{t('workspace.search.filterTitle')}</h2>
          <LazyViewBoundary
            onDismiss={() => {
              setFilterOpen(false);
              filterButton.current?.focus();
            }}
          >
            {filterContent}
          </LazyViewBoundary>
        </div>
      )}
    </div>
  );
}
