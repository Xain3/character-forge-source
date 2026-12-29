import {useTranslation} from 'react-i18next';
import {formatNumber} from '../i18n/i18n';
import '../styles/selection-feedback.css';

export function SelectionFeedback({
  id,
  selectedCount,
  hiddenCount,
  onClear,
  label,
}: {
  id?: string;
  selectedCount: number;
  hiddenCount: number;
  onClear: () => void;
  label?: string;
}) {
  const {t} = useTranslation();
  if (!hiddenCount) return null;
  return (
    <div
      id={id}
      className="selection-feedback"
      role="status"
      aria-label={label || t('workspace.selection.status')}
    >
      <span>
        <strong>
          {t('workspace.selection.selected', {
            count: selectedCount,
            number: formatNumber(selectedCount),
          })}
        </strong>
        {' · '}
        {t('workspace.selection.hidden', {count: hiddenCount, number: formatNumber(hiddenCount)})}
      </span>
      <button type="button" onClick={onClear}>
        {t('workspace.selection.clear')}
      </button>
    </div>
  );
}
