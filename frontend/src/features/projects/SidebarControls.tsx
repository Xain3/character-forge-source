import {useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {LayoutTemplate, Check} from '../../shared/icons';
import type {StudioSettings} from '../../workspace/workspaceTypes';

export function SidebarControls({
  order,
  busy,
  onChange,
}: {
  order: StudioSettings['sidebar_order'];
  busy: boolean;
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
        <LayoutTemplate size={18} />
      </summary>
      {open && (
        <div className="sidebar-controls-panel">
          {(
            [
              ['hybrid', 'workspace.hybridOrder'],
              ['images_first', 'workspace.imagesFirst'],
              ['instructions_first', 'workspace.instructionsFirst'],
            ] as const
          ).map(([value, label]) => {
            const selected = (order ?? 'hybrid') === value;
            return (
              <button
                key={value}
                type="button"
                disabled={busy}
                aria-pressed={selected}
                onClick={() => {
                  setOpen(false);
                  trigger.current?.focus();
                  if (!selected) onChange(value);
                }}
              >
                {t(label)}
                {selected && <Check size={16} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </details>
  );
}
