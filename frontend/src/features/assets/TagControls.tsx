import {useEffect, useRef, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useTranslation} from 'react-i18next';
import {X} from '../../shared/icons';
import {trapDialogTab} from '../../shared/dialogFocus';
import {rule, type Rule} from './tagRules';
import type {Tag} from './ImageTags';

export function TagDialog({
  title,
  onClose,
  children,
  fallbackFocus,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  fallbackFocus?: React.RefObject<HTMLElement | null>;
}) {
  const {t} = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const fallback = fallbackFocus?.current;
    const node = ref.current;
    node?.querySelector<HTMLElement>('button')?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && node && !node.contains(event.target as Node)) {
        event.preventDefault();
        closeRef.current();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
      else if (fallback?.isConnected) fallback.focus();
    };
  }, [fallbackFocus]);
  return createPortal(
    <div
      className="overlay image-tag-dialog-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className="modal image-tag-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
          if (event.key === 'Tab') trapDialogTab(event, ref.current);
        }}
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon"
            aria-label={t('common.closeDialog')}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </section>
    </div>,
    document.body,
  );
}

export function Editor({
  value,
  set,
  tags,
  remove,
}: {
  value: Rule;
  set: (v: Rule) => void;
  tags: Tag[];
  remove?: () => void;
}) {
  const {t} = useTranslation();
  return (
    <fieldset className="tag-rule-editor">
      <legend>{t('imageTags.rule')}</legend>
      <div className="tag-rule-fields">
        <label>
          {t('imageTags.operation')}
          <select value={value.op} onChange={(e) => set(rule(e.target.value as Rule['op']))}>
            {(['tag', 'untagged', 'and', 'or', 'not'] as const).map((x) => (
              <option key={x} value={x}>
                {t('imageTags.op.' + x)}
              </option>
            ))}
          </select>
        </label>
        {value.op === 'tag' && (
          <label>
            {t('imageTags.tag')}
            <select value={value.tag} onChange={(e) => set({...value, tag: e.target.value})}>
              <option value="">{t('imageTags.choose')}</option>
              {value.tag && !tags.some((tag) => tag.id === value.tag) && (
                <option value={value.tag}>{value.tag}</option>
              )}
              {tags.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {value.children.length > 0 && (
        <div className="tag-rule-children">
          {value.children.map((c, i) => (
            <Editor
              key={i}
              value={c}
              tags={tags}
              set={(v) =>
                set({...value, children: value.children.map((x, j) => (i === j ? v : x))})
              }
              remove={
                value.op !== 'not' && value.children.length > 1
                  ? () => set({...value, children: value.children.filter((_, j) => i !== j)})
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {(['and', 'or'].includes(value.op) || remove) && (
        <div className="tag-rule-actions">
          {['and', 'or'].includes(value.op) && (
            <button
              type="button"
              onClick={() => set({...value, children: [...value.children, rule()]})}
            >
              {t('imageTags.addRule')}
            </button>
          )}
          {remove && (
            <button
              type="button"
              className="secondary"
              onClick={(event) => {
                event.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
                remove();
              }}
            >
              {t('imageTags.removeRule')}
            </button>
          )}
        </div>
      )}
    </fieldset>
  );
}
