import type {ModelInfo} from '../workspace/workspaceTypes';
import {incompatibleParameters} from './modelParameters';

export type CostInputs = {
  provider: string;
  parameters: Record<string, unknown>;
  schema?: ModelInfo['parameters'];
};

// Compare output settings within one model. These bands are hints, not rate tables.
// Inputs, provider-specific rounding, account discounts and retries aren't included.
export function imageCost({provider, parameters = {}, schema}: CostInputs) {
  if (incompatibleParameters(provider, schema, parameters).length) return;
  if (provider === 'google') {
    const size = parameters.image_size ?? schema?.image_size?.default;
    switch (size) {
      case '512':
        return 'lower';
      case '1K':
        return 'standard';
      case '2K':
      case '4K':
        return 'higher';
      case '8K':
        return 'veryHigh';
      default:
        return size === undefined && schema && !schema.image_size ? 'fixed' : 'variable';
    }
  }
  if (provider !== 'openai') return;
  const {n = 1, size, quality} = parameters;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return;
  const dimensions = typeof size === 'string' && /^(\d+)x(\d+)$/.exec(size);
  const pixels = dimensions ? Number(dimensions[1]) * Number(dimensions[2]) : 0;
  if (
    !pixels ||
    typeof quality !== 'string' ||
    !['low', 'medium', 'high', 'xhigh', 'max'].includes(quality)
  )
    return n > 1 ? 'variableBatch' : 'variable';

  // Start at one medium-quality megapixel. Count extra images, larger output
  // and higher quality separately, without assuming a price per pixel.
  const baseline = 1024 * 1024;
  const detail = quality === 'low' ? -1 : quality === 'medium' ? 0 : quality === 'high' ? 1 : 2;
  const area = pixels > 2 * baseline ? 2 : pixels > baseline ? 1 : pixels < baseline ? -1 : 0;
  const batch = n >= 3 ? 2 : n - 1;
  const level = detail + area + batch;
  if (level < 0) return 'lower';
  if (level === 0) return 'standard';
  return level === 1 ? 'higher' : 'veryHigh';
}
