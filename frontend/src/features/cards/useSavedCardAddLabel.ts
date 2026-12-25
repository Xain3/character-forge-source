import {useLayoutEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../../i18n/i18n';
import type {ProjectSummary} from '../../workspace/workspaceTypes';

const cleanName = (name?: string | null) =>
  typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';

const comparisonKey = (name: string) =>
  name
    .normalize()
    .toLocaleLowerCase()
    .replace(/\u03c2/g, '\u03c3');

function fittingPrefix(name: string, fits: (prefix: string) => boolean) {
  if (!Intl.Segmenter) return '';
  const characters = Array.from(new Intl.Segmenter().segment(name), (part) => part.segment);
  const space = characters.indexOf(' ');
  const firstLength = space < 0 ? characters.length : space;
  let low = 0,
    high = characters.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(characters.slice(0, mid).join('').trimEnd())) low = mid;
    else high = mid - 1;
  }
  const prefix = characters.slice(0, low);
  if (low * 2 < firstLength || prefix.filter((c) => c !== ' ').length < 5) return '';
  return prefix.join('').trimEnd();
}

export function useSavedCardAddLabel(
  {id, name, display_name}: {id: string; name?: string; display_name?: string | null},
  projects: ProjectSummary[],
  firstCardId?: string,
) {
  const {t} = useTranslation(undefined, {i18n});
  const rowRef = useRef<HTMLDivElement>(null);
  const character = cleanName(name);
  const requestedCompactName = cleanName(display_name);
  const compactNameIsAmbiguous = requestedCompactName
    ? projects.some(
        (other) =>
          other.id !== id &&
          [other.name, other.display_name].some(
            (otherName) =>
              comparisonKey(cleanName(otherName)) === comparisonKey(requestedCompactName),
          ),
      )
    : false;
  const compactName =
    requestedCompactName && !compactNameIsAmbiguous ? requestedCompactName : character;
  const fallback = t('components.savedCards.add');
  const fullLabel = character
    ? t('components.savedCards.addToCharacter', {name: character})
    : fallback;
  const fallbackAccessibleLabel = character
    ? t('components.savedCards.addToCharacterFallback', {fallback, name: character})
    : fallback;
  const compactLabel = compactName
    ? t('components.savedCards.addToCharacter', {name: compactName})
    : fallback;
  const [label, setLabel] = useState(compactLabel);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || !compactName) return;
    // Measure independently of the visible button so a shorter fallback can
    // expand again on resize.
    const probe = document.createElement('button');
    probe.className = 'saved-card-add-button saved-card-add-measure';
    const shortened = (prefix: string) =>
      t('components.savedCards.addToCharacterShort', {name: prefix});
    const fit = () => {
      const width = row.getBoundingClientRect().width;
      const fits = (text: string) => {
        probe.textContent = text;
        return probe.getBoundingClientRect().width <= width;
      };
      row.appendChild(probe);
      const prefix = fits(compactLabel)
        ? null
        : fittingPrefix(compactName, (value) => fits(shortened(value)));
      probe.remove();
      if (prefix === null) return setLabel(compactLabel);
      if (!prefix) return setLabel(fallback);
      const key = comparisonKey(prefix);
      const ambiguous = projects.some(
        (other) =>
          other.id !== id &&
          [other.name, other.display_name].some((otherName) =>
            comparisonKey(cleanName(otherName)).startsWith(key),
          ),
      );
      setLabel(ambiguous ? fallback : shortened(prefix));
    };
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(row);
    if (!observer) window.addEventListener('resize', fit);
    document.fonts?.addEventListener('loadingdone', fit);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', fit);
      document.fonts?.removeEventListener('loadingdone', fit);
    };
  }, [compactName, id, projects, firstCardId, compactLabel, fallback, t]);

  return {
    rowRef,
    fullLabel,
    label: compactName ? label : fallback,
    accessibleLabel:
      !character || label === fallback
        ? fallbackAccessibleLabel
        : compactName !== character
          ? t('components.savedCards.addToCharacterAccessible', {label, name: character})
          : fullLabel,
  };
}
