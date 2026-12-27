import {useState} from 'react';
import {trapDialogTab, useDialogFocus} from '../../shared/dialogFocus';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {formatList, interfaceError} from '../../i18n/i18n';
import {
  CharacterMarker,
  useMarkedCharacterName,
  type MarkedCharacter,
} from '../projects/CharacterMarker';

export type BulkReferenceReview = {
  id: string;
  name: string;
  role: string;
  branches: (MarkedCharacter & {visible: boolean; descendants: MarkedCharacter[]})[];
}[];
export type ReferenceChoices = Record<string, Record<string, 'preserve' | 'remove'>>;

export function BulkReferencePreservationDialog({
  references,
  onConfirm,
  onClose,
}: {
  references: BulkReferenceReview;
  onConfirm: (choices: ReferenceChoices) => Promise<void>;
  onClose: () => void;
}) {
  const {t} = useTranslation();
  const markedName = useMarkedCharacterName();
  const [choices, setChoices] = useState<ReferenceChoices>(() =>
    Object.fromEntries(
      references.map((reference) => [
        reference.id,
        Object.fromEntries(reference.branches.map((branch) => [branch.id, 'preserve' as const])),
      ]),
    ),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dialog = useDialogFocus();
  return createPortal(
    <div className="overlay">
      <section
        ref={dialog}
        className="modal reference-preservation"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-reference-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            event.preventDefault();
            if (!pending) onClose();
          }
          if (event.key === 'Tab') {
            event.stopPropagation();
            trapDialogTab(event, dialog.current);
          }
        }}
      >
        <h2 id="bulk-reference-title">{t('workspace.variant.bulkReferenceTitle')}</h2>
        <p>{t('workspace.variant.bulkReferenceHelp')}</p>
        {error != null && <p role="alert">{interfaceError(error)}</p>}
        {references.map((reference) => (
          <fieldset key={reference.id}>
            <legend>{reference.name}</legend>
            {reference.branches.map((branch) => (
              <fieldset key={branch.id} aria-label={markedName(branch)}>
                <legend>
                  <CharacterMarker marker={branch.marker} /> {branch.name}
                </legend>
                {!branch.visible && <p>{t('workspace.variant.referenceAlreadyHidden')}</p>}
                {branch.descendants.length > 1 && (
                  <p>
                    {t('workspace.variant.bulkReferenceAffected', {
                      names: formatList(branch.descendants.map(markedName)),
                    })}
                  </p>
                )}
                <label className="inline">
                  <input
                    type="radio"
                    name={'bulk-reference-' + reference.id + '-' + branch.id}
                    disabled={pending}
                    checked={choices[reference.id]?.[branch.id] === 'preserve'}
                    onChange={() =>
                      setChoices((current) => ({
                        ...current,
                        [reference.id]: {...current[reference.id], [branch.id]: 'preserve'},
                      }))
                    }
                  />
                  {t('workspace.variant.preserveBranch')}
                </label>
                <label className="inline">
                  <input
                    type="radio"
                    name={'bulk-reference-' + reference.id + '-' + branch.id}
                    disabled={pending}
                    checked={choices[reference.id]?.[branch.id] === 'remove'}
                    onChange={() =>
                      setChoices((current) => ({
                        ...current,
                        [reference.id]: {...current[reference.id], [branch.id]: 'remove'},
                      }))
                    }
                  />
                  {t('workspace.variant.removeBranch')}
                </label>
              </fieldset>
            ))}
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
            {t('workspace.variant.bulkReferenceConfirm')}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
