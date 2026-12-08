import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {formatList, interfaceError} from '../../i18n/i18n';

export type ReferencePreview = {
  branches: {
    id: string;
    name: string;
    visible: boolean;
    replacement_blockers?: {id: string; name: string}[];
  }[];
  dependents: {id: string; name: string}[];
  versions: Record<string, string>;
};

export function ReferencePreservationDialog({
  name,
  preview,
  onConfirm,
  onClose,
  replacementName,
}: {
  name: string;
  preview: ReferencePreview;
  onConfirm: (choices: Record<string, 'preserve' | 'remove'>) => Promise<void>;
  onClose: () => void;
  replacementName?: string;
}) {
  const {t} = useTranslation();
  const [choices, setChoices] = useState<Record<string, 'preserve' | 'remove'>>(
    Object.fromEntries(preview.branches.map((branch) => [branch.id, 'preserve'])),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current
      ?.querySelector<HTMLElement>('input:not(:disabled),button:not(:disabled)')
      ?.focus();
    return () => previous?.focus();
  }, []);
  return createPortal(
    <div className="overlay">
      <section
        ref={dialog}
        className="modal reference-preservation"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reference-preservation-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) onClose();
          if (event.key === 'Tab') {
            const controls = Array.from(
              dialog.current?.querySelectorAll<HTMLElement>(
                'input:not(:disabled),button:not(:disabled)',
              ) || [],
            );
            const first = controls[0],
              last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <h2 id="reference-preservation-title">
          {t(
            replacementName
              ? 'workspace.variant.referenceReplaceTitle'
              : 'workspace.variant.referenceChoiceTitle',
          )}
        </h2>
        <p>
          {t(
            replacementName
              ? 'workspace.variant.referenceReplaceHelp'
              : 'workspace.variant.referenceChoiceHelp',
            {name, replacement: replacementName},
          )}
        </p>
        {preview.dependents.length > 0 && (
          <p>
            {t('workspace.variant.referenceAffected', {
              names: formatList(preview.dependents.map((item) => item.name)),
            })}
          </p>
        )}
        {error ? <p role="alert">{interfaceError(error)}</p> : null}
        {preview.branches.map((branch) => (
          <fieldset key={branch.id}>
            <legend>{branch.name}</legend>
            {!branch.visible && <p>{t('workspace.variant.referenceAlreadyHidden')}</p>}
            <label className="inline">
              <input
                type="radio"
                name={'reference-' + branch.id}
                disabled={pending}
                checked={choices[branch.id] === 'preserve'}
                onChange={() => setChoices({...choices, [branch.id]: 'preserve'})}
              />
              {t(
                replacementName
                  ? 'workspace.variant.keepOldReference'
                  : 'workspace.variant.preserveBranch',
              )}
            </label>
            <label className="inline">
              <input
                type="radio"
                name={'reference-' + branch.id}
                disabled={
                  pending ||
                  (replacementName !== undefined && !!branch.replacement_blockers?.length)
                }
                checked={choices[branch.id] === 'remove'}
                onChange={() => setChoices({...choices, [branch.id]: 'remove'})}
              />
              {t(
                replacementName
                  ? 'workspace.variant.useReplacement'
                  : 'workspace.variant.removeBranch',
              )}
            </label>
            {replacementName !== undefined && !!branch.replacement_blockers?.length && (
              <p>
                {t('workspace.variant.replacementBlocked', {
                  names: formatList(branch.replacement_blockers.map((item) => item.name)),
                })}
              </p>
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
            {t(
              replacementName
                ? 'workspace.variant.confirmReferenceReplacement'
                : 'workspace.variant.confirmReferenceRemoval',
            )}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
