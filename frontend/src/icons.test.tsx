// @vitest-environment jsdom
import React from 'react';
import '@testing-library/jest-dom/vitest';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it} from 'vitest';
import {AddGlyph, CloseGlyph, DragGlyph, Folder, MoveDownGlyph, MoveUpGlyph} from './icons';

afterEach(cleanup);

describe('application icons', () => {
  it('passes sizing, styling and accessibility props through to the default icon', () => {
    const {container} = render(
      <Folder size={17} className="example" aria-hidden="true" strokeWidth={3} />,
    );
    const icon = container.querySelector('svg');
    expect(icon).toHaveAttribute('width', '17');
    expect(icon).toHaveAttribute('height', '17');
    expect(icon).toHaveAttribute('stroke-width', '3');
    expect(icon).toHaveClass('example');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps glyphs decorative while their controls retain accessible names', () => {
    render(
      <>
        <button aria-label="Close">
          <CloseGlyph />
        </button>
        <button aria-label="Drag">
          <DragGlyph />
        </button>
        <button aria-label="Move up">
          <MoveUpGlyph />
        </button>
        <button aria-label="Move down">
          <MoveDownGlyph />
        </button>
        <button aria-label="Add card">
          <AddGlyph />
        </button>
      </>,
    );
    for (const name of ['Close', 'Drag', 'Move up', 'Move down', 'Add card']) {
      expect(screen.getByRole('button', {name}).firstElementChild).toHaveAttribute(
        'aria-hidden',
        'true',
      );
    }
  });
});
