import {useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Settings} from '../../shared/icons';
import {setAllSidebarSections} from '../../workspace/SidebarSection';
import type {StudioSettings} from '../../workspace/workspaceTypes';

export function SidebarControls({
  order,
  busy,
  hasProject,
  onChange,
}: {
  order: StudioSettings['sidebar_order'];
  busy: boolean;
  hasProject: boolean;
  onChange: (order: NonNullable<StudioSettings['sidebar_order']>) => void;
}) {
  const {t} = useTranslation();
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (details.current?.open && !details.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  return (
    <details
      className="sidebar-controls"
      ref={details}
      open={open}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && details.current?.open) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <summary
        ref={trigger}
        className="icon"
        aria-label={t('workspace.sidebarCustomize')}
        title={t('workspace.sidebarCustomize')}
        onClick={(event) => {
          event.preventDefault();
          setOpen((previous) => !previous);
        }}
      >
        <Settings size={18} />
      </summary>
      {open && (
        <div className="sidebar-controls-panel">
          <label>
            {t('workspace.sidebarOrder')}
            <select
              value={order ?? 'hybrid'}
              disabled={busy}
              onChange={(event) =>
                onChange(event.target.value as NonNullable<StudioSettings['sidebar_order']>)
              }
            >
              <option value="hybrid">{t('workspace.hybridOrder')}</option>
              <option value="images_first">{t('workspace.imagesFirst')}</option>
              <option value="instructions_first">{t('workspace.instructionsFirst')}</option>
            </select>
          </label>
          <button type="button" disabled={!hasProject} onClick={() => setAllSidebarSections(true)}>
            {t('workspace.expandAllSections')}
          </button>
          <button type="button" disabled={!hasProject} onClick={() => setAllSidebarSections(false)}>
            {t('workspace.collapseAllSections')}
          </button>
        </div>
      )}
    </details>
  );
}
