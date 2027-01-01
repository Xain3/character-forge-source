// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {WorkflowEditor} from './WorkflowEditor';
import '../../i18n/i18n';

const preset = {
  id: 'flux1-schnell',
  name: 'FLUX.1 schnell',
  license: 'Apache-2.0',
  files: ['diffusion_models/flux1-schnell.safetensors'],
  graph: {
    '1': {class_type: 'CLIPTextEncode', inputs: {text: ''}},
    '2': {class_type: 'KSampler', inputs: {seed: 0}},
    '3': {class_type: 'SaveImage', inputs: {images: ['2', 0]}},
  },
  mappings: {prompt: ['1', 'text'], 'param:seed': ['2', 'seed']},
  outputs: ['3'],
  parameters: {seed: {type: 'integer', randomize: true}},
};

const stubPresets = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify([preset]))),
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('fills the importer from a bundled preset and saves its parameter definitions', async () => {
  stubPresets();
  const onSave = vi.fn();
  render(<WorkflowEditor onSave={onSave} busy={false} />);

  fireEvent.change(await screen.findByLabelText('Bundled preset'), {
    target: {value: preset.id},
  });

  expect(screen.getByText('Model license: Apache-2.0')).toBeInTheDocument();
  expect(screen.getByLabelText('Choose workflow JSON')).not.toBeRequired();
  fireEvent.click(screen.getByRole('button', {name: 'Save workflow'}));
  expect(onSave).toHaveBeenCalledWith({
    name: preset.name,
    graph: preset.graph,
    mappings: preset.mappings,
    outputs: preset.outputs,
    parameters: preset.parameters,
  });
});

it('drops preset mappings when a workflow file replaces the preset', async () => {
  stubPresets();
  render(<WorkflowEditor onSave={vi.fn()} busy={false} />);
  fireEvent.change(await screen.findByLabelText('Bundled preset'), {
    target: {value: preset.id},
  });

  const file = new File([''], 'workflow.json');
  file.text = async () => JSON.stringify({'9': {class_type: 'Own', inputs: {text: ''}}});
  fireEvent.change(screen.getByLabelText('Choose workflow JSON'), {target: {files: [file]}});

  await waitFor(() => expect(screen.queryByText('Model license: Apache-2.0')).toBeNull());
  expect(screen.getByLabelText('prompt')).toHaveValue('');
  expect(screen.getByRole('button', {name: 'Save workflow'})).toBeDisabled();
});
