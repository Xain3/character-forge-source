import {useState, useSyncExternalStore, type ReactNode, type Ref} from 'react';
import {ChevronDown, ChevronRight} from '../shared/icons';

const sidebarSectionsStorageKey = 'character-forge:sidebar-sections';
const mobileSectionsStorageKey = sidebarSectionsStorageKey + ':mobile';
const mobileQuery = '(max-width: 720px)';

function isMobile() {
  return window.matchMedia?.(mobileQuery).matches ?? false;
}

function subscribeToWidth(notify: () => void) {
  const media = window.matchMedia?.(mobileQuery);
  media?.addEventListener('change', notify);
  return () => media?.removeEventListener('change', notify);
}

export type SidebarSectionKey = 'source' | 'references' | 'instructions';

function readSidebarSections(storage: string) {
  try {
    return JSON.parse(window.localStorage.getItem(storage) || '{}');
  } catch {
    return {};
  }
}

function readSidebarSection(storage: string, key: SidebarSectionKey) {
  const value = readSidebarSections(storage)?.[key];
  return typeof value === 'boolean' ? value : undefined;
}

function saveSidebarSection(storage: string, key: SidebarSectionKey, open: boolean) {
  try {
    const sections = {...readSidebarSections(storage), [key]: open};
    window.localStorage.setItem(storage, JSON.stringify(sections));
  } catch {
    // Keep using the in-memory state when storage is unavailable or full.
  }
}

export function SidebarSection({
  storageKey,
  mobileDefaultOpen = false,
  title,
  aside,
  triggerRef,
  collapsedAction,
  collapsedSummary,
  children,
  className,
  contentId,
}: {
  storageKey: SidebarSectionKey;
  mobileDefaultOpen?: boolean;
  title: ReactNode;
  aside?: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  collapsedAction?: ReactNode;
  collapsedSummary?: ReactNode;
  children: ReactNode;
  className?: string;
  contentId: string;
}) {
  const mobile = useSyncExternalStore(subscribeToWidth, isMobile);
  const storage = mobile ? mobileSectionsStorageKey : sidebarSectionsStorageKey;
  const [preferences, setPreferences] = useState(() => ({
    [sidebarSectionsStorageKey]: readSidebarSection(sidebarSectionsStorageKey, storageKey),
    [mobileSectionsStorageKey]: readSidebarSection(mobileSectionsStorageKey, storageKey),
  }));
  const open = preferences[storage] ?? (mobile ? mobileDefaultOpen : true);

  return (
    <div className={className ? `sidebar-section ${className}` : 'sidebar-section'}>
      <div className="sidebar-section-header">
        <button
          ref={triggerRef}
          type="button"
          className="side-head sidebar-section-trigger"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => {
            const next = !open;
            setPreferences((previous) => ({...previous, [storage]: next}));
            saveSidebarSection(storage, storageKey, next);
          }}
        >
          <span className="sidebar-section-title">
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            {title}
          </span>
        </button>
        {!open && collapsedAction}
        {aside}
      </div>
      {!open && collapsedSummary}
      <div className="sidebar-section-content" id={contentId} hidden={!open}>
        {open && children}
      </div>
    </div>
  );
}
