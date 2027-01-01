import type {TFunction} from 'i18next';

export const presetKeys: Record<string, string> = {
  Pose: 'workspace.presets.pose',
  Expression: 'workspace.presets.expression',
  Equipment: 'workspace.presets.equipment',
  Transformation: 'workspace.presets.transformation',
  Portrait: 'workspace.presets.portrait',
  'Framed token': 'workspace.presets.framedToken',
  'Top-down token': 'workspace.presets.topDownToken',
  Miniature: 'workspace.presets.miniature',
};
export const referenceKeys = {
  source: {
    title: 'workspace.references.source.title',
    help: 'workspace.references.source.help',
    action: 'workspace.references.source.action',
    replace: 'workspace.references.source.replace',
  },
  character: {
    title: 'workspace.references.character.title',
    help: 'workspace.references.character.help',
    action: 'workspace.references.character.action',
    replace: 'workspace.references.character.replace',
  },
  style: {
    title: 'workspace.references.style.title',
    help: 'workspace.references.style.help',
    action: 'workspace.references.style.action',
    replace: 'workspace.references.style.replace',
  },
  composition: {
    title: 'workspace.references.composition.title',
    help: 'workspace.references.composition.help',
    action: 'workspace.references.composition.action',
    replace: 'workspace.references.composition.replace',
  },
};
export const referenceRoleKeys = {
  source: 'generationDetails.referenceSourceRole',
  character: 'generationDetails.referenceCharacterRole',
  style: 'generationDetails.referenceStyleRole',
  composition: 'generationDetails.referenceCompositionRole',
};
export const referenceHelpKeys = {
  source: 'generationDetails.referenceSourceHelp',
  character: 'generationDetails.referenceCharacterHelp',
  style: 'generationDetails.referenceStyleHelp',
  composition: 'generationDetails.referenceCompositionHelp',
};
export const workflowRoleKeys: Record<string, string> = {
  prompt: 'workspace.workflowEditor.roles.prompt',
  source: 'workspace.workflowEditor.roles.source',
  character1: 'workspace.workflowEditor.roles.character1',
  character2: 'workspace.workflowEditor.roles.character2',
  character3: 'workspace.workflowEditor.roles.character3',
  style: 'workspace.workflowEditor.roles.style',
  composition: 'workspace.workflowEditor.roles.composition',
};
export const parameterTypeKeys: Record<string, string> = Object.assign(Object.create(null), {
  integer: 'workspace.parameterTypes.integer',
  number: 'workspace.parameterTypes.number',
  string: 'workspace.parameterTypes.string',
  boolean: 'workspace.parameterTypes.boolean',
  enum: 'workspace.parameterTypes.enum',
});
export function parameterLabel(t: TFunction, parameter: string, type = 'string') {
  if (
    [
      'n',
      'size',
      'quality',
      'background',
      'complexity',
      'output_format',
      'output_compression',
      'width',
      'height',
      'steps',
      'guidance',
      'seed',
    ].includes(parameter)
  )
    return t('workspace.imageFields.' + parameter);
  if (parameter === 'aspect_ratio') return t('workspace.aspectRatio');
  if (parameter === 'image_size') return t('workspace.imageSize');
  return t('workspace.parameterLabel', {
    parameter,
    type: parameterTypeKeys[type] ? t(parameterTypeKeys[type]) : type,
  });
}
export const parameterDescriptionKeys: Record<string, string> = {
  'Number of images to generate (Character Forge limits this to 4).':
    'workspace.parameterDescriptions.imageCountLimited',
  'Number of images to generate.': 'workspace.parameterDescriptions.imageCount',
  'auto or dimensions in multiples of 16 with an aspect ratio between 1:3 and 3:1.':
    'workspace.parameterDescriptions.dimensionsFlexible',
  'Requested image dimensions.': 'workspace.parameterDescriptions.dimensions',
  'Rendering detail.': 'workspace.parameterDescriptions.renderingDetail',
  'Image generation quality.': 'workspace.parameterDescriptions.generationQuality',
  'How much the model plans before rendering.': 'workspace.parameterDescriptions.complexity',
  'Requested background treatment.': 'workspace.parameterDescriptions.background',
  "Output format supported by Character Forge's image pipeline.":
    'workspace.parameterDescriptions.outputFormat',
  'Compression level; only applicable to JPEG and WebP output.':
    'workspace.parameterDescriptions.compression',
  'Leave blank to use a new random seed for each new run.':
    'workspace.parameterDescriptions.randomSeed',
};
export const parameterEnumKeys: Record<string, Record<string, string>> = {
  quality: {
    auto: 'workspace.parameterEnums.auto',
    low: 'workspace.parameterEnums.low',
    medium: 'workspace.parameterEnums.medium',
    high: 'workspace.parameterEnums.high',
    xhigh: 'workspace.parameterEnums.xhigh',
    max: 'workspace.parameterEnums.max',
  },
  complexity: {
    low: 'workspace.parameterEnums.low',
    medium: 'workspace.parameterEnums.medium',
    high: 'workspace.parameterEnums.high',
  },
  background: {
    auto: 'workspace.parameterEnums.auto',
    transparent: 'workspace.parameterEnums.transparent',
    opaque: 'workspace.parameterEnums.opaque',
  },
  output_format: {
    png: 'workspace.parameterEnums.png',
    jpeg: 'workspace.parameterEnums.jpeg',
    webp: 'workspace.parameterEnums.webp',
  },
  size: {
    auto: 'workspace.parameterEnums.auto',
    '1024x1024': 'workspace.parameterEnums.square',
    '1536x1024': 'workspace.parameterEnums.landscape',
    '1024x1536': 'workspace.parameterEnums.portrait',
  },
};
export const statusKeys: Record<string, string> = {
  queued: 'workspace.statuses.queued',
  running: 'workspace.statuses.running',
  waiting: 'workspace.statuses.waiting',
  blocked: 'workspace.statuses.blocked',
  completed: 'workspace.statuses.completed',
  failed: 'workspace.statuses.failed',
  cancelled: 'workspace.statuses.cancelled',
  interrupted: 'workspace.statuses.interrupted',
};
export function catalogKey(keys: Record<string, string>, value: string) {
  return Object.prototype.hasOwnProperty.call(keys, value) ? keys[value] : undefined;
}

export function parameterEnumLabel(t: TFunction, parameter: string, value: unknown) {
  const label = String(value);
  const values = Object.prototype.hasOwnProperty.call(parameterEnumKeys, parameter)
    ? parameterEnumKeys[parameter]
    : undefined;
  const key = values ? catalogKey(values, label) : undefined;
  return key ? t(key) : label;
}
