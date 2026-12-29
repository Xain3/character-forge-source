import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import type {SavedCopy} from './savedCards';
import '../../styles/library-preview.css';

export function LibraryCardPreview({card}: {card: Pick<SavedCopy, 'tags' | 'prompt'>}) {
  const {t} = useTranslation(undefined, {i18n});
  const prompt = card.prompt ?? '';
  const long = prompt.length > 180 || prompt.split('\n').length > 3;
  return (
    <>
      {card.tags?.length ? (
        <ul className="library-card-tags" aria-label={t('components.layouts.tagsSummary')}>
          {card.tags.map((tag, index) => (
            <li key={index}>{tag}</li>
          ))}
        </ul>
      ) : null}
      {long ? (
        <details className="library-prompt">
          <summary>
            <span>{Array.from(prompt.replace(/\s+/g, ' ')).slice(0, 160).join('')}…</span>
            {t('components.savedCards.fullPrompt')}
          </summary>
          <p>{prompt}</p>
        </details>
      ) : prompt ? (
        <p className="library-short-prompt">{prompt}</p>
      ) : null}
    </>
  );
}
