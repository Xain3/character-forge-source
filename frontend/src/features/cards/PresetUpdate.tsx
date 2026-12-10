import {CloseGlyph} from '../../shared/icons';
import React, {useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError} from '../../i18n/i18n';
import type {PrimitivePreset} from './PrimitivePresets';
import type {LibraryApi, SavedCopy} from './savedCards';
import '../../styles/preset-update.css';

type Change = {
  key: string;
  setting?: string;
  previous_specified: boolean;
  previous: unknown;
  current_specified: boolean;
  current: unknown;
  proposed_specified: boolean;
  proposed: unknown;
  removed: boolean;
  conflict: boolean;
  default_apply: boolean;
  reset?: boolean;
  inherit?: boolean;
  reason?: string;
  reset_revision?: number;
};
type Review = {
  title: string;
  source_revision: number;
  target_revision: number;
  base_version: string;
  preset_version: string;
  changes: Change[];
};

export function PresetUpdate({
  card,
  kind,
  targetId,
  cardId,
  presets,
  api,
  onApplied,
  disabled = false,
  linkedProjectId,
}: {
  card: Pick<SavedCopy, 'title' | 'preset_source'>;
  kind: 'card' | 'saved' | 'template';
  targetId: string;
  cardId?: string;
  presets: PrimitivePreset[];
  api: LibraryApi;
  onApplied: () => Promise<void>;
  disabled?: boolean;
  linkedProjectId?: string;
}) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false),
    [review, setReview] = useState<Review | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [error, setError] = useState<unknown>(null),
    [pending, setPending] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => {
      previous?.focus();
    };
  }, [open]);
  useEffect(() => {
    if (open && !pending && document.activeElement === dialog.current)
      dialog.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }, [open, pending]);
  const source = card.preset_source,
    preset = presets.find((item) => item.id === source?.preset_id);
  if (!source || !preset || preset.revision <= source.revision) return null;
  const path = linkedProjectId
    ? '/projects/' +
      encodeURIComponent(linkedProjectId) +
      '/linked-cards/' +
      encodeURIComponent(targetId) +
      '/preset-update'
    : '/preset-updates/' +
      kind +
      '/' +
      encodeURIComponent(targetId) +
      (cardId ? '?card_id=' + encodeURIComponent(cardId) : '');
  async function inspect() {
    setOpen(true);
    setReview(null);
    setError(null);
    setPending(true);
    try {
      const result = (await api(path)) as Review;
      setReview(result);
      setSelected(
        result.changes.filter((change) => change.default_apply).map((change) => change.key),
      );
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  async function apply() {
    if (!review) return;
    const resets = review.changes.filter((change) => change.reset && selected.includes(change.key));
    if (
      resets.length &&
      !window.confirm(
        t('components.presetUpdate.confirmResets', {
          count: resets.length,
          number: formatNumber(resets.length),
        }),
      )
    )
      return;
    setPending(true);
    setError(null);
    try {
      await api(path, 'POST', {
        base_version: review.base_version,
        preset_version: review.preset_version,
        target_revision: review.target_revision,
        selected,
        ...(resets.length ? {confirm_resets: true} : {}),
      });
      setOpen(false);
      await onApplied();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  function display(specified: boolean, value: unknown) {
    if (!specified) return t('components.presetUpdate.unspecified');
    if (value === null) return t('components.presetUpdate.empty');
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  function label(key: string) {
    if (key.startsWith('parameter:'))
      return t('components.presetUpdate.parameter', {name: key.slice(10)});
    const name = key.slice(6);
    return t('components.presetUpdate.fields.' + name, {defaultValue: name});
  }
  return (
    <>
      <button
        type="button"
        className="preset-update-indicator"
        disabled={disabled}
        onClick={() => void inspect()}
        aria-label={t('components.presetUpdate.reviewFor', {title: card.title})}
      >
        {t('components.presetUpdate.available')}
      </button>
      {open && (
        <div className="overlay preset-update-overlay">
          <section
            ref={dialog}
            tabIndex={-1}
            className="modal wide preset-update-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('components.presetUpdate.heading', {title: card.title})}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !pending) {
                e.stopPropagation();
                setOpen(false);
              }
              if (e.key === 'Tab') {
                const items = Array.from(
                  e.currentTarget.querySelectorAll<HTMLElement>(
                    'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[href],[tabindex]:not([tabindex="-1"])',
                  ),
                );
                const first = items[0],
                  last = items.at(-1),
                  active = document.activeElement;
                if (!first) {
                  e.preventDefault();
                  e.currentTarget.focus();
                } else if (e.shiftKey && (active === first || active === e.currentTarget)) {
                  e.preventDefault();
                  last?.focus();
                } else if (!e.shiftKey && (active === last || active === e.currentTarget)) {
                  e.preventDefault();
                  first.focus();
                }
              }
            }}
          >
            <div className="modal-heading">
              <h2>{t('components.presetUpdate.heading', {title: card.title})}</h2>
              <button
                className="icon"
                type="button"
                disabled={pending}
                aria-label={t('workspace.closeDialog')}
                onClick={() => setOpen(false)}
              >
                <CloseGlyph />
              </button>
            </div>
            {review && (
              <>
                <p>
                  {t('components.presetUpdate.versions', {
                    from: formatNumber(review.source_revision),
                    to: formatNumber(review.target_revision),
                  })}
                </p>
                <p className="muted">{t('components.presetUpdate.explanation')}</p>
                <div className="preset-update-list">
                  {review.changes.map((change) => (
                    <section className="preset-update-row" key={change.key}>
                      <h3>{label(change.setting || change.key)}</h3>
                      {change.reset ? (
                        <p>
                          {t('components.presetUpdate.resetReason', {
                            number: formatNumber(change.reset_revision || 0),
                            reason: change.reason,
                          })}
                        </p>
                      ) : change.removed ? (
                        <p>{t('components.presetUpdate.removed')}</p>
                      ) : change.conflict ? (
                        <p>{t('components.presetUpdate.conflict')}</p>
                      ) : null}
                      <dl>
                        <div>
                          <dt>{t('components.presetUpdate.previous')}</dt>
                          <dd>{display(change.previous_specified, change.previous)}</dd>
                        </div>
                        <div>
                          <dt>{t('components.presetUpdate.current')}</dt>
                          <dd>{display(change.current_specified, change.current)}</dd>
                        </div>
                        <div>
                          <dt>{t('components.presetUpdate.proposed')}</dt>
                          <dd>
                            {change.reset && change.inherit
                              ? t('components.presetUpdate.inheritedDefault')
                              : display(change.proposed_specified, change.proposed)}
                          </dd>
                        </div>
                      </dl>
                      {change.proposed_specified && (
                        <label className="preset-update-choice">
                          <input
                            type="checkbox"
                            checked={selected.includes(change.key)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelected((current) =>
                                checked
                                  ? [
                                      ...current.filter((item) => {
                                        const other = review.changes.find(
                                          (option) => option.key === item,
                                        );
                                        return (
                                          (other?.setting || other?.key) !==
                                          (change.setting || change.key)
                                        );
                                      }),
                                      change.key,
                                    ]
                                  : current.filter((item) => item !== change.key),
                              );
                            }}
                          />
                          {t(
                            change.reset
                              ? 'components.presetUpdate.useReset'
                              : 'components.presetUpdate.useProposed',
                            {
                              field: label(change.setting || change.key),
                              number: formatNumber(change.reset_revision || 0),
                            },
                          )}
                        </label>
                      )}
                    </section>
                  ))}
                </div>
                {!review.changes.length && <p>{t('components.presetUpdate.noChanges')}</p>}
              </>
            )}
            {!!error && (
              <div role="alert" className="alert">
                {interfaceError(error)}
              </div>
            )}
            <div className="actions">
              <button type="button" disabled={pending} onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              {!!error && (
                <button type="button" disabled={pending} onClick={() => void inspect()}>
                  {t('components.presetUpdate.reload')}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={pending || !review || !!error}
                onClick={() => void apply()}
              >
                {t('components.presetUpdate.apply')}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
