import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {History, Layers, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import {formatDate, formatNumber} from '../../i18n/i18n';
import '../../styles/asset-usage.css';

type Card = {id: string; title: string};
type Run = {
  id: string;
  card_id: string;
  snapshot: unknown;
  selected: string | null;
  outputs: string[];
  created?: string;
};
type Usage = {card: Card; run: Run};
export type AssetUsages = Map<string, {latest: Usage[]; previous: Usage[]}>;

function referencedIds(snapshot: unknown): string[] {
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    !('references' in snapshot) ||
    !Array.isArray(snapshot.references)
  )
    return [];
  return [
    ...new Set(
      snapshot.references.flatMap((reference: unknown) => {
        if (!reference || typeof reference !== 'object') return [];
        return [
          'id' in reference && typeof reference.id === 'string' ? reference.id : null,
          'source_asset_id' in reference && typeof reference.source_asset_id === 'string'
            ? reference.source_asset_id
            : null,
        ].filter((id): id is string => !!id);
      }),
    ),
  ];
}

export function assetUsages(cards: Card[], runs: Run[], kind: 'input' | 'result'): AssetUsages {
  const byCard = new Map(cards.map((card) => [card.id, card])),
    seen = new Set<string>(),
    result: AssetUsages = new Map();
  for (const run of [...runs].reverse()) {
    const card = byCard.get(run.card_id);
    if (!card) continue;
    const latest = !seen.has(card.id);
    seen.add(card.id);
    const ids =
      kind === 'input'
        ? referencedIds(run.snapshot)
        : run.selected && run.outputs.includes(run.selected)
          ? [run.selected]
          : [];
    for (const id of ids) {
      const usage = result.get(id) || {latest: [], previous: []};
      usage[latest ? 'latest' : 'previous'].push({card, run});
      result.set(id, usage);
    }
  }
  return result;
}

export function AssetUsage({
  name,
  kind,
  usage,
  versions,
  series,
}: {
  name: string;
  kind: 'input' | 'result';
  usage?: {latest: Usage[]; previous: Usage[]};
  versions: Map<string, number>;
  series: Map<string, number>;
}) {
  const {t} = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLElement>(null),
    heading = useId();
  const latest = usage?.latest || [],
    previous = usage?.previous || [];
  const count = latest.length,
    hasUsage = count > 0 || previous.length > 0;
  const label = t(`workspace.assetUsage.${kind}.count`, {count, number: formatNumber(count)});
  useEffect(() => {
    if (open) dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  const historyLabel = t(`workspace.assetUsage.${kind}.hasHistory`);
  const content = (
    <>
      <Layers size={15} aria-hidden="true" />
      {formatNumber(count)}
      {previous.length > 0 && <History size={14} aria-hidden="true" />}
    </>
  );
  return (
    <>
      {hasUsage ? (
        <button
          ref={trigger}
          type="button"
          className="asset-usage-badge"
          aria-label={t(
            `workspace.assetUsage.${kind}.${previous.length ? 'openWithHistory' : 'open'}`,
            {name, number: formatNumber(count)},
          )}
          title={previous.length ? historyLabel : undefined}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          {content}
        </button>
      ) : (
        <span className="asset-usage-badge" role="img" aria-label={label}>
          {content}
        </span>
      )}
      {open &&
        createPortal(
          <div
            className="overlay asset-usage-overlay"
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) close();
            }}
          >
            <section
              ref={dialog}
              className="modal asset-usage-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby={heading}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  close();
                }
                if (event.key === 'Tab') {
                  const targets = Array.from(
                    dialog.current?.querySelectorAll<HTMLElement>('button, summary') || [],
                  );
                  if (event.shiftKey && document.activeElement === targets[0]) {
                    event.preventDefault();
                    targets[targets.length - 1]?.focus();
                  } else if (
                    !event.shiftKey &&
                    document.activeElement === targets[targets.length - 1]
                  ) {
                    event.preventDefault();
                    targets[0]?.focus();
                  }
                }
              }}
            >
              <div className="modal-heading">
                <h2 id={heading}>{t(`workspace.assetUsage.${kind}.title`, {name})}</h2>
                <button
                  type="button"
                  className="icon"
                  aria-label={t('workspace.assetUsage.close')}
                  onClick={close}
                >
                  <X size={18} />
                </button>
              </div>
              <h3>{t('workspace.assetUsage.latest')}</h3>
              {latest.length ? (
                <ul>
                  {latest.map(({card}) => (
                    <li key={card.id}>{card.title}</li>
                  ))}
                </ul>
              ) : (
                <p>{t(`workspace.assetUsage.${kind}.noLatest`)}</p>
              )}
              {previous.length > 0 && (
                <details>
                  <summary>
                    {t('workspace.assetUsage.previous', {
                      count: previous.length,
                      number: formatNumber(previous.length),
                    })}
                  </summary>
                  <ul>
                    {previous.map(({card, run}) => (
                      <li key={run.id}>
                        {card.title}
                        {versions.has(run.id) && (
                          <span>
                            {' '}
                            {t(
                              (series.get(run.id) || 1) > 1
                                ? 'workspace.generationSeriesVersion'
                                : 'workspace.generationVersion',
                              {
                                series: formatNumber(series.get(run.id) || 1),
                                version: formatNumber(versions.get(run.id)!),
                              },
                            )}
                          </span>
                        )}
                        {run.created && (
                          <span>
                            {' '}
                            ·{' '}
                            {formatDate(
                              /(?:Z|[+-]\d{2}:\d{2})$/i.test(run.created)
                                ? run.created
                                : run.created + 'Z',
                              {dateStyle: 'medium', timeStyle: 'short'},
                            )}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
