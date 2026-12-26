import {createContext, useContext, useId, useImperativeHandle, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {RotateCcw, RotateCw} from './icons';
import i18n from '../i18n/i18n';
import '../styles/prompt-field.css';

export type PromptActionProps = {
  kind: 'image' | 'edit' | 'shared' | 'description' | 'personality';
  label: string;
  sourceId?: string;
  value: string;
  apply: (next: string) => void;
};

export const PromptAction = createContext<React.ComponentType<PromptActionProps> | null>(null);

type Props = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  label: string;
  value: string;
  kind?: PromptActionProps['kind'];
  sourceId?: string;
  draftRef?: React.Ref<{replace: (next: string) => void}>;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
};

export function PromptField({
  label,
  value = '',
  kind = 'image',
  sourceId,
  draftRef,
  onChange,
  onCommit,
  ...props
}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const Action = useContext(PromptAction);
  const [past, setPast] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const [typing, setTyping] = useState(false);

  function undo() {
    if (past.length) commit(past[past.length - 1], past.slice(0, -1), [...future, value]);
  }

  function redo() {
    if (future.length) commit(future[future.length - 1], [...past, value], future.slice(0, -1));
  }

  function commit(next: string, before: string[], after: string[]) {
    setPast(before.slice(-20));
    setFuture(after);
    setTyping(false);
    onChange(next);
    onCommit?.(next);
  }

  function replace(next: string) {
    if (next !== value) commit(next, [...past, value], []);
  }
  useImperativeHandle(draftRef, () => ({replace}));

  const generatedId = useId();
  const fieldId = props.id ?? generatedId;
  const editable = !props.disabled && !props.readOnly;
  return (
    <div
      className="prompt-field"
      role={editable ? 'group' : undefined}
      aria-label={editable ? t('components.prompt.actions', {field: label}) : undefined}
    >
      <div className="prompt-heading">
        <label htmlFor={fieldId}>{label}</label>
        {editable && (
          <div className="prompt-tools">
            {Action && (
              <>
                <Action
                  kind={kind}
                  value={value}
                  label={label}
                  sourceId={sourceId}
                  apply={replace}
                />
                <span className="prompt-divider" aria-hidden="true" />
              </>
            )}
            <button
              type="button"
              disabled={!past.length}
              onClick={undo}
              aria-label={t('components.prompt.undo')}
              title={t('components.prompt.undo')}
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!future.length}
              onClick={redo}
              aria-label={t('components.prompt.redo')}
              title={t('components.prompt.redo')}
            >
              <RotateCw size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <textarea
        {...props}
        id={fieldId}
        onKeyDown={(event) => {
          props.onKeyDown?.(event);
          if (
            event.defaultPrevented ||
            !editable ||
            event.altKey ||
            !(event.ctrlKey || event.metaKey)
          )
            return;
          const key = event.key.toLowerCase();
          if (key === 'z' || (key === 'y' && event.ctrlKey && !event.metaKey)) {
            event.preventDefault();
            if (key === 'y' || event.shiftKey) redo();
            else undo();
          }
        }}
        onBlur={(event) => {
          setTyping(false);
          props.onBlur?.(event);
        }}
        value={value}
        onChange={(event) => {
          if (!typing) {
            setPast([...past.slice(-19), value]);
            setFuture([]);
            setTyping(true);
          }
          onChange(event.target.value);
        }}
      />
    </div>
  );
}
