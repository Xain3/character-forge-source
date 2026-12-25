import {useState, type ReactNode} from 'react';
import {ChevronDown, ChevronRight} from '../shared/icons';

const sidebarSectionsStorageKey = 'character-forge:sidebar-sections';

export type SidebarSectionKey = 'references' | 'instructions';

export function readSidebarSection(key: SidebarSectionKey) {
  try {
    const value = JSON.parse(window.localStorage.getItem(sidebarSectionsStorageKey) || '{}');
    return typeof value?.[key] === 'boolean' ? value[key] : true;
  } catch {
    return true;
  }
}

function saveSidebarSection(key: SidebarSectionKey, open: boolean) {
  try {
    const value = JSON.parse(window.localStorage.getItem(sidebarSectionsStorageKey) || '{}');
    window.localStorage.setItem(sidebarSectionsStorageKey, JSON.stringify({...value, [key]: open}));
  } catch {
    window.localStorage.setItem(sidebarSectionsStorageKey, JSON.stringify({[key]: open}));
  }
}

export function SidebarSection({
  storageKey,
  title,
  aside,
  children,
  className,
  triggerClassName,
  contentId,
}: {
  storageKey: SidebarSectionKey;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  triggerClassName: string;
  contentId: string;
}) {
  const [open, setOpen] = useState(() => readSidebarSection(storageKey));

  return (
    <div className={className}>
      <button
        type="button"
        className={triggerClassName}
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
        {aside}
      </button>
      {open && <div id={contentId}>{children}</div>}
    </div>
  );
}
