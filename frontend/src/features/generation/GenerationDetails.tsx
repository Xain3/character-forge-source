import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {FileText, Image as ImageIcon, Info, MoreHorizontal, Trash2, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {referenceRoleKeys} from '../../workspace/workspaceCatalog';
import {isReferenceRole} from '../assets/referenceCapacity';
import '../../styles/generation-details.css';

type Run = {id: string; snapshot?: unknown; selected?: string | null};
type Asset = {id: string; run_id?: string; source_id?: string};

export function assetGenerationRun<T extends Run>(
  asset: Asset,
  assets: Asset[],
  runs: T[],
): T | undefined {
  const visited = new Set<string>();
  let current: Asset | undefined = asset;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const run = runs.find((run) => run.id === current?.run_id);
    if (run) return run;
    const sourceId: string | undefined = current.source_id;
    current = sourceId ? assets.find((asset) => asset.id === sourceId) : undefined;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function GenerationDetails({
  title,
  run,
  asset,
  onDelete,
  onUseAsReference,
}: {
  title: string;
  run?: Run;
  asset?: Asset;
  onDelete?: () => void;
  onUseAsReference?: () => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const [menu, setMenu] = useState(false),
    [dialog, setDialog] = useState<'prompt' | 'metadata' | null>(null);
  const [position, setPosition] = useState({left: 0, top: 0});
  const trigger = useRef<HTMLButtonElement>(null),
    menuRef = useRef<HTMLDivElement>(null),
    dialogRef = useRef<HTMLElement>(null);
  const heading = useId();
  const snapshot = isRecord(run?.snapshot) ? run.snapshot : {},
    card = isRecord(snapshot.card) ? snapshot.card : {};
  const references = Array.isArray(snapshot.references)
    ? snapshot.references.flatMap((item: unknown) => {
        if (!isRecord(item) || typeof item.role !== 'string') return [];
        const role = /^character[1-3]$/.test(item.role) ? 'character' : item.role;
        if (!isReferenceRole(role)) return [];
        return [
          {label: t(referenceRoleKeys[role]), id: typeof item.id === 'string' ? item.id : null},
        ];
      })
    : [];
  const prompts = [
    [t('generationDetails.requestPrompt'), snapshot.prompt],
    [t('generationDetails.cardPrompt'), card.prompt],
    [t('generationDetails.editInstructions'), snapshot.feedback],
  ].filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0,
  );
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    function dismiss(event: MouseEvent) {
      if (
        !menuRef.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setMenu(false);
    }
    function reposition() {
      setMenu(false);
    }
    document.addEventListener('mousedown', dismiss);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [menu]);
  useEffect(() => {
    if (!dialog) return;
    dialogRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [dialog]);
  function close() {
    setDialog(null);
    trigger.current?.focus();
  }
  function show(next: 'prompt' | 'metadata') {
    setMenu(false);
    setDialog(next);
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="icon generation-details-trigger"
        aria-label={t('generationDetails.label', {title})}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => {
          const bounds = trigger.current?.getBoundingClientRect();
          if (bounds)
            setPosition({
              left: Math.max(8, Math.min(bounds.right - 180, window.innerWidth - 188)),
              top: Math.max(
                8,
                Math.min(
                  bounds.bottom + 4,
                  window.innerHeight - (onDelete ? 180 : onUseAsReference ? 140 : 100),
                ),
              ),
            });
          setMenu(!menu);
        }}
      >
        <MoreHorizontal size={18} />
      </button>
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="generation-details-menu"
            role="menu"
            aria-label={t('generationDetails.label', {title})}
            style={position}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setMenu(false);
                trigger.current?.focus();
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const buttons = Array.from(menuRef.current?.querySelectorAll('button') || []);
                const index = buttons.findIndex((button) => button === document.activeElement);
                buttons[
                  (index + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length
                ]?.focus();
              }
            }}
          >
            <button type="button" role="menuitem" onClick={() => show('prompt')}>
              <FileText size={15} />
              {t('generationDetails.viewPrompt')}
            </button>
            <button type="button" role="menuitem" onClick={() => show('metadata')}>
              <Info size={15} />
              {t('generationDetails.viewMetadata')}
            </button>
            {onUseAsReference && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  trigger.current?.focus();
                  onUseAsReference();
                }}
              >
                <ImageIcon size={15} />
                {t('generationDetails.useAsReference')}
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => {
                  setMenu(false);
                  trigger.current?.focus();
                  onDelete();
                }}
              >
                <Trash2 size={15} />
                {t('imageViewer.deleteImage')}
              </button>
            )}
          </div>,
          document.body,
        )}
      {dialog &&
        createPortal(
          <div className="overlay generation-details-overlay">
            <section
              ref={dialogRef}
              className="modal wide generation-details"
              role="dialog"
              aria-modal="true"
              aria-labelledby={heading}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  close();
                }
                if (e.key === 'Tab') {
                  const targets = Array.from(
                    dialogRef.current?.querySelectorAll<HTMLElement>('button, [tabindex="0"]') ||
                      [],
                  );
                  if (e.shiftKey && document.activeElement === targets[0]) {
                    e.preventDefault();
                    targets[targets.length - 1]?.focus();
                  } else if (
                    !e.shiftKey &&
                    document.activeElement === targets[targets.length - 1]
                  ) {
                    e.preventDefault();
                    targets[0]?.focus();
                  }
                }
              }}
            >
              <div className="modal-heading">
                <h2 id={heading}>
                  {t(
                    dialog === 'prompt'
                      ? 'generationDetails.promptTitle'
                      : 'generationDetails.metadataTitle',
                    {title},
                  )}
                </h2>
                <button
                  type="button"
                  className="icon"
                  aria-label={t('generationDetails.close')}
                  onClick={close}
                >
                  <X />
                </button>
              </div>
              <div className="generation-details-content" tabIndex={0}>
                {dialog === 'prompt' ? (
                  prompts.length ? (
                    <>
                      <p className="muted">{t('generationDetails.promptExplanation')}</p>
                      {prompts.map(([label, text]) => (
                        <section key={label}>
                          <h3>{label}</h3>
                          <pre>{text}</pre>
                        </section>
                      ))}
                    </>
                  ) : (
                    <p className="muted">
                      {t(run ? 'generationDetails.noRunPrompt' : 'generationDetails.noAssetPrompt')}
                    </p>
                  )
                ) : (
                  <>
                    <p className="muted">{t('generationDetails.metadataExplanation')}</p>
                    {asset && run?.selected === asset.id && (
                      <p>{t('generationDetails.chosenOutput')}</p>
                    )}
                    {!run && <p className="muted">{t('generationDetails.noRun')}</p>}
                    {references.length > 0 && (
                      <section>
                        <h3>{t('generationDetails.savedReferences')}</h3>
                        <ul>
                          {references.map(({label, id}, index) => (
                            <li key={index}>
                              <strong>{label}</strong> {id}
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <pre>
                      {JSON.stringify({...(asset ? {asset} : {}), ...(run ? {run} : {})}, null, 2)}
                    </pre>
                  </>
                )}
              </div>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
