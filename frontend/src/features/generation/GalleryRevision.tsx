import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {RefreshCw} from '../../shared/icons';
import {type RevisionSelection, useRevisionReview} from './RevisionReview';

export function GalleryRevision({
  run,
  submit,
}: {
  run: string;
  submit: (feedback: string, selection?: RevisionSelection) => Promise<boolean>;
}) {
  const {t} = useTranslation();
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState(false);
  const {review, blocked, reset, refreshReview, selection} = useRevisionReview(
    feedback ? run : undefined,
    false,
  );
  return (
    <div>
      <form
        className="revision"
        onSubmit={async (e) => {
          e.preventDefault();
          if (blocked || pending || !feedback.trim()) return;
          setPending(true);
          try {
            if (await submit(feedback, selection)) {
              setFeedback('');
              reset();
            } else if (selection) refreshReview();
          } finally {
            setPending(false);
          }
        }}
      >
        <input
          name="feedback"
          aria-label={t('workspace.revisionFeedback')}
          placeholder={t('workspace.revisionPlaceholder')}
          value={feedback}
          disabled={pending}
          onChange={(e) => {
            setFeedback(e.target.value);
            if (!e.target.value) reset();
          }}
          required
        />
        <button
          disabled={pending || blocked}
          title={t('workspace.generateRevision')}
          aria-label={t('workspace.generateRevision')}
        >
          <RefreshCw size={15} />
        </button>
      </form>
      {review}
    </div>
  );
}
