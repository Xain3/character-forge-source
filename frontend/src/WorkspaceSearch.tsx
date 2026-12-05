import React, {useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Search, X} from './icons';
import './workspace-search.css';

export type WorkspaceSection = 'board' | 'templates' | 'saved-cards' | 'gallery' | 'history';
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

export function WorkspaceSearch({
  value,
  onChange,
  scope,
  onScopeChange,
  collapsible = false,
}: {
  value: string;
  onChange: (value: string) => void;
  scope: WorkspaceSection | 'all';
  onScopeChange: (scope: WorkspaceSection | 'all') => void;
  collapsible?: boolean;
}) {
  const {t} = useTranslation();
  const [expanded, setExpanded] = useState(!collapsible);
  const input = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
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
        aria-label={t('workspace.search.label')}
        placeholder={t('workspace.search.placeholder')}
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
      {scope === 'all' && (
        <span className="workspace-search-scope">{t('workspace.search.all')}</span>
      )}
      <select
        aria-label={t('workspace.search.scope')}
        value={scope}
        onChange={(event) => onScopeChange(event.target.value as WorkspaceSection | 'all')}
      >
        {workspaceSections.map((section) => (
          <option key={section} value={section}>
            {t(sectionKeys[section])}
          </option>
        ))}
        <option value="all">{t('workspace.search.all')}</option>
      </select>
    </div>
  );
}
