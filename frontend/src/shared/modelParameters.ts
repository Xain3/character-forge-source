import {validSize} from './SizeControl';
import type {ModelInfo} from '../workspace/workspaceTypes';

export function parseParameters(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// Workflow schemas list every mapped parameter; untyped mappings accept any value.
export function incompatibleParameters(
  provider: string,
  schema: ModelInfo['parameters'] | undefined,
  parameters: Record<string, unknown>,
) {
  if (!schema || !['google', 'openai', 'comfyui'].includes(provider)) return [];
  return Object.keys(parameters).filter((key) => {
    if (provider === 'google' && !['aspect_ratio', 'image_size'].includes(key)) return true;
    if (provider === 'openai' && ['model', 'prompt', 'image', 'image[]'].includes(key)) return true;
    if (!Object.hasOwn(schema, key)) return true;
    const field = schema[key];
    const value = parameters[key];
    if (field.requires && !field.requires.values.includes(parameters[field.requires.parameter]))
      return true;
    if (field.type === 'enum') return !field.values?.includes(value);
    if (field.type === 'integer' || field.type === 'number')
      return (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        (field.type === 'integer' && !Number.isInteger(value)) ||
        value < (field.minimum ?? -Infinity) ||
        value > (field.maximum ?? Infinity)
      );
    if (field.type === 'boolean') return typeof value !== 'boolean';
    if (field.type === 'string')
      return field.format === 'image_size' ? !validSize(value, field) : typeof value !== 'string';
    return false;
  });
}

/** Workflow parameters with a declared type can be edited with card controls. */
export function typedParameters(schema: ModelInfo['parameters'] = {}): ModelInfo['parameters'] {
  return Object.fromEntries(Object.entries(schema).filter(([, definition]) => definition.type));
}
