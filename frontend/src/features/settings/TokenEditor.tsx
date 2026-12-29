import {RadioChoices} from '../../shared/RadioChoices';
import {useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Upload, X} from '../../shared/icons';
import {formatNumber} from '../../i18n/i18n';
import {file} from '../../shared/api';
import type {Asset} from '../../workspace/workspaceTypes';
import '../../styles/token-editor.css';

export function TokenEditor({
  asset,
  frames,
  close,
  save,
  uploadFrame,
}: {
  asset: Asset;
  frames: Asset[];
  close: () => void;
  save: (b: unknown) => void;
  uploadFrame: (f: File) => void;
}) {
  const {t} = useTranslation();
  const [zoom, setZoom] = useState(1),
    [x, setX] = useState(0.5),
    [y, setY] = useState(0.5),
    [circular, setCircular] = useState(true),
    [color, setColor] = useState('#d1a755'),
    [width, setWidth] = useState(12),
    [size, setSize] = useState(512),
    [format, setFormat] = useState('png'),
    [frame, setFrame] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const image = new window.Image();
    image.onload = () => {
      if (!live) return;
      const ctx = canvas.current!.getContext('2d')!;
      ctx.clearRect(0, 0, 512, 512);
      ctx.save();
      if (circular) {
        ctx.beginPath();
        ctx.arc(256, 256, 256, 0, Math.PI * 2);
        ctx.clip();
      }
      const side = Math.min(image.width, image.height) / zoom;
      ctx.drawImage(
        image,
        (image.width - side) * x,
        (image.height - side) * y,
        side,
        side,
        0,
        0,
        512,
        512,
      );
      ctx.restore();
      if (width) {
        ctx.strokeStyle = color;
        ctx.lineWidth = (width * 512) / size;
        const w = ctx.lineWidth;
        if (circular) {
          ctx.beginPath();
          ctx.arc(256, 256, 256 - w, 0, Math.PI * 2);
          ctx.stroke();
        } else ctx.strokeRect(w / 2, w / 2, 512 - w, 512 - w);
      }
      if (frame) {
        const f = new window.Image();
        f.onload = () => {
          if (live) ctx.drawImage(f, 0, 0, 512, 512);
        };
        f.src = file(frame);
      }
    };
    image.src = file(asset.id);
    return () => {
      live = false;
    };
  }, [asset.id, zoom, x, y, circular, color, width, size, frame]);
  return (
    <div className="overlay">
      <section
        className="modal wide"
        role="dialog"
        aria-modal="true"
        aria-label={t('workspace.tokenTools')}
      >
        <div className="modal-heading">
          <h2>{t('workspace.token.heading')}</h2>
          <button className="icon" aria-label={t('workspace.token.close')} onClick={close}>
            <X />
          </button>
        </div>
        <div className="token-layout">
          <canvas
            className="token-preview"
            aria-label={t('workspace.token.preview', {name: asset.name})}
            width={512}
            height={512}
            ref={canvas}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save({
                zoom,
                x,
                y,
                circular,
                frame_color: color,
                frame_width: width,
                size,
                format,
                frame_id: frame || null,
              });
            }}
          >
            {(
              [
                ['workspace.token.zoom', zoom, 1, 5, setZoom],
                ['workspace.token.horizontalPosition', x, 0, 1, setX],
                ['workspace.token.verticalPosition', y, 0, 1, setY],
              ] as const
            ).map(([label, value, min, max, set]) => (
              <label key={label}>
                {t(label)}
                <input
                  type="range"
                  min={min}
                  max={max}
                  step="0.01"
                  value={value}
                  onChange={(e) => set(Number(e.target.value))}
                />
              </label>
            ))}
            <label className="inline">
              <input
                type="checkbox"
                checked={circular}
                onChange={(e) => setCircular(e.target.checked)}
              />
              {t('workspace.token.circularMask')}
            </label>
            <div className="two-col">
              <label>
                {t('workspace.token.frameColor')}
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
              </label>
              <label>
                {t('workspace.token.frameWidth')}
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                />
              </label>
            </div>
            <label>
              {t('workspace.token.customFrame')}
              <select value={frame} onChange={(e) => setFrame(e.target.value)}>
                <option value="">{t('workspace.token.none')}</option>
                {frames.map((f) => (
                  <option value={f.id} key={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="upload">
              <Upload size={15} />
              {t('workspace.token.uploadFrame')}
              <input
                aria-label={t('workspace.token.uploadFrame')}
                type="file"
                accept="image/png,image/webp"
                onChange={(e) => {
                  if (e.target.files?.[0]) uploadFrame(e.target.files[0]);
                }}
              />
            </label>
            <div className="two-col">
              <label>
                {t('workspace.token.size')}
                <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
                  {[256, 512, 1024, 2048].map((s) => (
                    <option key={s} value={s}>
                      {formatNumber(s, {useGrouping: false})}
                    </option>
                  ))}
                </select>
              </label>
              <RadioChoices
                legend={t('workspace.token.format')}
                value={format}
                onChange={setFormat}
                options={[
                  {value: 'png', label: t('workspace.parameterEnums.tokenPng')},
                  {value: 'webp', label: t('workspace.parameterEnums.tokenWebp')},
                ]}
              />
            </div>
            <p className="muted">{t('workspace.token.transparencyHelp')}</p>
            <button className="primary">{t('workspace.token.save')}</button>
          </form>
        </div>
      </section>
    </div>
  );
}
