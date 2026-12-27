import {createContext, useContext, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../i18n/i18n';
import {projectReferences} from '../features/assets/projectReferences';
import type {Project} from '../workspace/workspaceTypes';
import {file} from './api';

export const PromptImages = createContext(false);
export const PromptProject = createContext<Project | null>(null);
export function PromptWorkspace({
  project,
  children,
}: {
  project: Project | null;
  children: React.ReactNode;
}) {
  return (
    <PromptProject.Provider value={project}>
      <div className="app">{children}</div>
    </PromptProject.Provider>
  );
}

type Reference = {id: string; field: string; text: string; label: string};
export type Inspiration = {fields: Reference[]; image?: string; preview?: string};

// Re-encode locally so filenames, metadata and original resolution stay on device.
async function prepareImage(blob: Blob) {
  if (blob.size > 25 * 1024 * 1024) throw new Error();
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally {
    bitmap.close();
  }
}

export function PromptInspiration({
  project,
  sourceId,
  value,
  change,
  busy,
  setBusy,
}: {
  project: Project | null;
  sourceId?: string;
  value: Inspiration;
  change: (next: Inspiration) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const {t} = useTranslation(undefined, {i18n});
  const images = useContext(PromptImages);
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  const fields: Reference[] = project
    ? [
        ...(['description', 'personality', 'instructions'] as const).map((field) => ({
          id: field,
          field,
          text: project[field] ?? '',
          label: t('workspace.profile.' + field),
        })),
        ...project.cards.map((card) => ({
          id: card.id,
          field: 'card',
          text: card.prompt,
          label: card.title,
        })),
      ].filter((item) => item.id !== sourceId && item.text?.trim())
    : [];
  const assets = new Map<string, {role: string; name: string}>();
  if (images && project) {
    for (const ref of projectReferences(project)) {
      const id = ref.asset_id ?? ref.id;
      if (!assets.has(id)) assets.set(id, ref);
    }
  }
  async function choose(source: File | string) {
    setFailed(false);
    if (value.image) change({fields: value.fields});
    setBusy(true);
    try {
      const blob =
        typeof source === 'string'
          ? await fetch(file(source)).then((response) => response.blob())
          : source;
      const image = await prepareImage(blob);
      change({...value, image, preview: typeof source === 'string' ? source : 'upload'});
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="prompt-inspiration">
      <summary>
        {t('components.assistance.inspiration')}{' '}
        {value.fields.length || value.image
          ? t('components.assistance.selected', {
              count: value.fields.length + Number(!!value.image),
            })
          : null}
      </summary>
      <fieldset disabled={busy}>
        {fields.map((item) => {
          const checked = value.fields.some((f) => f.id === item.id);
          return (
            <label key={item.id} title={item.text}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && value.fields.length >= 8}
                onChange={() =>
                  change({
                    ...value,
                    fields: checked
                      ? value.fields.filter((f) => f.id !== item.id)
                      : [...value.fields, item],
                  })
                }
              />
              {item.label}
            </label>
          );
        })}
        <div
          className="prompt-images"
          title={images ? undefined : t('components.assistance.unavailable')}
        >
          {images &&
            Array.from(assets, ([id, asset]) => {
              const label = t('workspace.library.coverRoles.' + asset.role) + ' · ' + asset.name;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={value.preview === id}
                  title={label}
                  onClick={() => choose(id)}
                >
                  <img src={file(id)} alt={label} />
                </button>
              );
            })}
          {value.preview === 'upload' && (
            <img
              src={'data:image/jpeg;base64,' + value.image}
              alt={t('components.assistance.uploaded')}
            />
          )}
          <input
            ref={input}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) void choose(selected);
            }}
          />
          <button type="button" disabled={!images} onClick={() => input.current?.click()}>
            {t('components.assistance.upload')}
          </button>
          {value.image && (
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                change({fields: value.fields});
              }}
            >
              {t('components.assistance.remove')}
            </button>
          )}
        </div>
        {!images && <small>{t('components.assistance.unavailable')}</small>}
        {failed && <p role="alert">{t('components.assistance.imageError')}</p>}
      </fieldset>
    </details>
  );
}
