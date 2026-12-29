import type {ReactNode} from 'react';
import {useTranslation} from 'react-i18next';

export type ItemViewMode = 'cards' | 'list';

export function ItemViewToggle({
  view,
  onChange,
}: {
  view: ItemViewMode;
  onChange: (view: ItemViewMode) => void;
}) {
  const {t} = useTranslation();
  return (
    <div className="actions item-view-toggle" role="group" aria-label={t('itemView.label')}>
      <button type="button" aria-pressed={view === 'cards'} onClick={() => onChange('cards')}>
        {t('itemView.cards')}
      </button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => onChange('list')}>
        {t('itemView.list')}
      </button>
    </div>
  );
}

export function ItemViewDetails({
  view,
  name,
  compact = false,
  children,
}: {
  view: ItemViewMode;
  name: string;
  compact?: boolean;
  children: ReactNode;
}) {
  const {t} = useTranslation();
  // Keep the children mounted so switching views preserves unfinished input.
  const cards = view === 'cards';
  return (
    <details className="item-view-details" open={cards}>
      <summary hidden={cards} aria-label={compact ? t('itemView.details', {name}) : undefined}>
        {compact ? t('itemView.shortDetails') : t('itemView.details', {name})}
      </summary>
      {children}
    </details>
  );
}
