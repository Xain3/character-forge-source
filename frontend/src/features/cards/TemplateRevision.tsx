import {useTranslation} from 'react-i18next';
import i18n, {formatNumber} from '../../i18n/i18n';
import type {SavedCopy} from './savedCards';

export type Template = {
  id: string;
  name: string;
  builtin: boolean;
  card_count: number;
  saved_card_changes?: number;
};

export type TemplateDetail = Template & {
  revision: number;
  cards: SavedCopy[];
  revisions: {revision: number; name?: string | null; cards: SavedCopy[]}[];
};

export function templateCards(detail: TemplateDetail, revision: number | null) {
  return revision === detail.revision
    ? detail.cards
    : detail.revisions.find((item) => item.revision === revision)?.cards;
}

export function TemplateRevision({
  detail,
  revision,
  disabled,
  onChange,
}: {
  detail: TemplateDetail;
  revision: number | null;
  disabled?: boolean;
  onChange: (revision: number) => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const revisions = new Set([detail.revision, ...detail.revisions.map((item) => item.revision)]);
  return (
    <label>
      {t('components.layouts.revision')}
      <select
        disabled={disabled}
        value={revision ?? ''}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {[...revisions]
          .sort((a, b) => b - a)
          .map((value) => {
            const name = detail.revisions.find((item) => item.revision === value)?.name;
            return (
              <option key={value} value={value}>
                {name || t('components.layouts.revisionNumber', {number: formatNumber(value)})}
              </option>
            );
          })}
      </select>
    </label>
  );
}
