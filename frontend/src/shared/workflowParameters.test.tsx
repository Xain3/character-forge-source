// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it} from 'vitest';
import {cleanup, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ImageRequest} from './ImageRequest';
import {incompatibleParameters} from './modelParameters';
import '../i18n/i18n';

afterEach(cleanup);

const schema = {
  n: {type: 'integer', minimum: 1, maximum: 4, default: 1},
  width: {type: 'enum', values: [768, 1024], default: 1024},
  height: {type: 'enum', values: [768, 1024], default: 1024},
  steps: {type: 'integer', minimum: 1, maximum: 8, default: 4},
  legacy: {target: ['1', 'legacy']},
};

it('summarizes a workflow request from card settings and declared defaults', () => {
  render(<ImageRequest provider="comfyui" parameters={{n: 2, width: 768}} schema={schema} />);
  expect(screen.getByText('2 images · 768x1024 · 4 steps')).toBeVisible();
});

it('flags unmapped and out-of-range workflow settings like hosted provider settings', () => {
  expect(
    incompatibleParameters('comfyui', schema, {
      width: 1000,
      steps: 20,
      guidance: 3.5,
      n: 4,
      legacy: 'anything',
    }),
  ).toEqual(['width', 'steps', 'guidance']);
});
