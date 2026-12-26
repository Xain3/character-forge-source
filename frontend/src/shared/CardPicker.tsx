import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {useTranslation} from 'react-i18next';
import i18n, {formatNumber} from '../i18n/i18n';
import '../styles/card-picker.css';

export type CardPickerItem = {
  id: string;
  title: string;
  model?: string;
  tags?: string[];
  thumbnail?: string;
  archived?: boolean;
  status?: string;
  disabled?: boolean;
  incompatible?: boolean;
};

type CardPickerProps = {
  cards: CardPickerItem[];
  label: string;
  disabled?: boolean;
  showFilters?: boolean;
  selectionMode: 'single' | 'multiple';
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  renderItemAccessory?: (id: string) => ReactNode;
};

function incompatible(card: CardPickerItem) {
  return Boolean(card.disabled || card.incompatible);
}

function useStripCapacity(single: boolean) {
  const container = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(0);
  useEffect(() => {
    if (
      !single ||
      !container.current ||
      !window.matchMedia ||
      typeof ResizeObserver === 'undefined'
    )
      return;
    const pointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    let width = 0;
    function update() {
      setCapacity(
        pointer.matches && window.innerWidth > 375 ? Math.floor((width - 210) / (68 + 6)) + 1 : 0,
      );
    }
    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      update();
    });
    observer.observe(container.current);
    window.addEventListener('resize', update);
    pointer.addEventListener?.('change', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      pointer.removeEventListener?.('change', update);
    };
  }, [single]);
  return {container, capacity};
}

function CardDetails({card, id}: {card: CardPickerItem; id: string}) {
  const {t} = useTranslation(undefined, {i18n});
  const metadata = [card.model, ...(card.tags ?? []).map((tag) => `#${tag}`)]
    .filter(Boolean)
    .join(' ');
  return (
    <>
      {card.thumbnail ? (
        <img className="card-picker-image" alt="" src={card.thumbnail} loading="lazy" />
      ) : (
        <span className="card-picker-image" aria-hidden="true" />
      )}
      <span className="card-picker-details">
        <strong>{card.title}</strong>
        <span id={`${id}-details`} className="card-picker-info">
          {metadata && <span>{metadata}</span>}
          <span className="card-picker-status">
            {card.archived && <span>{t('cardPicker.archivedBadge')}</span>}
            {card.status && <span>{card.status}</span>}
          </span>
        </span>
      </span>
    </>
  );
}

type ItemProps = {
  card: CardPickerItem;
  id: string;
  selected: boolean;
  active: boolean;
  disabled: boolean;
  choose: () => void;
};

function CardPickerSlice({
  card,
  id,
  selected,
  active,
  disabled,
  choose,
  onFocus,
}: ItemProps & {onFocus: () => void}) {
  return (
    <button
      type="button"
      className="card-picker-slice"
      role="radio"
      aria-label={card.title}
      aria-describedby={`${id}-details`}
      aria-checked={selected}
      disabled={disabled}
      tabIndex={active ? 0 : -1}
      onFocus={onFocus}
      onClick={choose}
      title={[card.title, card.model, card.status].filter(Boolean).join(' · ')}
    >
      <CardDetails card={card} id={id} />
    </button>
  );
}

