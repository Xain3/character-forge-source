import {useId} from 'react';
import '../styles/radio-choices.css';

export function RadioChoices<T extends string>({
  legend,
  value,
  options,
  onChange,
  required = false,
  disabled = false,
}: {
  legend: string;
  value: T | '';
  options: readonly {value: T; label: string}[];
  onChange: (value: T) => void;
  required?: boolean;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="radio-choices" disabled={disabled}>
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
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
