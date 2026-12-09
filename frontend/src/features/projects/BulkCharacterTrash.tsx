import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {formatDate, formatList, interfaceError} from '../../i18n/i18n';
import {api} from '../../shared/api';

export type CharacterFolderReview = {
  folder_id: string;
  expected_members: string[];
  expected_shared: string[];
  delete_item_ids: string[];
  retain_item_ids: string[];
};

type Review = {
  selected: {id: string; name: string}[];
  affected: {id: string; name: string; trashed: boolean}[];
  boundary: {
    id: string;
    name: string;
    parent_id: string;
    descendants: string[];
    card_count?: number;
    reference_count?: number;
    trashed: boolean;
  }[];
  blockers: {id: string; name: string; reason: string}[];
  version: string;
};

type SnapshotWarning = {
  code: 'recovery_snapshot_failed';
  token: string;
  failures: {id: string; name: string; reason: string; fallback_captured_at: string | null}[];
};

function snapshotWarning(error: unknown): SnapshotWarning | null {
  if (!error || typeof error !== 'object' || !('detail' in error)) return null;
  const detail = error.detail;
  if (
    !detail ||
    typeof detail !== 'object' ||
    !('code' in detail) ||
    detail.code !== 'recovery_snapshot_failed' ||
    !('token' in detail) ||
    typeof detail.token !== 'string' ||
    !('failures' in detail) ||
    !Array.isArray(detail.failures)
  )
    return null;
  if (
    !detail.failures.every(
      (item: unknown) =>
        item &&
        typeof item === 'object' &&
        'id' in item &&
        typeof item.id === 'string' &&
        'name' in item &&
        typeof item.name === 'string' &&
        'reason' in item &&
        typeof item.reason === 'string' &&
        'fallback_captured_at' in item &&
        (item.fallback_captured_at === null || typeof item.fallback_captured_at === 'string'),
    )
  )
    return null;
  return detail as SnapshotWarning;
}

export function BulkCharacterTrash({
  ids,
  onClose,
  onDone,
  folderReview,
  request = api,
}: {
  ids: string[];
  onClose: () => void;
  onDone: () => Promise<void>;
  folderReview?: CharacterFolderReview;
  request?: typeof api;
}) {
  const {t} = useTranslation();
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [warning, setWarning] = useState<SnapshotWarning | null>(null);
  const dialog = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
    void request('/projects/bulk-trash/preview', 'POST', {
      project_ids: ids,
      folder_review: folderReview,
    })
      .then((result) => {
        if (active) setReview(result);
      })
      .catch((err) => {
        if (active) setError(err);
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
      if (previous?.isConnected) previous.focus();
    };
  }, [ids, folderReview, request]);

  async function apply() {
    if (!review) return;
    setPending(true);
    setError(null);
    try {
      await request('/projects/bulk-trash/apply', 'POST', {
        project_ids: ids,
        folder_review: folderReview,
        expected_version: review.version,
        detach_ids: review.boundary.map((item) => item.id),
        confirmed: true,
        ...(warning ? {snapshot_failure_token: warning.token} : {}),
      });
      await onDone();
    } catch (err) {
      const nextWarning = snapshotWarning(err);
      if (nextWarning) setWarning(nextWarning);
      else {
        setWarning(null);
        setError(err);
      }
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <div className="overlay">
      <section
        ref={dialog}
        className="modal reference-preservation"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-character-trash-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && (!pending || !review)) {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
          if (event.key === 'Tab') {
            const controls = Array.from(
              dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [],
            );
            if (!controls.length) {
              event.preventDefault();
              return;
            }
            if (event.shiftKey && document.activeElement === controls[0]) {
              event.preventDefault();
              controls.at(-1)?.focus();
            } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
              event.preventDefault();
              controls[0]?.focus();
            }
          }
        }}
      >
        <h2 id="bulk-character-trash-title">{t('workspace.bulkTrash.title')}</h2>
        {pending && !review && <p role="status">{t('workspace.bulkTrash.loading')}</p>}
        {error != null && <p role="alert">{interfaceError(error)}</p>}
        {review && (
          <>
            {warning && (
              <div role="alert">
                <p>{t('workspace.bulkTrash.snapshotWarning')}</p>
                <ul>
                  {warning.failures.map((item) => (
                    <li key={item.id}>
                      {item.name}: {item.reason}{' '}
                      {item.fallback_captured_at
                        ? t('workspace.bulkTrash.snapshotFallback', {
                            date: formatDate(item.fallback_captured_at),
                          })
                        : t('workspace.bulkTrash.snapshotUnavailable')}
                    </li>
                  ))}
                </ul>
                <p>{t('workspace.bulkTrash.snapshotConfirm')}</p>
              </div>
            )}
            {folderReview && <p>{t('workspace.bulkTrash.folderAlsoDeleted')}</p>}
            <p>{t('workspace.bulkTrash.selected')}</p>
            <ul>
              {review.selected.map((item) => (
                <li key={item.id}>{item.name}</li>
              ))}
            </ul>
            {review.affected.some((item) => item.trashed) && (
              <>
                <p>{t('workspace.bulkTrash.trashedHelp')}</p>
                <ul>
                  {review.affected
                    .filter((item) => item.trashed)
                    .map((item) => (
                      <li key={item.id}>{item.name}</li>
                    ))}
                </ul>
              </>
            )}
            {review.boundary.length > 0 && (
              <>
                <p>{t('workspace.bulkTrash.detachHelp')}</p>
                <ul>
                  {review.boundary.map((item) => (
                    <li key={item.id}>
                      {item.name} —{' '}
                      {t('workspace.bulkTrash.boundaryCounts', {
                        cards: item.card_count ?? 0,
                        references: item.reference_count ?? 0,
                        descendants: item.descendants.length,
                      })}
                      {item.descendants.length > 0 && (
                        <p>
                          {t('workspace.bulkTrash.descendantNames', {
                            names: formatList(
                              item.descendants.map(
                                (id) =>
                                  review.affected.find((affected) => affected.id === id)?.name ||
                                  id,
                              ),
                            ),
                          })}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {review.blockers.length > 0 && (
              <div role="alert">
                <p>{t('workspace.bulkTrash.blocked')}</p>
                <ul>
                  {review.blockers.map((item) => (
                    <li key={item.id + item.reason}>
                      {item.name}:{' '}
                      {item.reason === 'active_run'
                        ? t('workspace.bulkTrash.activeRun')
                        : item.reason === 'missing_reference'
                          ? t('workspace.bulkTrash.missingReference')
                          : item.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <div className="form-actions">
          <button type="button" disabled={pending && !!review} onClick={onClose}>
            {t('workspace.cancel')}
          </button>
          <button
            type="button"
            className="primary"
            disabled={pending || !review || review.blockers.length > 0}
            onClick={() => void apply()}
          >
            {t(
              warning
                ? 'workspace.bulkTrash.confirmWithoutSnapshot'
                : 'workspace.characterActions.delete',
            )}
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
