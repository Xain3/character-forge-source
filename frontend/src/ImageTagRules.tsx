import {useEffect, useRef, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {X} from './icons';
import './image-tags.css';

export type Tag = {id: string; name: string; count: number};
export type Rule = {op: 'tag' | 'untagged' | 'and' | 'or' | 'not'; tag: string; children: Rule[]};

export function TagDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const {t} = useTranslation();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('button')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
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

export const rule = (op: Rule['op'] = 'tag'): Rule => ({
  op,
  tag: '',
  children: ['and', 'or', 'not'].includes(op) ? [rule()] : [],
});

export function hasRule(value: Rule): boolean {
  if (value.op === 'tag') return !!value.tag;
  if (value.op === 'untagged') return true;
  return value.children.some(hasRule);
}

function evaluateRule(value: Rule, ids: string[]): boolean | undefined {
  if (value.op === 'tag') return value.tag ? ids.includes(value.tag) : undefined;
  if (value.op === 'untagged') return !ids.length;
  if (value.op === 'not') {
    const child = value.children[0] && evaluateRule(value.children[0], ids);
    return child === undefined ? undefined : !child;
  }
  const children = value.children
    .map((child) => evaluateRule(child, ids))
    .filter((result) => result !== undefined);
  if (!children.length) return undefined;
  return value.op === 'and' ? children.every(Boolean) : children.some(Boolean);
}

export function matches(value: Rule, ids: string[]): boolean {
  return evaluateRule(value, ids) ?? true;
}

export function Editor({
  value,
  set,
  tags,
  remove,
}: {
  value: Rule;
  set: (value: Rule) => void;
  tags: Tag[];
  remove?: () => void;
}) {
  const {t} = useTranslation();
  return (
    <fieldset>
      <legend>{t('imageTags.rule')}</legend>
      <label>
        {t('imageTags.operation')}
        <select value={value.op} onChange={(event) => set(rule(event.target.value as Rule['op']))}>
          {(['tag', 'untagged', 'and', 'or', 'not'] as const).map((operation) => (
            <option key={operation} value={operation}>
              {t('imageTags.op.' + operation)}
            </option>
          ))}
        </select>
      </label>
      {value.op === 'tag' && (
        <label>
          {t('imageTags.tag')}
          <select value={value.tag} onChange={(event) => set({...value, tag: event.target.value})}>
            <option value="">{t('imageTags.choose')}</option>
            {value.tag && !tags.some((tag) => tag.id === value.tag) && (
              <option value={value.tag}>{value.tag}</option>
            )}
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {value.children.map((child, index) => (
        <Editor
          key={index}
          value={child}
          tags={tags}
          set={(next) =>
            set({
              ...value,
              children: value.children.map((item, itemIndex) =>
                itemIndex === index ? next : item,
              ),
            })
          }
          remove={
            value.op !== 'not' && value.children.length > 1
              ? () =>
                  set({
                    ...value,
                    children: value.children.filter((_, itemIndex) => itemIndex !== index),
                  })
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
