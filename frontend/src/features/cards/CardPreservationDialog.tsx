import {useState} from 'react';
import {trapDialogTab, useDialogFocus} from '../../shared/dialogFocus';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {formatList, interfaceError} from '../../i18n/i18n';
import type {CardPreservationPreview, CardRemovalChoice} from './sourceCardRemoval';
import {CharacterMarker, useMarkedCharacterName} from '../projects/CharacterMarker';

export function CardPreservationDialog({
  name,
  preview,
  onConfirm,
  onClose,
}: {
  name: string;
  preview: CardPreservationPreview;
  onConfirm: (choices: Record<string, CardRemovalChoice>) => Promise<void>;
  onClose: () => void;
}) {
  const {t} = useTranslation();
  const markedName = useMarkedCharacterName();
  const markers = new Map(preview.dependents.map(({id, marker}) => [id, marker]));
  const [choices, setChoices] = useState<Record<string, CardRemovalChoice>>(
    Object.fromEntries(
      preview.branches.map((branch) => [
        branch.id,
        (branch.blockers.length ? 'remove_preserving' : 'preserve') as CardRemovalChoice,
      ]),
    ),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dialog = useDialogFocus('input[type="radio"]:checked:not(:disabled),button:not(:disabled)');
  return createPortal(
    <div className="overlay">
      <section
        ref={dialog}
        className="modal reference-preservation"
        role="dialog"
        aria-modal="true"
        aria-labelledby="card-preservation-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) {
            event.stopPropagation();
            onClose();
          }
          if (event.key === 'Tab') trapDialogTab(event, dialog.current);
        }}
      >
        <h2 id="card-preservation-title">{t('workspace.variant.cardChoiceTitle')}</h2>
        <p>{t('workspace.variant.cardChoiceHelp', {name})}</p>
        {preview.dependents.length > 0 && (
          <p>
            {t('workspace.variant.cardAffected', {
              names: formatList(preview.dependents.map(markedName)),
            })}
          </p>
        )}
        <p>{t('workspace.variant.cardHiddenPreservation')}</p>
        {error ? <p role="alert">{interfaceError(error)}</p> : null}
        {preview.branches.map((branch) => (
          <fieldset
            key={branch.id}
            aria-label={markedName({...branch, marker: markers.get(branch.id)})}
          >
            <legend>
              <CharacterMarker marker={markers.get(branch.id)} /> {branch.name}
            </legend>
            {!branch.visible && <p>{t('workspace.variant.cardAlreadyHidden')}</p>}
            <label className="inline">
              <input
                type="radio"
                name={'card-' + branch.id}
                disabled={pending}
                checked={choices[branch.id] === 'preserve'}
                onChange={() => setChoices({...choices, [branch.id]: 'preserve'})}
              />
              {t('workspace.variant.preserveCardBranch')}
            </label>
            <label className="inline">
              <input
                type="radio"
                name={'card-' + branch.id}
                disabled={pending || !!branch.blockers.length}
                checked={choices[branch.id] === 'remove'}
                onChange={() => setChoices({...choices, [branch.id]: 'remove'})}
              />
              {t('workspace.variant.removeCardBranch')}
            </label>
            {branch.blockers.length > 0 && (
              <label className="inline">
                <input
                  type="radio"
                  name={'card-' + branch.id}
                  disabled={pending}
                  checked={choices[branch.id] === 'remove_preserving'}
                  onChange={() => setChoices({...choices, [branch.id]: 'remove_preserving'})}
                />
                {t('workspace.variant.removeCardPreservingDescendants')}
              </label>
            )}
            {branch.blockers.length > 0 && (
              <div>
                <p>
                  {t('workspace.variant.cardRemovalBlocked', {
                    name: markedName({...branch, marker: markers.get(branch.id)}),
                  })}
                </p>
                <p>{t('workspace.variant.preserveDescendantsHelp')}</p>
                <ul>
                  {branch.blockers.map((blocker) => (
                    <li key={blocker.id}>
                      {t('workspace.variant.cardBlockerDescription', {
                        name: markedName({...blocker, marker: markers.get(blocker.id)}),
                        reasons: formatList(
                          blocker.reasons.map((reason) =>
                            t('workspace.variant.cardBlocker.' + reason),
                          ),
                        ),
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </fieldset>
        ))}
        <div className="form-actions">
          <button type="button" disabled={pending} onClick={onClose}>
            {t('workspace.cancel')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={pending}
            onClick={() => {
              setPending(true);
              setError(null);
              void onConfirm(choices)
                .catch(setError)
                .finally(() => setPending(false));
            }}
          >
            {t('workspace.variant.confirmCardRemoval')}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
