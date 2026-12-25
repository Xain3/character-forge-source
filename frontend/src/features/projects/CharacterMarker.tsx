import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Circle, Diamond, Heart, Moon, Plus, Square, Star, Triangle} from '../../shared/icons';
import {formatList} from '../../i18n/i18n';
import '../../styles/character-marker.css';

const symbols = {
  diamond: Diamond,
  circle: Circle,
  star: Star,
  triangle: Triangle,
  heart: Heart,
  square: Square,
  cross: Plus,
  moon: Moon,
};
const colors = ['violet', 'teal', 'gold', 'blue', 'rose', 'green'] as const;
type Shape = keyof typeof symbols;
type Color = (typeof colors)[number];
export type Marker = {shapes: Shape[]; color: Color};
export type MarkerChoice = {shape: Shape; color: Color};

export function ambiguousDestination(
  current: {id: string; name: string; marker?: Marker},
  projects: {id: string; name: string}[],
) {
  const key = (name: string) => name.trim().replace(/\s+/g, ' ').normalize().toLocaleLowerCase();
  const name = key(current.name);
  return projects.some((item) => item.id !== current.id && key(item.name) === name)
    ? current.marker
    : undefined;
}

export function useMarkerDescription() {
  const {t} = useTranslation();
  return (marker?: Marker) =>
    marker &&
    t('workspace.marker.description', {
      color: t(`workspace.marker.${marker.color}`),
      shapes: formatList(marker.shapes.map((shape) => t(`workspace.marker.${shape}`))),
    });
}

export function CharacterMarker({id, marker}: {id?: string; marker?: Marker}) {
  const describe = useMarkerDescription();
  if (!marker) return null;
  const description = describe(marker);
  return (
    <span
      id={id}
      className="character-marker"
      data-color={marker.color}
      role="img"
      aria-label={description}
      title={description}
    >
      {marker.shapes.map((shape, index) => {
        const Symbol = symbols[shape];
        return (
          <Symbol
            key={index}
            aria-hidden="true"
            fill="currentColor"
            strokeWidth={shape === 'cross' ? 5 : 1.5}
          />
        );
      })}
    </span>
  );
}

export function MarkerPicker({
  marker,
  disabled,
  onSave,
  onCancel,
}: {
  marker: Marker;
  disabled: boolean;
  onSave: (choice: MarkerChoice) => void;
  onCancel: () => void;
}) {
  const {t} = useTranslation();
  const [shape, setShape] = useState(marker.shapes[0]);
  const [color, setColor] = useState(marker.color);
  return (
    <form
      className="marker-picker"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({shape, color});
      }}
    >
      <fieldset disabled={disabled}>
        <legend>{t('workspace.marker.shape')}</legend>
        <div className="actions">
          {(Object.keys(symbols) as Shape[]).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={shape === item}
              aria-label={t(`workspace.marker.${item}`)}
              title={t(`workspace.marker.${item}`)}
              onClick={() => setShape(item)}
            >
              <CharacterMarker marker={{shapes: [item], color}} />
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>{t('workspace.marker.color')}</legend>
        <div className="actions">
          {colors.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={color === item}
              onClick={() => setColor(item)}
            >
              <span aria-hidden="true">
                <CharacterMarker marker={{shapes: [shape], color: item}} />
              </span>
              {t(`workspace.marker.${item}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <p className="muted">{t('workspace.marker.help')}</p>
      <div className="form-actions">
        <button type="button" disabled={disabled} onClick={onCancel}>
          {t('workspace.cancel')}
        </button>
        <button className="primary" disabled={disabled}>
          {t('workspace.marker.save')}
        </button>
      </div>
    </form>
  );
}
