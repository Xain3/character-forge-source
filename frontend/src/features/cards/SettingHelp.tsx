import {useId, useState} from 'react';
import {Info} from '../../shared/icons';

export function SettingHelp({
  label,
  text,
  visibleLabel = false,
}: {
  label: string;
  text: string;
  visibleLabel?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="setting-help"
        aria-label={label}
        title={text}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Info size={16} aria-hidden="true" />
        {visibleLabel && label}
      </button>
      <span className="setting-description" id={id} hidden={!open}>
        {text}
      </span>
    </>
  );
}
