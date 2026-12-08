import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {X} from '../../shared/icons';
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
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const fallback = fallbackFocus?.current;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
      else if (fallback?.isConnected) fallback.focus();
    };
  }, [fallbackFocus]);
  return (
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
          if (event.key !== 'Tab') return;
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((item) => !item.closest('[hidden]'));
          const first = items[0],
            last = items[items.length - 1];
          if (!items.length) {
            event.preventDefault();
            event.currentTarget.focus();
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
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
    </div>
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
    <fieldset>
      <legend>{t('imageTags.rule')}</legend>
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
      {value.children.map((c, i) => (
        <Editor
          key={i}
          value={c}
          tags={tags}
          set={(v) => set({...value, children: value.children.map((x, j) => (i === j ? v : x))})}
          remove={
            value.op !== 'not' && value.children.length > 1
              ? () => set({...value, children: value.children.filter((_, j) => i !== j)})
              : undefined
          }
        />
      ))}
      {['and', 'or'].includes(value.op) && (
        <button
          type="button"
          onClick={() => set({...value, children: [...value.children, rule()]})}
        >
          {t('imageTags.addRule')}
        </button>
      )}
      {remove && (
        <button type="button" onClick={remove}>
          {t('imageTags.removeRule')}
        </button>
      )}
    </fieldset>
  );
}
