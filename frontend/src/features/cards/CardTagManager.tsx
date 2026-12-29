import {useEffect, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber, interfaceError} from '../../i18n/i18n';
import {caseFold} from '../../shared/caseFold';
import type {LibraryApi} from './savedCards';

export type CardTagScope = {
  id: string;
  cards: {id: string; tags?: string[]}[];
  onChanged: () => Promise<void>;
};

type SavedTag = {tag: string; expected_revisions: Record<string, number>};
type TagRow = {name: string; count: number; remove: () => Promise<void>};

export function SavedTagManager({
  request,
  onChanged,
}: {
  request: LibraryApi;
  onChanged: () => Promise<void>;
}) {
  const {t} = useTranslation();
  const [tags, setTags] = useState<SavedTag[]>();
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let current = true;
    request('/saved-card-tags').then(
      (data) => {
        if (current) setTags(data as SavedTag[]);
      },
      (error) => {
        if (current) setError(error);
      },
    );
    return () => {
      current = false;
    };
  }, [request]);
  if (error != null) return <p role="alert">{interfaceError(error)}</p>;
  if (!tags) return <p role="status">{t('common.loading')}</p>;
  return (
    <>
      <p className="muted">{t('manageTags.savedScope')}</p>
      <CardTagList
        saved
        rows={tags.map((entry) => ({
          name: entry.tag,
          count: Object.keys(entry.expected_revisions).length,
          remove: async () => {
            setTags((await request('/saved-card-tags/remove', 'POST', entry)) as SavedTag[]);
            await onChanged();
          },
        }))}
      />
    </>
  );
}

export function CardTagManager({request, scope}: {request: LibraryApi; scope: CardTagScope}) {
  const tags = new Map<string, {name: string; cardIds: Set<string>}>();
  for (const card of scope.cards) {
    for (const name of card.tags ?? []) {
      const key = caseFold(name);
      const entry = tags.get(key) ?? {name, cardIds: new Set<string>()};
      entry.cardIds.add(card.id);
      tags.set(key, entry);
    }
  }

  return (
    <CardTagList
      rows={[...tags.values()].map(({name, cardIds}) => ({
        name,
        count: cardIds.size,
        remove: async () => {
          await request('/projects/' + scope.id + '/cards/batch-tags', 'POST', {
            card_ids: [...cardIds],
            tag: name,
            action: 'remove',
          });
          await scope.onChanged();
        },
      }))}
    />
  );
}

function CardTagList({rows, saved = false}: {rows: TagRow[]; saved?: boolean}) {
  const {t} = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function remove(button: HTMLButtonElement, row: TagRow) {
    if (
      !window.confirm(
        t(saved ? 'manageTags.removeSavedConfirm' : 'manageTags.removeCardsConfirm', {
          name: row.name,
          count: row.count,
        }),
      )
    )
      return;
    button.closest<HTMLElement>('[role="tabpanel"]')?.focus();
    setBusy(true);
    setError(null);
    try {
      await row.remove();
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error != null && <p role="alert">{interfaceError(error)}</p>}
      {rows.length === 0 ? (
        <p className="muted">{t(saved ? 'manageTags.noSavedTags' : 'manageTags.noCardTags')}</p>
      ) : (
        <ul className="manage-tag-list">
          {rows.map((row) => (
            <li key={row.name} className="manage-tag-row">
              <span className="manage-tag-name">
                {row.name} ({formatNumber(row.count)})
              </span>
              <div className="manage-tag-actions">
                <button
                  type="button"
                  className="secondary manage-tag-delete"
                  disabled={busy}
                  onClick={(event) => void remove(event.currentTarget, row)}
                >
                  {t('imageTags.remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
