import React, {useEffect, useId, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import i18n from '../i18n/i18n';

export type SizeDefinition = {type?: string; format?: string; pattern?: string; values?: unknown[]};

const ratios = ['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2'];
const curated = [
  '1024x1024',
  '768x1024',
  '1024x768',
  '576x1024',
  '1024x576',
  '1024x1536',
  '1536x1024',
];
const dimensions = (value: unknown) =>
  typeof value === 'string' ? /^([0-9]+)x([0-9]+)$/.exec(value) : null;
export function supportsSize(definition: SizeDefinition | undefined) {
  return (
    !!definition &&
    ((definition.type === 'string' && definition.format === 'image_size') ||
      (definition.type === 'enum' &&
        Array.isArray(definition.values) &&
        definition.values.some((value) => !!dimensions(value))))
  );
}

export function validSize(value: unknown, definition: SizeDefinition) {
  if (definition.type === 'enum') return !!definition.values?.includes(value);
  if (typeof value !== 'string') return false;
  if (definition.pattern) {
    try {
      const match = new RegExp(definition.pattern).exec(value);
      if (!match || match[0] !== value) return false;
    } catch {
      return false;
    }
  }
  if (value === 'auto') return true;
  const match = dimensions(value);
  if (!match) return false;
  const width = Number(match[1]),
    height = Number(match[2]);
  return (
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width > 0 &&
    height > 0 &&
    width % 16 === 0 &&
    height % 16 === 0 &&
    width / height >= 1 / 3 &&
    width / height <= 3
  );
}

function matchesRatio(value: string, ratio: string) {
  const match = dimensions(value);
  if (!match) return false;
  const [w, h] = ratio.split(':').map(Number);
  return Number(match[1]) * h === Number(match[2]) * w;
}

type Props = {definition: SizeDefinition; value: unknown; onChange: (value: string) => void};
export function SizeControl({definition, value, onChange}: Props) {
  const {t} = useTranslation(undefined, {i18n});
  const initial = useRef(value);
  const edited = useRef(false);
  if (value !== initial.current) edited.current = true;
  const candidates =
    definition.type === 'enum'
      ? (definition.values || []).filter(
          (v): v is string => typeof v === 'string' && !!dimensions(v),
        )
      : curated;
  const presets = candidates.filter((candidate) => validSize(candidate, definition));
  const presetsRef = useRef(presets);
  presetsRef.current = presets;
  const [custom, setCustom] = useState(
    () => value !== undefined && value !== 'auto' && !presets.includes(String(value)),
  );
  const [filter, setFilter] = useState('');
  const [ratio, setRatio] = useState('');
  const presetKey = presets.join('\0');
  const previous = useRef({value, presetKey});
  const pendingValue = useRef<string | null>(null);
  const updateValue = (next: string) => {
    pendingValue.current = next;
    onChange(next);
  };
  useEffect(() => {
    const valueChanged = !Object.is(value, previous.current.value);
    const presetsChanged = presetKey !== previous.current.presetKey;
    const internalChange = valueChanged && pendingValue.current === value;
    if ((valueChanged && !internalChange) || presetsChanged) {
      setCustom(
        value !== undefined && value !== 'auto' && !presetsRef.current.includes(String(value)),
      );
      setRatio('');
    }
    if (internalChange || valueChanged) pendingValue.current = null;
    previous.current = {value, presetKey};
  }, [value, presetKey]);
  const check = useRef<HTMLSelectElement>(null);
  const errorId = useId();
  const parsed = dimensions(value);
  const parts = typeof value === 'string' ? /^([0-9]*)x([0-9]*)$/.exec(value) : null;
  const invalidDimensions = !validSize(value, definition);
  const unchangedUnknown = !edited.current && value !== undefined && invalidDimensions;
  const invalid =
    value !== undefined &&
    ((invalidDimensions && !unchangedUnknown) ||
      (custom && !!ratio && (!parsed || !matchesRatio(String(value), ratio))));
  const message = invalid
    ? t(
        !invalidDimensions
          ? 'workspace.sizeControl.ratioError'
          : definition.type === 'enum'
            ? 'workspace.sizeControl.invalidEnum'
            : definition.pattern
              ? 'workspace.sizeControl.invalidPattern'
              : 'workspace.sizeControl.invalid',
      )
    : '';
  useEffect(() => {
    check.current?.setCustomValidity(message);
  }, [message]);
  const displayed = presets.filter((preset) => !filter || matchesRatio(preset, filter));
  const selection = custom ? 'custom' : value === undefined ? '' : String(value);
  return (
    <section className="size-control" aria-label={t('workspace.sizeControl.title')}>
      <h3>{t('workspace.sizeControl.title')}</h3>
      <div className="two-col">
        <label>
          {t('workspace.sizeControl.filter')}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">{t('workspace.sizeControl.allRatios')}</option>
            {ratios.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('workspace.sizeControl.preset')}
          <select
            ref={check}
            aria-invalid={invalid}
            aria-describedby={message ? errorId : undefined}
            value={selection}
            onChange={(e) => {
              if (e.target.value === 'custom') {
                setCustom(true);
                if (!dimensions(value)) updateValue('');
              } else {
                setCustom(false);
                setRatio('');
                updateValue(e.target.value);
              }
            }}
          >
            {value === undefined && <option value="">{t('workspace.sizeControl.notSet')}</option>}
            {validSize('auto', definition) && (
              <option value="auto">{t('workspace.sizeControl.auto')}</option>
            )}
            {!custom &&
              typeof value === 'string' &&
              !(value === 'auto' && validSize('auto', definition)) &&
              !displayed.includes(value) && <option value={value}>{value}</option>}
            {displayed.map((preset) => (
              <option key={preset} value={preset}>
                {preset}
              </option>
            ))}
            <option value="custom">{t('workspace.sizeControl.custom')}</option>
          </select>
        </label>
      </div>
      {custom && (
        <>
          <label>
            {t('workspace.sizeControl.ratio')}
            <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
              <option value="">{t('workspace.sizeControl.noRatio')}</option>
              {ratios.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
          <div className="two-col">
            <label>
              {t('workspace.sizeControl.width')}
              <input
                type="number"
                min="1"
                step="1"
                value={parts?.[1] || ''}
                onChange={(e) => updateValue(`${e.target.value}x${parts?.[2] || ''}`)}
              />
            </label>
            <label>
              {t('workspace.sizeControl.height')}
              <input
                type="number"
                min="1"
                step="1"
                value={parts?.[2] || ''}
                onChange={(e) => updateValue(`${parts?.[1] || ''}x${e.target.value}`)}
              />
            </label>
          </div>
        </>
      )}
      {unchangedUnknown && (
        <p className="muted">{t('workspace.sizeControl.preserved', {value: String(value)})}</p>
      )}
      {message && (
        <p id={errorId} className="size-error" role="alert">
          {message}
        </p>
      )}
    </section>
  );
}
