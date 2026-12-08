import React, {useLayoutEffect, useRef} from 'react';
import '../styles/fit-select.css';

/** Keep the selected label visible while retaining a native select and menu. */
export function FitSelect({children, ...props}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const select = useRef<HTMLSelectElement>(null),
    baseSize = useRef<number | null>(null);
  useLayoutEffect(() => {
    const element = select.current;
    if (!element) return;
    const initialStyle = getComputedStyle(element);
    if (baseSize.current === null) baseSize.current = parseFloat(initialStyle.fontSize);
    const measure = document.createElement('span');
    Object.assign(measure.style, {
      position: 'fixed',
      left: '-10000px',
      visibility: 'hidden',
      whiteSpace: 'pre',
    });
    document.body.appendChild(measure);
    let active = true,
      frame = 0;
    const fit = () => {
      if (!active) return;
      const style = getComputedStyle(element),
        size = baseSize.current!;
      const available =
        element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2;
      if (available <= 0 || !size) return;
      Object.assign(measure.style, {
        fontFamily: style.fontFamily,
        fontSize: `${size}px`,
        fontWeight: style.fontWeight,
        fontStyle: style.fontStyle,
        fontStretch: style.fontStretch,
        fontVariant: style.fontVariant,
        fontFeatureSettings: style.fontFeatureSettings,
        letterSpacing: style.letterSpacing,
        textTransform: style.textTransform,
      });
      measure.textContent = element.selectedOptions[0]?.label || '';
      const width = measure.getBoundingClientRect().width;
      const fitted =
        width > available ? Math.floor(((size * available) / width) * 100) / 100 : size;
      const fontSize = `${Math.max(1, fitted)}px`;
      if (element.style.fontSize !== fontSize) element.style.fontSize = fontSize;
      element.style.setProperty('--fit-select-option-size', `${size}px`);
    };
    fit();
    const scheduleFit = () => {
      if (!active) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleFit);
    observer?.observe(element);
    window.addEventListener('resize', scheduleFit);
    void document.fonts?.ready.then(scheduleFit);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleFit);
      measure.remove();
    };
  }, [props.value, children]);
  return (
    <select
      {...props}
      className={['fit-select', props.className].filter(Boolean).join(' ')}
      ref={select}
    >
      {children}
    </select>
  );
}