function CardPickerRow({
  card,
  id,
  selected,
  active,
  disabled,
  choose,
  multiple,
  accessory,
}: ItemProps & {multiple: boolean; accessory?: ReactNode}) {
  const details = <CardDetails card={card} id={id} />;
  if (multiple)
    return (
      <div className="card-picker-row" data-selected={selected}>
        <label>
          <input
            type="checkbox"
            aria-label={card.title}
            aria-describedby={`${id}-details`}
            checked={selected}
            disabled={disabled}
            onChange={choose}
          />
          {details}
        </label>
        {accessory}
      </div>
    );
  return (
    <div
      className="card-picker-row"
      role="option"
      id={id}
      aria-label={card.title}
      aria-describedby={`${id}-details`}
      aria-selected={selected}
      aria-disabled={disabled}
      data-active={active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={disabled ? undefined : choose}
    >
      {details}
    </div>
  );
}

export function CardPicker({
  cards,
  label,
  disabled = false,
  showFilters = true,
  selectionMode,
  selectedIds,
  onChange,
  renderItemAccessory,
}: CardPickerProps) {
  const {t} = useTranslation(undefined, {i18n});
  const id = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [compatibleOnly, setCompatibleOnly] = useState(false);
  const [archived, setArchived] = useState(false);
  const [cursor, setCursor] = useState<string>();
  const single = selectionMode === 'single';
  const {container, capacity} = useStripCapacity(single);
  const archivedCount = cards.filter((card) => card.archived).length;
  const strip = single && capacity > 0 && cards.length - archivedCount <= capacity;
  const listbox = single && !strip;
  const term = query.trim().toLowerCase();
  const visible = cards
    .filter(
      (card) =>
        ((showFilters && archived) || !card.archived) &&
        (!showFilters || !compatibleOnly || !incompatible(card)) &&
        (!term ||
          [card.title, card.model, ...(card.tags ?? []).map((tag) => `#${tag}`)].some((value) =>
            value?.toLowerCase().includes(term),
          )),
    )
    .sort((a, b) => Number(incompatible(a)) - Number(incompatible(b)));
  const enabled = visible.filter((card) => !card.disabled);
  const active =
    enabled.find((card) => card.id === cursor) ??
    enabled.find((card) => card.id === selectedIds[0]) ??
    enabled[0];
  const activeId = listbox && active ? `${id}-${visible.indexOf(active)}` : undefined;
  const selectedSet = new Set(selectedIds);
  const visibleSet = new Set(visible);
  const hidden = cards.filter((card) => selectedSet.has(card.id) && !visibleSet.has(card));

  const revealActive = useCallback(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({block: 'nearest'});
  }, [activeId]);
  useEffect(() => {
    if (document.activeElement === search.current) revealActive();
  }, [revealActive]);

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || disabled) return;
    if (event.key === 'Escape' && (query || (cursor && cursor !== selectedIds[0]))) {
      event.preventDefault();
      event.stopPropagation();
      setCursor(undefined);
      setQuery('');
      search.current?.focus();
      return;
    }
    if (event.key === 'Enter' && event.target === search.current) {
      event.preventDefault();
      if (listbox && active) onChange([active.id]);
      else
        container.current
          ?.querySelector<HTMLElement>(
            '[role="radio"][tabindex="0"], .card-picker-row input:enabled',
          )
          ?.focus();
      return;
    }
    if (!active || !single || (strip && event.target === search.current)) return;
    const next = event.key === (strip ? 'ArrowRight' : 'ArrowDown');
    const previous = event.key === (strip ? 'ArrowLeft' : 'ArrowUp');
    if (!next && !previous) return;
    event.preventDefault();
    const index = (enabled.indexOf(active) + (next ? 1 : -1) + enabled.length) % enabled.length;
    setCursor(enabled[index].id);
    if (strip) {
      const radios =
        container.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]:enabled');
      radios?.[index]?.focus();
    }
  }

  return (
    <div className="card-picker" ref={container}>
      <label htmlFor={`${id}-search`}>{label}</label>
      <input
        id={`${id}-search`}
        ref={search}
        type="search"
        placeholder={t('cardPicker.search')}
        role={listbox ? 'combobox' : undefined}
        aria-controls={id}
        aria-expanded={listbox ? true : undefined}
        aria-autocomplete={listbox ? 'list' : undefined}
        aria-activedescendant={activeId}
        disabled={disabled}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(undefined);
        }}
        onFocus={revealActive}
        onKeyDown={navigate}
      />
      {showFilters && (
        <div className="card-picker-filters">
          <label>
            <input
              type="checkbox"
              disabled={disabled}
              checked={compatibleOnly}
              onChange={(event) => setCompatibleOnly(event.target.checked)}
            />
            {t('cardPicker.compatibleOnly')}
          </label>
          <label>
            <input
              type="checkbox"
              disabled={disabled || !archivedCount}
              checked={archived}
              onChange={(event) => setArchived(event.target.checked)}
            />
            {t('cardPicker.archived', {count: archivedCount})}
          </label>
        </div>
      )}
      <div
        id={id}
        role={strip ? 'radiogroup' : listbox ? 'listbox' : 'group'}
        aria-label={label}
        className={strip ? 'card-picker-strip' : 'card-picker-list'}
        data-thumbnails={single || cards.some((card) => card.thumbnail)}
        onKeyDown={strip ? navigate : undefined}
      >
        {visible.map((card, index) => {
          const selected = selectedSet.has(card.id);
          const props = {
            card,
            id: `${id}-${index}`,
            selected,
            active: card === active,
            disabled: disabled || Boolean(card.disabled),
            choose: () => {
              if (single) {
                setCursor(card.id);
                if (listbox) search.current?.focus();
                onChange([card.id]);
              } else
                onChange(
                  selected
                    ? selectedIds.filter((value) => value !== card.id)
                    : [...selectedIds, card.id],
                );
            },
          };
          return strip ? (
            <CardPickerSlice key={card.id} {...props} onFocus={() => setCursor(card.id)} />
          ) : (
            <CardPickerRow
              key={card.id}
              {...props}
              multiple={!single}
              accessory={!single && renderItemAccessory?.(card.id)}
            />
          );
        })}
      </div>
      {!visible.length && <span role="status">{t('cardPicker.noResults')}</span>}
      {hidden.length === 1 && <span>{t('cardPicker.selected', {title: hidden[0].title})}</span>}
      {hidden.length > 1 && (
        <span>
          {t('workspace.hiddenSelected', {
            count: hidden.length,
            number: formatNumber(hidden.length),
          })}
        </span>
      )}
    </div>
  );
}
