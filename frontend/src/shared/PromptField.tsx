import {createContext, useContext, useId, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {RotateCcw, RotateCw} from 'lucide-react';
import i18n from '../i18n/i18n';
import '../styles/prompt-field.css';

export type PromptActionProps = {
  kind: 'image' | 'edit' | 'shared';
  value: string;
  apply: (next: string) => void;
};

export const PromptAction = createContext<React.ComponentType<PromptActionProps> | null>(null);

type Props = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  label: string;
  value: string;
  kind?: PromptActionProps['kind'];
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
  const Action = useContext(PromptAction);
  const [past, setPast] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const [typing, setTyping] = useState(false);

  function commit(next: string, before: string[], after: string[]) {
    setPast(before.slice(-20));
    setFuture(after);
    setTyping(false);
    onChange(next);
    onCommit?.(next);
  }

  const generatedId = useId();
  const fieldId = props.id ?? generatedId;
  const editable = !props.disabled && !props.readOnly;
  return (
    <div className="prompt-field">
      <div className="prompt-heading">
        <label htmlFor={fieldId}>{label}</label>
        {editable && (
          <div
            className="prompt-history"
            role="group"
            aria-label={t('components.prompt.actions', {field: label})}
          >
            <button
              type="button"
              disabled={!past.length}
              onClick={() => commit(past[past.length - 1], past.slice(0, -1), [...future, value])}
              aria-label={t('components.prompt.undo')}
              title={t('components.prompt.undo')}
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!future.length}
              onClick={() =>
                commit(future[future.length - 1], [...past, value], future.slice(0, -1))
              }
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
      {editable && Action && (
        <div className="prompt-actions">
          <Action
            kind={kind}
            value={value}
            apply={(next) => {
              if (next !== value) commit(next, [...past, value], []);
            }}
          />
        </div>
      )}
    </div>
  );
}
