import {expect, it} from 'vitest';
import {imageCost} from './imageCost';

it('compares Google resolutions, including inherited defaults, without guessing unknown sizes', () => {
  const provider = 'google';
  const schema = {
    image_size: {type: 'enum', values: ['512', '1K', '2K', '4K', '8K'], default: '1K'},
  };
  const cost = (parameters: Record<string, unknown>) => imageCost({provider, parameters, schema});
  expect(cost({})).toBe('standard');
  expect(cost({image_size: '512'})).toBe('lower');
  expect(cost({image_size: '2K'})).toBe('higher');
  expect(cost({image_size: '8K'})).toBe('veryHigh');
  expect(cost({image_size: '9K'})).toBeUndefined();
  expect(imageCost({provider, parameters: {}, schema: {aspect_ratio: {}}})).toBe('fixed');
  expect(
    imageCost({provider, parameters: {image_size: '8K'}, schema: {aspect_ratio: {}}}),
  ).toBeUndefined();
});

it('scales with OpenAI count, dimensions and quality while leaving automatic options uncertain', () => {
  const cost = (patch: Record<string, unknown>) =>
    imageCost({
      provider: 'openai',
      parameters: {n: 1, size: '1024x1024', quality: 'medium', ...patch},
    });
  expect(cost({})).toBe('standard');
  expect(cost({quality: 'low'})).toBe('lower');
  expect(cost({quality: 'high'})).toBe('higher');
  expect(cost({n: 2})).toBe('higher');
  expect(cost({size: '1024x1536'})).toBe('higher');
  expect(cost({n: 3, quality: 'high'})).toBe('veryHigh');
  expect(cost({size: 'auto'})).toBe('variable');
  expect(cost({quality: 'auto', n: 3})).toBe('variableBatch');
  expect(cost({n: 0})).toBeUndefined();
  expect(imageCost({provider: 'comfyui', parameters: {}})).toBeUndefined();
});
