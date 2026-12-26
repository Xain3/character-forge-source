import {createContext, useContext} from 'react';
import {useTranslation} from 'react-i18next';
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
  function apply(next: string) {
    if (next === value) return;
    onChange(next);
    onCommit?.(next);
  }
  const field = (
    <label>
      {label}
      <textarea {...props} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
  if (props.disabled || props.readOnly) return field;
  return (
    <div className="prompt-field">
      {field}
      {Action && (
        <div
          className="prompt-actions"
          role="group"
          aria-label={t('components.prompt.actions', {field: label})}
        >
          <Action kind={kind} value={value} apply={apply} />
        </div>
      )}
    </div>
  );
}
