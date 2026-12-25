import {useState, type ReactNode} from 'react';
import {ChevronDown, ChevronRight} from '../shared/icons';

const sidebarSectionsStorageKey = 'character-forge:sidebar-sections';

export type SidebarSectionKey = 'source' | 'references' | 'instructions';

function readSidebarSections() {
  try {
    return JSON.parse(window.localStorage.getItem(sidebarSectionsStorageKey) || '{}');
  } catch {
    return {};
  }
}

export function readSidebarSection(key: SidebarSectionKey) {
  const value = readSidebarSections()?.[key];
  return typeof value === 'boolean' ? value : true;
}

function saveSidebarSection(key: SidebarSectionKey, open: boolean) {
  try {
    const sections = {...readSidebarSections(), [key]: open};
    window.localStorage.setItem(sidebarSectionsStorageKey, JSON.stringify(sections));
  } catch {
    // Keep using the in-memory state when storage is unavailable or full.
  }
}

export function SidebarSection({
  storageKey,
  title,
  aside,
  children,
  className,
  contentId,
}: {
  storageKey: SidebarSectionKey;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  contentId: string;
}) {
  const [open, setOpen] = useState(() => readSidebarSection(storageKey));

  return (
    <div className={className ? `sidebar-section ${className}` : 'sidebar-section'}>
      <div className="sidebar-section-header">
        <button
          type="button"
          className="side-head sidebar-section-trigger"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => {
            const next = !open;
            setOpen(next);
            saveSidebarSection(storageKey, next);
          }}
        >
          <span className="sidebar-section-title">
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {title}
          </span>
        </button>
        {aside}
      </div>
      <div className="sidebar-section-content" id={contentId} hidden={!open}>
        {open && children}
      </div>
    </div>
  );
}
