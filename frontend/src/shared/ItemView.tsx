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
  children,
}: {
  view: ItemViewMode;
  name: string;
  children: ReactNode;
}) {
  const {t} = useTranslation();
  if (view === 'cards') return <>{children}</>;
  return (
    <details className="item-view-details">
      <summary>{t('itemView.details', {name})}</summary>
      {children}
    </details>
  );
}
