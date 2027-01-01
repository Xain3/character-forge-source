// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ImageParameters} from './ImageParameters';
import {typedParameters} from '../../shared/modelParameters';
import '../../i18n/i18n';

afterEach(cleanup);

it('keeps numeric choices numeric and hides untyped workflow mappings', () => {
  const update = vi.fn();
  render(
    <ImageParameters
      schema={typedParameters({
        width: {type: 'enum', values: [768, 1024], default: 1024},
        legacy: {target: ['1', 'legacy']},
      })}
      parameters={{}}
      knownModel
      updateCardParameter={update}
    />,
  );

  expect(screen.getAllByRole('combobox')).toHaveLength(1);
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), {target: {value: '768'}});
  expect(update).toHaveBeenCalledWith('width', 768);
});
