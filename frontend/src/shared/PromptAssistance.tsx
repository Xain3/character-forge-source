import {useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, interfaceError, InterfaceError} from '../i18n/i18n';
import {WandSparkles} from './icons';
import {api} from './api';
import type {PromptActionProps} from './PromptField';

const promptLimit = 20000;
export function PromptAssistance({value, kind, apply}: PromptActionProps) {
  const {t} = useTranslation(undefined, {i18n});
  const [open, setOpen] = useState(false);
  const action = value.trim()
    ? t('components.assistance.improve')
    : t('components.assistance.generate');
  return (
    <>
      <button type="button" aria-label={action} title={action} onClick={() => setOpen(true)}>
        <WandSparkles size={16} aria-hidden="true" />
      </button>
      {open && (
        <PromptDialog
          key={value}
          action={action}
          prompt={value}
          kind={kind}
          cancel={() => setOpen(false)}
          accept={(next) => {
            setOpen(false);
            apply(next);
          }}
        />
      )}
    </>
  );
}
function PromptDialog({
  action,
  prompt,
  kind,
  cancel,
  accept,
}: {
  action: string;
  prompt: string;
  kind: PromptActionProps['kind'];
  cancel: () => void;
  accept: (next: string) => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const dialog = useRef<HTMLDialogElement>(null);
  const [instructions, setInstructions] = useState('');
  const [proposal, setProposal] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function suggest() {
    setPending(true);
    setError('');
    setProposal('');
    try {
      if (Array.from(prompt).length > promptLimit)
        throw new InterfaceError('components.assistance.tooLong', {
          limit: formatNumber(promptLimit),
        });
      const result = await api('/prompt-suggestion', 'POST', {prompt, instructions, kind});
      if (
        typeof result?.prompt !== 'string' ||
        !result.prompt.trim() ||
        Array.from(result.prompt).length > promptLimit
      )
        throw new InterfaceError('errors.requestFailed');
      setProposal(result.prompt);
    } catch (error) {
      setError(interfaceError(error));
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="modal prompt-dialog"
      aria-label={action}
      onCancel={cancel}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <h2>{action}</h2>
      <p>{t('components.assistance.notice')}</p>
      <label>
        {t('components.assistance.instructions')}
        <textarea
          rows={3}
          maxLength={2000}
          disabled={pending}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </label>
      {pending && <p role="status">{t('components.assistance.pending')}</p>}
      {error && <p role="alert">{error}</p>}
      {proposal && (
        <label>
          {t('components.assistance.proposal')}
          <textarea readOnly rows={7} value={proposal} />
        </label>
      )}
      <div className="prompt-actions">
        <button type="button" onClick={cancel}>
          {t('components.assistance.cancel')}
        </button>
        <button
          type="button"
          className={proposal ? '' : 'primary'}
          disabled={pending}
          onClick={suggest}
        >
          {proposal ? t('components.assistance.retry') : t('components.assistance.request')}
        </button>
        {proposal && (
          <button type="button" className="primary" onClick={() => accept(proposal)}>
            {t('components.assistance.accept')}
          </button>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
