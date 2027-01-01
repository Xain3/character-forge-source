// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ModelContext} from '../../shared/modelChoices';
import {GalleryRevision} from './GalleryRevision';
import {GenerationControls} from './GenerationControls';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const context = {
  settings: {},
  developerMode: false,
  providers: [{id: 'openai', name: 'OpenAI', configured: true, operations: {}}],
};
const options = {
  provider: 'OpenAI',
  provider_id: 'openai',
  label: 'Portrait',
  roles: ['source'],
  parameters: {},
  reason: null,
  choices: [],
  review_version: 'first',
};

it('refreshes a stale upload review without losing instructions or resubmitting', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(options))
    .mockResolvedValueOnce(
      Response.json({...options, label: 'New model', review_version: 'second'}),
    );
  vi.stubGlobal('fetch', request);
  const onEdit = vi
    .fn()
    .mockRejectedValueOnce(new Error('Review again'))
    .mockResolvedValueOnce(undefined);
  render(
    <ModelContext.Provider value={context}>
      <GenerationControls
        title="Portrait"
        runs={[
          {
            id: 'r',
            card_id: 'c',
            origin: 'upload',
            outputs: ['a'],
            status: 'completed',
            message: '',
          },
        ]}
        imageId="a"
        busy={false}
        onEdit={onEdit}
      />
    </ModelContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Edit image'}));
  await screen.findByText('OpenAI · Portrait');
  expect(screen.getByRole('link', {name: 'OpenAI API pricing'})).toBeVisible();
  fireEvent.change(screen.getByLabelText('Edit instructions'), {target: {value: 'Blue'}});
  const apply = screen.getByRole('button', {name: 'Apply edit'});
  fireEvent.click(apply);
  expect(onEdit).toHaveBeenCalledWith('r', 'a', 'Blue', {review_version: 'first'});
  await screen.findByText('OpenAI · New model');
  expect(screen.getByLabelText('Edit instructions')).toHaveValue('Blue');
  expect(onEdit).toHaveBeenCalledTimes(1);
  fireEvent.click(apply);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(onEdit).toHaveBeenLastCalledWith('r', 'a', 'Blue', {review_version: 'second'});
});

it('sends the selected gallery replacement version and clears it after a failed submit', async () => {
  const target = {provider: 'comfyui', model: 'workflow'};
  const review = {
    ...options,
    reason: 'Missing model',
    review_version: null,
    choices: [{target, provider: 'Local', label: 'Edit', parameters: {}, review_version: 'local'}],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async () => Response.json(review)),
  );
  const submit = vi.fn().mockResolvedValue(false);
  render(
    <ModelContext.Provider value={context}>
      <GalleryRevision run="r" submit={submit} />
    </ModelContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText('Revision feedback'), {target: {value: 'Blue'}});
  const choose = await screen.findByRole('combobox');
  fireEvent.change(choose, {target: {value: JSON.stringify(['comfyui', 'workflow'])}});
  expect(screen.queryByRole('link', {name: /API pricing/})).toBeNull();
  const apply = screen.getByRole('button', {name: 'Generate revision'});
  fireEvent.click(apply);
  expect(submit).toHaveBeenCalledWith('Blue', {replacement: target, review_version: 'local'});
  await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue(''));
  expect(apply).toBeDisabled();
  expect(screen.getByLabelText('Revision feedback')).toHaveValue('Blue');
});

it('shows the destination of a custom editing model before submission', async () => {
  const custom = {
    id: 'custom-1',
    name: 'Workstation',
    custom: true,
    endpoint_label: 'http://127.0.0.1:1234',
    configured: true,
    operations: {},
  };
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        ...options,
        provider: 'Workstation',
        provider_id: 'custom-1',
        label: 'retoucher',
      }),
    ),
  );
  render(
    <ModelContext.Provider value={{...context, providers: [custom]}}>
      <GalleryRevision run="r" submit={vi.fn()} />
    </ModelContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText('Revision feedback'), {target: {value: 'Blue'}});
  expect(await screen.findByText('Workstation (http://127.0.0.1:1234) · retoucher')).toBeVisible();
});
