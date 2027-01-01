import React, {useState} from 'react';
import {Download, WandSparkles, X} from '../../shared/icons';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, InterfaceError, interfaceError} from '../../i18n/i18n';
import {attachmentFilename} from '../assets/imageExport';
import '../../styles/run-all.css';

type Props = {
  projectId: string;
  describedBy?: string;
  cardIds: string[];
  runs: {card_id: string; outputs: string[]}[];
  busy: boolean;
  onRun: (missingOnly: boolean) => Promise<void>;
  onError: (message: unknown) => void;
};

export function RunAllButton({projectId, describedBy, cardIds, runs, busy, onRun, onError}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const [open, setOpen] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState<{value: unknown} | null>(null);
  const withResults = new Set(runs.filter((run) => run.outputs.length).map((run) => run.card_id));
  const existingCount = cardIds.filter((id) => withResults.has(id)).length;
  async function start(missingOnly: boolean, exportFirst = false) {
    setError(null);
    setPending(true);
    try {
      if (exportFirst) {
        const response = await fetch('/api/projects/' + projectId + '/export');
        if (!response.ok) throw new InterfaceError('runAll.exportFailed');
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = attachmentFilename(
          response.headers.get('Content-Disposition'),
          'character-assets.zip',
        );
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      await onRun(missingOnly);
      setOpen(false);
    } catch (e) {
      if (open) setError({value: e});
      else
        onError(
          e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError)
            ? e
            : new InterfaceError('runAll.startFailed'),
        );
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        className="primary"
        aria-describedby={describedBy}
        disabled={busy || pending || !cardIds.length}
        onClick={() => (existingCount ? setOpen(true) : void start(false))}
      >
        <WandSparkles size={16} />
        {t('runAll.button')}
      </button>
      {open && (
        <div className="overlay">
          <section
            className="modal run-all-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="run-all-title"
          >
            <div className="modal-heading">
              <h2 id="run-all-title">{t('runAll.heading')}</h2>
              <button
                className="icon"
                aria-label={t('common.closeDialog')}
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                <X />
              </button>
            </div>
            <p>
              {t('components.runAll.existing', {
                existing: formatNumber(existingCount),
                total: formatNumber(cardIds.length),
                count: cardIds.length,
              })}
            </p>
            <p className="muted">{t('runAll.explanation')}</p>
            {error && (
              <div role="alert" className="alert">
                {interfaceError(error.value, 'runAll.startFailed')}
              </div>
            )}
            <div className="run-all-options">
              <button
                className="primary"
                autoFocus
                disabled={pending || busy}
                onClick={() => void start(true)}
              >
                {t('runAll.missing')} <span>{t('runAll.recommended')}</span>
              </button>
              <button disabled={pending || busy} onClick={() => void start(false, true)}>
                <Download size={16} />
                {t('runAll.exportAndRun')}
              </button>
              <button disabled={pending || busy} onClick={() => void start(false)}>
                {t('runAll.runWithoutExport')}
              </button>
            </div>
            <p className="muted">{t('runAll.exportExplanation')}</p>
          </section>
        </div>
      )}
    </>
  );
}
