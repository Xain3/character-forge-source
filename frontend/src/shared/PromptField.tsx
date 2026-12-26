import {createContext, useContext, useState} from 'react';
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

  const field = (
    <label>
      {label}
      <textarea
        {...props}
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
    </label>
  );
  if (props.disabled || props.readOnly) return field;
  return (
    <div className="prompt-field">
      {field}
      {Action || past.length || future.length ? (
        <div
          className="prompt-actions"
          role="group"
          aria-label={t('components.prompt.actions', {field: label})}
        >
          {Action && (
            <Action
              kind={kind}
              value={value}
              apply={(next) => {
                if (next !== value) commit(next, [...past, value], []);
              }}
            />
          )}
          {(past.length > 0 || future.length > 0) && (
            <>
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
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
