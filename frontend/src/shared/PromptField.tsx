import {createContext, useContext, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, interfaceError, InterfaceError} from '../i18n/i18n';
import {api} from './api';
import '../styles/prompt-field.css';

export const PromptAssistance = createContext(false);
const promptLimit = 20000;

type Props = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  label: string;
  value: string;
  kind?: 'image' | 'edit' | 'shared';
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
};

export function PromptField({
  label,
  value = '',
  kind = 'image',
  onChange,
  onCommit,
  ...props
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const enabled = useContext(PromptAssistance) && !props.disabled && !props.readOnly;
  const [open, setOpen] = useState(false);
  const [past, setPast] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const [typing, setTyping] = useState(false);
  const action = value.trim() ? t('components.prompt.improve') : t('components.prompt.generate');

  function commit(next: string, before: string[], after: string[]) {
    setPast(before.slice(-20));
    setFuture(after);
    setTyping(false);
    onChange(next);
    onCommit?.(next);
  }

  const field = (
    <label>
      {label}
      <textarea
        {...props}
        value={value}
        onChange={(event) => {
          if (!typing && (past.length || future.length)) {
            setPast([...past.slice(-19), value]);
            setFuture([]);
            setTyping(true);
          }
          onChange(event.target.value);
        }}
      />
    </label>
  );
  if (!enabled) return field;
  return (
    <div className="prompt-field">
      {field}
      <div
        className="prompt-actions"
        role="group"
        aria-label={t('components.prompt.actions', {field: label})}
      >
        <button type="button" onClick={() => setOpen(true)}>
          {action}
        </button>
        {(past.length > 0 || future.length > 0) && (
          <>
            <button
              type="button"
              disabled={!past.length}
              onClick={() => commit(past[past.length - 1], past.slice(0, -1), [...future, value])}
            >
              {t('components.prompt.undo')}
            </button>
            <button
              type="button"
              disabled={!future.length}
              onClick={() =>
                commit(future[future.length - 1], [...past, value], future.slice(0, -1))
              }
            >
              {t('components.prompt.redo')}
            </button>
          </>
        )}
      </div>
      {open && (
        <PromptDialog
          key={value}
          action={action}
          prompt={value}
          kind={kind}
          cancel={() => setOpen(false)}
          accept={(next) => {
            setOpen(false);
            if (next !== value) commit(next, [...past, value], []);
          }}
        />
      )}
    </div>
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
  kind: Props['kind'];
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
        throw new InterfaceError('components.prompt.tooLong', {limit: formatNumber(promptLimit)});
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
      <p>{t('components.prompt.notice')}</p>
      <label>
        {t('components.prompt.instructions')}
        <textarea
          rows={3}
          maxLength={2000}
          disabled={pending}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </label>
      {pending && <p role="status">{t('components.prompt.pending')}</p>}
      {error && <p role="alert">{error}</p>}
      {proposal && (
        <label>
          {t('components.prompt.proposal')}
          <textarea readOnly rows={7} value={proposal} />
        </label>
      )}
      <div className="prompt-actions">
        <button type="button" onClick={cancel}>
          {t('components.prompt.cancel')}
        </button>
        <button
          type="button"
          className={proposal ? '' : 'primary'}
          disabled={pending}
          onClick={suggest}
        >
          {proposal ? t('components.prompt.retry') : t('components.prompt.request')}
        </button>
        {proposal && (
          <button type="button" className="primary" onClick={() => accept(proposal)}>
            {t('components.prompt.accept')}
          </button>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
