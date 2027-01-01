import {useContext, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber, interfaceError, InterfaceError} from '../i18n/i18n';
import {WandSparkles} from './icons';
import {api} from './api';
import {PromptAction, PromptField, type PromptActionProps} from './PromptField';
import {
  PromptImages,
  PromptInspiration,
  PromptProject,
  type Inspiration,
} from './PromptInspiration';

import type {ModelChoice} from '../workspace/workspaceTypes';
import {ModelContext, writingSelection} from './modelChoices';
import {WritingModelSelect} from './WritingModelSelect';

const promptLimit = 20000;
type Mode = 'edit' | 'add' | 'replace';
type Turn = {
  target?: ModelChoice;
  prompt: string;
  instructions: string;
  kind: PromptActionProps['kind'];
  operation: Mode | 'generate';
  references: {field: string; text: string}[];
  image?: string;
};

export function PromptAssistance(props: PromptActionProps) {
  const {t} = useTranslation(undefined, {i18n});
  const [open, setOpen] = useState(false);
  const action = props.value.trim()
    ? t('components.assistance.improve')
    : t('components.assistance.generate');
  return (
    <>
      <button type="button" aria-label={action} title={action} onClick={() => setOpen(true)}>
        <WandSparkles size={16} aria-hidden="true" />
      </button>
      {open && <PromptDialog key={props.value} {...props} close={() => setOpen(false)} />}
    </>
  );
}

function PromptDialog({
  label,
  kind,
  sourceId,
  value,
  apply,
  close,
}: PromptActionProps & {close: () => void}) {
  const {t} = useTranslation(undefined, {i18n});
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<{replace: (next: string) => void}>(null);
  const currentProject = useContext(PromptProject);
  const [project] = useState(currentProject);
  const [inspiration, setInspiration] = useState<Inspiration>({fields: []});
  const {providers, settings} = useContext(ModelContext);
  const legacyImages = useContext(PromptImages);
  const [target, setTarget] = useState<ModelChoice | undefined>(
    () => settings.prompt_target || writingSelection(providers).selected?.target,
  );
  const {selected} = writingSelection(providers, target);
  const choicesLoaded = providers.some((p) => p.prompt_models?.length);
  const images = target || choicesLoaded ? !!selected?.images : legacyImages;
  const blocked =
    ((!!target || choicesLoaded) && (!selected || !!selected.reason)) ||
    (!!inspiration.image && !images);
  const [instructions, setInstructions] = useState('');
  const [draft, setDraft] = useState(value);
  const [mode, setMode] = useState<Mode>('edit');
  const [last, setLast] = useState<Turn | null>(null);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const busy = pending || loading;
  const operation = draft.trim() ? mode : 'generate';
  const fresh = operation === 'generate' || operation === 'replace';
  const random = fresh && !instructions.trim() && !inspiration.fields.length && !inspiration.image;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function suggest(turn: Turn) {
    setPending(true);
    setError('');
    try {
      if (
        [turn.prompt, ...turn.references.map((r) => r.text)].some(
          (text) => Array.from(text).length > promptLimit,
        )
      )
        throw new InterfaceError('components.assistance.tooLong', {
          limit: formatNumber(promptLimit),
        });
      const result = await api('/prompt-suggestion', 'POST', turn);
      if (
        typeof result?.prompt !== 'string' ||
        !result.prompt.trim() ||
        Array.from(result.prompt).length > promptLimit
      )
        throw new InterfaceError('errors.requestFailed');
      if (!dialog.current) return;
      editor.current?.replace(result.prompt);
      setLast(turn);
      setInstructions('');
      setMode('edit');
    } catch (error) {
      setError(interfaceError(error));
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="modal prompt-dialog"
      aria-label={label}
      onCancel={close}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <h2>
        <WandSparkles size={19} aria-hidden="true" />
        {label}
      </h2>
      <p className="muted">{t('components.assistance.notice')}</p>
      <WritingModelSelect
        providers={providers}
        value={target}
        temporary
        disabled={busy}
        onChange={(choice) => {
          setTarget(choice || undefined);
          setLast(null);
        }}
      />
      {inspiration.image && !images && (
        <p className="card-availability-warning" role="alert">
          {t('workspace.modelSelection.keepImage')}
        </p>
      )}
      <PromptImages.Provider value={images || !!inspiration.image}>
        <PromptInspiration
          project={project}
          sourceId={sourceId}
          value={inspiration}
          change={(next) => {
            setInspiration(next);
            setLast(null);
          }}
          busy={busy}
          setBusy={setLoading}
        />
      </PromptImages.Provider>
      <fieldset disabled={busy}>
        <PromptAction.Provider value={null}>
          <PromptField
            draftRef={editor}
            label={t('components.assistance.draft')}
            value={draft}
            rows={5}
            placeholder={t('components.assistance.empty')}
            onChange={(next) => {
              setDraft(next);
              setLast(null);
            }}
          />
        </PromptAction.Provider>
        {operation !== 'generate' && (
          <div
            className="prompt-modes"
            role="group"
            aria-label={t('components.assistance.operation')}
          >
            {(['edit', 'add', 'replace'] as const).map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={mode === item}
                onClick={() => {
                  setMode(item);
                  setLast(null);
                }}
              >
                {t('components.assistance.' + item)}
              </button>
            ))}
          </div>
        )}
        <label>
          {t('components.assistance.instructions')}
          <textarea
            rows={2}
            maxLength={2000}
            placeholder={t('components.assistance.hints.' + operation)}
            value={instructions}
            onChange={(event) => {
              setInstructions(event.target.value);
              setLast(null);
            }}
          />
        </label>
        {pending && <p role="status">{t('components.assistance.pending')}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="prompt-actions">
          {last && (
            <button
              type="button"
              title={last.instructions || t('components.assistance.retryHelp')}
              disabled={blocked}
              onClick={() => suggest(last)}
            >
              {t('components.assistance.retry')}
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={blocked}
            onClick={() =>
              suggest({
                target,
                prompt: fresh ? '' : draft,
                instructions,
                kind,
                operation,
                references: inspiration.fields.map(({field, text}) => ({field, text})),
                image: inspiration.image,
              })
            }
          >
            <WandSparkles size={15} aria-hidden="true" />
            {t(
              random
                ? 'components.assistance.surprise'
                : operation === 'generate'
                  ? 'components.assistance.create'
                  : 'components.assistance.apply',
            )}
          </button>
        </div>
      </fieldset>
      <div className="prompt-actions prompt-footer">
        <button type="button" onClick={close}>
          {t('components.assistance.cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || draft === value || !draft.trim()}
          onClick={() => {
            close();
            apply(draft);
          }}
        >
          {t('components.assistance.accept')}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
