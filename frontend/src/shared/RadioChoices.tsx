import {useId, type ReactNode} from 'react';
import '../styles/radio-choices.css';

export function RadioChoices<T extends string>({
  legend,
  value,
  options,
  onChange,
  required = false,
  disabled = false,
  description,
  variant = 'radio',
}: {
  legend: string;
  value: T | '';
  options: readonly {value: T; label: string; subtitle?: string}[];
  onChange: (value: T) => void;
  required?: boolean;
  disabled?: boolean;
  description?: ReactNode;
  variant?: 'radio' | 'segmented';
}) {
  const name = useId();
  const descriptionId = `${name}-description`;
  return (
    <fieldset
      className={
        variant === 'segmented' ? 'radio-choices radio-choices-segmented' : 'radio-choices'
      }
      disabled={disabled}
      aria-describedby={description ? descriptionId : undefined}
    >
      <legend>{legend}</legend>
      <div className="radio-choices-options">
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              required={required}
            />
            {option.subtitle ? (
              <span>
                {option.label} <small className="radio-choice-subtitle">{option.subtitle}</small>
              </span>
            ) : (
              option.label
            )}
          </label>
        ))}
      </div>
      {description && (
        <span className="radio-choices-description muted" id={descriptionId}>
          {description}
        </span>
      )}
    </fieldset>
  );
}
