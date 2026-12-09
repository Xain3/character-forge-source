import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {formatDate, interfaceError} from '../../i18n/i18n';
import {api} from '../../shared/api';

type Review = {
  version: string;
  character: {id: string; name: string};
  source_chain: {id: string; name: string; trashed: boolean}[];
  source_chain_available: boolean;
  source_chain_error: string | null;
  snapshot_available: boolean;
  snapshot_error: string | null;
  snapshot_captured_at: string | null;
  missing_tags: {id: string; name: string; matching_tag: {id: string; name: string} | null}[];
  available_folders: {id: string; name: string}[];
};

function focusableControls(dialog: HTMLElement | null): HTMLElement[] {
  if (!dialog) return [];
  return Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  )
    .filter((element) => {
      const style = window.getComputedStyle(element);
      return (
        !element.closest('[hidden], [inert]') &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    })
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

export function LinkedCharacterRecoveryDialog({
  id,
  onClose,
  onDone,
}: {
  id: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const {t} = useTranslation();
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [folders, setFolders] = useState<string[]>([]);
  const [tags, setTags] = useState<Record<string, string>>({});
  const dialog = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void api(`/projects/${encodeURIComponent(id)}/restore/preview`)
      .then((result: Review) => {
        if (!active) return;
        setReview(result);
        setFolders(result.available_folders.map((folder) => folder.id));
        setTags(
          Object.fromEntries(
            result.missing_tags.map((tag) => [
              tag.id,
              tag.matching_tag ? `map:${tag.matching_tag.id}` : 'restore',
            ]),
          ),
        );
        requestAnimationFrame(() => focusableControls(dialog.current)[0]?.focus());
      })
      .catch((reason) => active && setError(reason))
      .finally(() => active && setPending(false));
    return () => {
      active = false;
      if (previous?.isConnected) previous.focus();
    };
  }, [id]);

  async function restore(mode: 'source-chain' | 'snapshot' | 'current-source') {
    if (!review) return;
    setPending(true);
    setError(null);
    const path =
      mode === 'snapshot'
        ? 'snapshot'
        : mode === 'current-source'
          ? 'current-source'
          : 'source-chain';
    try {
      await api(`/projects/${encodeURIComponent(id)}/restore/${path}`, 'POST', {
        expected_version: review.version,
        folder_ids: folders,
        confirmed: true,
        ...(mode === 'snapshot' ? {tag_choices: tags} : {}),
        ...(mode === 'current-source' ? {accept_current_source: true} : {}),
      });
      await onDone();
    } catch (reason) {
      setError(reason);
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
        aria-labelledby="linked-recovery-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) onClose();
          if (event.key === 'Tab') {
            const controls = focusableControls(dialog.current);
            if (!controls.length) return;
            if (event.shiftKey && document.activeElement === controls[0]) {
              event.preventDefault();
              controls.at(-1)?.focus();
            } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
              event.preventDefault();
              controls[0].focus();
            }
          }
        }}
      >
        <h2 id="linked-recovery-title">{t('workspace.recovery.title')}</h2>
        {pending && !review && <p role="status">{t('workspace.recovery.loading')}</p>}
        {error != null && <p role="alert">{interfaceError(error)}</p>}
        {review && (
          <>
            <p>{t('workspace.recovery.explain', {name: review.character.name})}</p>
            {review.source_chain_available ? (
              <>
                <p>{t('workspace.recovery.sourceChain')}</p>
                <ul>
                  {review.source_chain.map((item) => (
                    <li key={item.id}>
                      {item.name}
                      {item.trashed ? ` — ${t('workspace.recovery.inTrash')}` : ''}
                    </li>
                  ))}
                </ul>
              </>
            ) : review.source_chain_error ? (
              <p>
                {t('workspace.recovery.sourceUnavailable', {reason: review.source_chain_error})}
              </p>
            ) : null}
            {review.snapshot_available && (
              <p>
                {t('workspace.recovery.snapshotAvailable', {
                  date: review.snapshot_captured_at ? formatDate(review.snapshot_captured_at) : '',
                })}
              </p>
            )}
            {!review.snapshot_available && review.snapshot_error && (
              <p>{t('workspace.recovery.snapshotUnavailable', {reason: review.snapshot_error})}</p>
            )}
            {review.available_folders.length > 0 && (
              <fieldset>
                <legend>{t('workspace.recovery.folders')}</legend>
                {review.available_folders.map((folder) => (
                  <label key={folder.id}>
                    <input
                      type="checkbox"
                      checked={folders.includes(folder.id)}
                      onChange={(event) =>
                        setFolders((current) =>
                          event.target.checked
                            ? [...current, folder.id]
                            : current.filter((key) => key !== folder.id),
                        )
                      }
                    />
                    {folder.name}
                  </label>
                ))}
              </fieldset>
            )}
            {review.snapshot_available && review.missing_tags.length > 0 && (
              <fieldset>
                <legend>{t('workspace.recovery.missingTags')}</legend>
                {review.missing_tags.map((tag) => (
                  <label key={tag.id}>
                    {tag.name}
                    <select
                      value={tags[tag.id] || 'restore'}
                      onChange={(event) =>
                        setTags((current) => ({...current, [tag.id]: event.target.value}))
                      }
                    >
                      <option value="restore">{t('workspace.recovery.recreateTag')}</option>
                      {tag.matching_tag && (
                        <option value={`map:${tag.matching_tag.id}`}>
                          {t('workspace.recovery.mergeTag', {name: tag.matching_tag.name})}
                        </option>
                      )}
                      <option value="skip">{t('workspace.recovery.skipTag')}</option>
                    </select>
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}
        <div className="form-actions">
          <button type="button" disabled={pending} onClick={onClose}>
            {t('workspace.cancel')}
          </button>
          {review?.source_chain_available && (
            <button type="button" disabled={pending} onClick={() => void restore('source-chain')}>
              {t('workspace.recovery.restoreChain')}
            </button>
          )}
          {review?.snapshot_available && (
            <button
              type="button"
              className="primary"
              disabled={pending}
              onClick={() => void restore('snapshot')}
            >
              {t('workspace.recovery.restoreSnapshot')}
            </button>
          )}
          {review?.source_chain_available && !review.snapshot_available && (
            <button
              type="button"
              className="primary"
              disabled={pending}
              onClick={() => void restore('current-source')}
            >
              {t('workspace.recovery.restoreCurrent')}
            </button>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}
