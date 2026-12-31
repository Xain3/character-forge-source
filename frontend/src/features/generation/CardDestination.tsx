import {useContext} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import {ModelContext} from '../../shared/modelChoices';
import type {Card} from '../../workspace/workspaceTypes';
import {cardTarget} from './cardTarget';

export function useCardTarget(card?: Card) {
  const {settings, providers, referencesForCard} = useContext(ModelContext);
  return card
    ? cardTarget(card, settings, providers, referencesForCard?.(card.id) || [])
    : undefined;
}

export function CardDestination({card, change}: {card: Card; change?: () => void}) {
  const {t} = useTranslation(undefined, {i18n});
  const {developerMode, providers} = useContext(ModelContext);
  const target = useCardTarget(card);
  if (!target || !providers.length) return null;
  return (
    <div className="card-destination">
      <strong>{target.name}</strong> ·{' '}
      {t(target.override ? 'workspace.override' : 'workspace.modelSelection.inherited')}
      {target.hidden && <p>{t('workspace.modelSelection.hidden')}</p>}
      {target.retiring && <p>{t('workspace.modelSelection.retiring')}</p>}
      {developerMode && target.id && (
        <p>
          <code>
            {card.provider} / {target.id}
          </code>
        </p>
      )}
      {target.conflict && <p className="card-availability-warning">{t(target.conflict)}</p>}
      {target.conflict && change && (
        <button type="button" onClick={change}>
          {t('workspace.modelSelection.change')}
        </button>
      )}
    </div>
  );
}
