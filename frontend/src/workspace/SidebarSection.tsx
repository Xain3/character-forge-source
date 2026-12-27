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

export function useSidebarSections(imagesFirst = false) {
  const mobile = useSyncExternalStore(subscribeToWidth, isMobile);
  const storage = mobile ? mobileSectionsStorageKey : sidebarSectionsStorageKey;
  const [prefs, setPrefs] = useState<Record<string, Partial<Record<SidebarSectionKey, boolean>>>>(
    () => ({
      [sidebarSectionsStorageKey]: readSidebarSections(sidebarSectionsStorageKey),
      [mobileSectionsStorageKey]: readSidebarSections(mobileSectionsStorageKey),
    }),
  );
  function save(change: Partial<Record<SidebarSectionKey, boolean>>) {
    const next = {...prefs[storage], ...change};
    setPrefs({...prefs, [storage]: next});
    try {
      window.localStorage.setItem(storage, JSON.stringify(next));
    } catch {
      // Keep the in-memory state when storage is unavailable.
    }
  }
  function section(key: SidebarSectionKey, defaultOpen: boolean) {
    const value = prefs[storage]?.[key];
    const open = typeof value === 'boolean' ? value : !mobile || defaultOpen;
    return {open, onToggle: () => save({[key]: !open})};
  }
  const source = section('source', imagesFirst);
  const instructions = section('instructions', true);
  const references = section('references', false);
  const anyOpen = source.open || instructions.open || references.open;
  return {
    source,
    references,
    instructions,
    anyOpen,
    toggleAll: () => save({source: !anyOpen, instructions: !anyOpen, references: !anyOpen}),
  };
}

export function SidebarSection({
  open,
  onToggle,
  title,
  aside,
  triggerRef,
  collapsedAction,
  collapsedSummary,
  children,
  className,
  contentId,
}: {
  open: boolean;
  onToggle: () => void;
  title: ReactNode;
  aside?: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  collapsedAction?: ReactNode;
  collapsedSummary?: ReactNode;
  children: ReactNode;
  className?: string;
  contentId: string;
}) {
  return (
    <div className={className ? `sidebar-section ${className}` : 'sidebar-section'}>
      <div className="sidebar-section-header">
        <button
          ref={triggerRef}
          type="button"
          className="side-head sidebar-section-trigger"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={onToggle}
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
