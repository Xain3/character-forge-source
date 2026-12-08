import React, {useEffect, useRef} from 'react';
import {ChevronDown, RefreshCw} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import '../../styles/menu.css';

type ArchivedCard = {
  id: string;
  title: string;
  prompt: string;
  parameters: Record<string, unknown>;
  edit_version?: string;
  parent_unavailable?: boolean;
};

type Props = {
  cards: ArchivedCard[];
  busy: boolean;
  formatNumber: (value: number) => string;
  onRestore: (card: ArchivedCard) => void;
  onSave: (card: ArchivedCard) => void;
  onDeletePermanently: (card: ArchivedCard) => void;
};

export function ArchivedCards({
  cards,
  busy,
  formatNumber,
  onRestore,
  onSave,
  onDeletePermanently,
}: Props) {
  const {t} = useTranslation();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function dismiss(event: MouseEvent) {
      const target = event.target as Node;
      list.current
        ?.querySelectorAll<HTMLDetailsElement>('.archived-card-menu[open]')
        .forEach((menu) => {
          if (!menu.contains(target)) menu.open = false;
        });
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      list.current
        ?.querySelectorAll<HTMLDetailsElement>('.archived-card-menu[open]')
        .forEach((menu) => {
          menu.open = false;
        });
    }
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  function closeMenu(event: React.MouseEvent<HTMLButtonElement>) {
    const menu = event.currentTarget.closest('details');
    if (menu) menu.open = false;
  }

  return (
    <details className="archived-cards">
      <summary>
        {t('workspace.archivedCardsCount', {
          count: cards.length,
          number: formatNumber(cards.length),
        })}
      </summary>
      <div className="archived-card-list" ref={list}>
        {cards.map((card) => (
          <div className="archived-card-item" key={card.id}>
            <article className="archived-card-row">
              <div className="archived-card-content">
                <div className="archived-card-heading">
                  <strong>{card.title}</strong>
                  <p>{card.prompt}</p>
                  {card.parent_unavailable && <p>{t('workspace.archivedParentUnavailable')}</p>}
                </div>
                <details className="archived-card-details">
                  <summary>{t('workspace.archivedCardDetails')}</summary>
                  <div className="archived-card-detail-content">
                    <h3>{t('workspace.archivedPrompt')}</h3>
                    <pre>{card.prompt || t('workspace.archivedPromptEmpty')}</pre>
                    <h3>{t('workspace.archivedParameters')}</h3>
                    <pre>{JSON.stringify(card.parameters, null, 2)}</pre>
                  </div>
                </details>
              </div>
              <div className="archived-card-actions">
                <div
                  className="archived-card-split"
                  role="group"
                  aria-label={t('workspace.archivedCardOptions', {title: card.title})}
                >
                  <button
                    type="button"
                    className="secondary archived-card-restore"
                    disabled={busy}
                    onClick={() => onRestore(card)}
                  >
                    <RefreshCw size={14} />
                    {t('workspace.restoreCard')}
                  </button>
                  <details className="archived-card-menu">
                    <summary
                      aria-label={t('workspace.archivedCardOptions', {title: card.title})}
                      title={t('workspace.archivedCardOptions', {title: card.title})}
                    >
                      <ChevronDown size={16} />
                    </summary>
                    <div className="archived-card-menu-items" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy}
                        onClick={(event) => {
                          closeMenu(event);
                          onSave(card);
                        }}
                      >
                        {t('workspace.saveCard')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="menu-danger"
                        disabled={busy}
                        onClick={(event) => {
                          closeMenu(event);
                          onDeletePermanently(card);
                        }}
                      >
                        {t('workspace.deletePermanently')}
                      </button>
                    </div>
                  </details>
                </div>
              </div>
            </article>
          </div>
        ))}
      </div>
    </details>
  );
}
