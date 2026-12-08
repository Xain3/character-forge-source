import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {interfaceError} from './i18n';

export type ReferencePreview = {
  branches: {id: string; name: string; visible: boolean}[];
  dependents: {id: string; name: string}[];
  versions: Record<string, string>;
};

export function ReferencePreservationDialog({
  name,
  preview,
  onConfirm,
  onClose,
}: {
  name: string;
  preview: ReferencePreview;
  onConfirm: (choices: Record<string, 'preserve' | 'remove'>) => Promise<void>;
  onClose: () => void;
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
    dialog.current?.querySelector<HTMLInputElement>('input')?.focus();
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
              dialog.current?.querySelectorAll<HTMLElement>('input,button:not(:disabled)') || [],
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
        <h2 id="reference-preservation-title">{t('workspace.variant.referenceChoiceTitle')}</h2>
        <p>{t('workspace.variant.referenceChoiceHelp', {name})}</p>
        {preview.dependents.length > 0 && (
          <p>
            {t('workspace.variant.referenceAffected', {
              names: preview.dependents.map((item) => item.name).join(', '),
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
                checked={choices[branch.id] === 'preserve'}
                onChange={() => setChoices({...choices, [branch.id]: 'preserve'})}
              />
              {t('workspace.variant.preserveBranch')}
            </label>
            <label className="inline">
              <input
                type="radio"
                name={'reference-' + branch.id}
                checked={choices[branch.id] === 'remove'}
                onChange={() => setChoices({...choices, [branch.id]: 'remove'})}
              />
              {t('workspace.variant.removeBranch')}
            </label>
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
            {t('workspace.variant.confirmReferenceRemoval')}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
