import {expect, it} from 'vitest';
import {cardsToGenerate, cardTarget} from './cardTarget';
import {referencePolicy} from '../assets/referenceCapacity';
import type {Card, ProviderInfo} from '../../workspace/workspaceTypes';

const card: Card = {
  id: 'child',
  title: 'Portrait',
  provider: 'openai',
  prompt: 'Winter',
  parameters: {},
  parent_id: 'parent',
  workflow_id: null,
};
const image = {id: 'image', role: 'style', name: 'Style', path: 'image.png'};
const provider: ProviderInfo = {
  id: 'openai',
  name: 'OpenAI',
  configured: true,
  operations: {},
  default_model: 'base',
  model: 'previous',
  models: [
    {
      id: 'base',
      label: 'Portrait',
      catalogued: true,
      parameters: {},
      capabilities: {image_editing: false},
    },
    {
      id: 'previous',
      label: 'Editor',
      alias: 'Favorite',
      active: false,
      catalogued: true,
      parameters: {},
      capabilities: {image_editing: true, max_reference_images: 1},
    },
  ],
};

it('uses the reset default for both reference capacity and generation', () => {
  const settings = {openai_model: null};
  expect(
    referencePolicy([card], settings, [provider], []).supportedReferenceRolesForCard(card.id),
  ).toEqual([]);
  expect(cardTarget(card, settings, [provider], []).conflict).toBeUndefined();
  expect(cardTarget(card, settings, [provider], [image]).conflict).toBe(
    'workspace.modelSelection.incompatible',
  );
  expect(cardTarget(card, settings, [provider], [], true).conflict).toBe(
    'workspace.modelSelection.incompatible',
  );
});

it('preserves explicit hidden models, enforces input totals and blocks unavailable providers', () => {
  const override = {...card, model_override: 'previous'};
  expect(cardTarget(override, {}, [provider], [image])).toMatchObject({
    name: 'OpenAI · Favorite',
    hidden: true,
    conflict: undefined,
  });
  expect(cardTarget(override, {}, [provider], [image], true).conflict).toBe(
    'workspace.modelSelection.incompatible',
  );
  expect(cardTarget(override, {}, [{...provider, configured: false}], []).conflict).toBe(
    'workspace.modelSelection.configure',
  );
  expect(cardTarget({...override, provider: 'removed'}, {}, [provider], []).conflict).toBe(
    'workspace.modelSelection.replace',
  );
});

it('requires all and only the mapped roles and never replaces an unavailable workflow', () => {
  const local = {...card, provider: 'comfyui'};
  const settings = {comfyui_workflow: 'edit'};
  const workflows = [
    {
      id: 'comfyui',
      name: 'ComfyUI',
      configured: true,
      operations: {},
      workflows: [
        {
          id: 'edit',
          label: 'Local',
          catalogued: true,
          parameters: {},
          capabilities: {reference_roles: ['source', 'style'], image_editing: true},
        },
      ],
    },
  ];
  expect(cardTarget(local, settings, workflows, [image], true).conflict).toBeUndefined();
  expect(cardTarget(local, settings, workflows, [image]).conflict).toBe(
    'workspace.modelSelection.mappings',
  );
  expect(
    cardTarget({...local, workflow_id: 'removed'}, settings, workflows, [image], true).conflict,
  ).toBe('workspace.modelSelection.replace');
});

it('stops pipeline checks at a reused output and includes ancestors if that output was deleted', () => {
  const parent = {...card, id: 'parent', parent_id: 'root'};
  const root = {...card, id: 'root', parent_id: null};
  const run = {
    id: 'r',
    card_id: 'parent',
    title: 'Result',
    status: 'completed',
    message: '',
    outputs: [image.id],
    selected: image.id,
    snapshot: {},
  };
  const project = {cards: [root, parent, card], runs: [run], assets: [image]};
  expect(cardsToGenerate(project, [card.id], true, true)).toEqual([card]);
  expect(cardsToGenerate({...project, assets: []}, [card.id], true, true)).toEqual(project.cards);
  expect(cardsToGenerate(project, [card.id], true, false)).toEqual(project.cards);
});

it('checks Google parameters and counts the dependent source against the chosen model', () => {
  const google = {
    ...provider,
    id: 'google',
    name: 'Google',
    models: [
      {
        id: 'lite',
        label: 'Nano Banana 2 Lite',
        catalogued: true,
        parameters: {aspect_ratio: {type: 'enum', values: ['auto', '3:4']}},
        capabilities: {image_editing: true, max_reference_images: 1},
      },
    ],
  };
  const settings = {google_model: 'lite', openai_model: 'other'};
  const child = {...card, provider: 'google', parameters: {aspect_ratio: '3:4'}};
  const providers = [provider, google];
  const refs = referencePolicy([child], settings, providers, []);
  expect(refs.totalLimitForCard(child.id)).toBe(1);
  expect(refs.supportedReferenceRolesForCard(child.id)).toContain('style');
  expect(cardTarget(child, settings, providers, [image]).conflict).toBeUndefined();
  expect(cardTarget(child, settings, providers, [image], true).conflict).toBe(
    'workspace.modelSelection.incompatible',
  );
  expect(
    cardTarget({...child, parameters: {image_size: '8K'}}, settings, providers, []).conflict,
  ).toBe('workspace.modelSelection.parameters');
});

it('checks OpenAI ranges, sizes and conditional settings without applying Google rules', () => {
  const parameters = {
    n: {type: 'integer', minimum: 1, maximum: 4},
    prompt: {type: 'string'},
    size: {type: 'string', format: 'image_size'},
    quality: {type: 'enum', values: ['high', 'auto']},
    output_format: {type: 'enum', values: ['png', 'webp']},
    output_compression: {type: 'integer', requires: {parameter: 'output_format', values: ['webp']}},
  };
  const openai = {
    ...provider,
    models: [{...provider.models![0], parameters}],
    custom_model_parameters: parameters,
  };
  const valid = {
    n: 2,
    size: '1536x1024',
    quality: 'high',
    output_format: 'webp',
    output_compression: 80,
  };
  const check = (patch: Record<string, unknown>, model_override?: string) =>
    cardTarget(
      {...card, model_override, parameters: {...valid, ...patch}},
      {google_model: 'lite'},
      [openai],
      [],
    ).conflict;
  expect(check({})).toBeUndefined();
  expect(check({}, 'custom-image')).toBeUndefined();
  for (const patch of [
    {prompt: 'reserved'},
    {n: 5},
    {n: 1.5},
    {n: '2'},
    {size: '1025x1024'},
    {quality: 'invalid'},
    {output_format: 'png'},
    {image_size: '1K'},
  ])
    expect(check(patch)).toBe('workspace.modelSelection.parameters');
});

it('blocks hidden Google defaults but preserves explicit card choices', () => {
  const google = {...provider, id: 'google'};
  const inherited = {...card, provider: 'google'};
  const settings = {google_model: 'previous'};
  expect(cardTarget(inherited, settings, [google], []).conflict).toBe(
    'workspace.modelSelection.replace',
  );
  expect(
    cardTarget({...inherited, model_override: 'previous'}, settings, [google], []).conflict,
  ).toBeUndefined();
});

it('switches custom providers to the editing model and names their endpoint', () => {
  const model = (id: string, editing: boolean) => ({
    id,
    label: id,
    catalogued: true,
    parameters: {},
    capabilities: {text_to_image: !editing, image_editing: editing},
  });
  const custom: ProviderInfo = {
    id: 'custom-one',
    name: 'Lab',
    custom: true,
    endpoint_label: 'http://127.0.0.1:1234',
    configured: true,
    operations: {},
    default_model: 'draw',
    operation_models: {image_generation: 'draw', image_editing: 'edit'},
    models: [model('draw', false), model('edit', true)],
  };
  const own = {...card, provider: 'custom-one'};
  expect(cardTarget(own, {openai_model: 'other'}, [custom], [])).toMatchObject({
    name: 'Lab (http://127.0.0.1:1234) · draw',
    conflict: undefined,
  });
  expect(cardTarget(own, {}, [custom], [image])).toMatchObject({id: 'edit', conflict: undefined});
  expect(
    referencePolicy([own], {openai_model: null}, [custom], []).supportedReferenceRolesForCard(
      own.id,
    ),
  ).toContain('source');

  const generationOnly = {
    ...custom,
    operation_models: {image_generation: 'draw'},
    models: [model('draw', false)],
  };
  expect(cardTarget(own, {}, [generationOnly], [image]).conflict).toBe(
    'workspace.modelSelection.incompatible',
  );
  expect(
    referencePolicy(
      [own],
      {openai_model: null},
      [generationOnly],
      [],
    ).supportedReferenceRolesForCard(own.id),
  ).toEqual([]);
  expect(cardTarget(own, {}, [provider], []).name).toBe('Removed custom provider');
});
