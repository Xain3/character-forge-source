// @vitest-environment jsdom
import React, {useState} from 'react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ModelContext, choiceKey} from './modelChoices';
import {PromptAssistance} from './PromptAssistance';
import {PromptAction, PromptField} from './PromptField';

function Fields() {
  const [prompt, setPrompt] = useState('  ');
  const [edit, setEdit] = useState('Solo el cielo');
  return (
    <PromptAction.Provider value={PromptAssistance}>
      <PromptField label="Card" value={prompt} onChange={setPrompt} />
      <PromptField label="Edit" kind="edit" value={edit} onChange={setEdit} />
    </PromptAction.Provider>
  );
}

const request = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', request);
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterEach(() => {
  cleanup();
  request.mockReset();
  vi.unstubAllGlobals();
});

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const actions = (field: string) =>
  within(screen.getByRole('group', {name: `Prompt actions for ${field}`}));

it('keeps provider changes in the open draft and retries the same target', async () => {
  const providers = ['openai', 'custom_chat'].map((id, index) => ({
    id,
    name: id,
    configured: true,
    prompt_model: index ? null : 'writer',
    prompt_models: [{id: 'writer', label: 'Writer', image_input: false, availability_reason: null}],
  }));
  const first = {provider: 'custom_chat', model: 'writer'};
  const next = {provider: 'openai', model: 'writer'};
  render(
    <ModelContext.Provider
      value={{settings: {prompt_target: first}, providers, developerMode: false}}
    >
      <Fields />
    </ModelContext.Provider>,
  );
  click('Generate prompt');
  expect(screen.getByLabelText('Writing model')).toHaveValue(choiceKey(first));
  fireEvent.change(screen.getByLabelText('Writing model'), {target: {value: choiceKey(next)}});
  expect(request).not.toHaveBeenCalled();
  request
    .mockResolvedValueOnce(Response.json({prompt: 'First turn'}))
    .mockResolvedValueOnce(Response.json({prompt: 'Next turn'}));
  click('Surprise me');
  await screen.findByDisplayValue('First turn');
  click('Try again');
  await screen.findByDisplayValue('Next turn');
  expect(request.mock.calls.map(([, init]) => JSON.parse(init.body).target)).toEqual([next, next]);
  fireEvent.change(screen.getByLabelText('Writing model'), {target: {value: choiceKey(first)}});
  expect(screen.queryByRole('button', {name: 'Try again'})).toBeNull();
  expect(screen.getByDisplayValue('Next turn')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Writing model'), {target: {value: choiceKey(next)}});
  click('Cancel');
  click('Generate prompt');
  expect(screen.getByLabelText('Writing model')).toHaveValue(choiceKey(first));
});

it('keeps local history without backend assistance', () => {
  render(<PromptField label="Card" value="" onChange={vi.fn()} />);
  expect(screen.queryByRole('button', {name: 'Generate prompt'})).toBeNull();
  expect(actions('Card').getByRole('button', {name: 'Undo'})).toBeDisabled();
});

it('reviews blank generation and updates only the selected field', async () => {
  render(<Fields />);
  const card = screen.getByLabelText('Card');
  request.mockResolvedValueOnce(Response.json({prompt: 'A lighthouse'}));
  click('Generate prompt');
  click('Surprise me');
  expect(screen.getByRole('status')).toBeVisible();
  await screen.findByDisplayValue('A lighthouse');
  expect(request).toHaveBeenCalledWith(
    '/api/prompt-suggestion',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        prompt: '',
        instructions: '',
        kind: 'image',
        operation: 'generate',
        references: [],
      }),
    }),
  );
  expect(card).toHaveValue('  ');
  click('Accept');
  expect(card).toHaveValue('A lighthouse');
  expect(actions('Card').getByRole('button', {name: 'Improve prompt'})).toBeVisible();
  fireEvent.click(actions('Card').getByRole('button', {name: 'Undo'}));
  expect(card).toHaveValue('  ');
  fireEvent.click(actions('Card').getByRole('button', {name: 'Redo'}));
  expect(card).toHaveValue('A lighthouse');
  expect(screen.getByDisplayValue('Solo el cielo')).toBeVisible();
});

it('keeps the original on failure and cancellation and sends steering verbatim', async () => {
  render(<Fields />);
  request.mockResolvedValueOnce(Response.json({detail: 'errors.requestFailed'}, {status: 502}));
  click('Improve prompt');
  fireEvent.change(screen.getByLabelText('Instructions (optional)'), {target: {value: 'Azul'}});
  click('Apply');
  expect(await screen.findByRole('alert')).toHaveTextContent('errors.requestFailed');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    prompt: 'Solo el cielo',
    instructions: 'Azul',
    kind: 'edit',
    operation: 'edit',
    references: [],
  });
  request.mockResolvedValueOnce(Response.json({prompt: 'Solo el cielo azul'}));
  click('Apply');
  await screen.findByDisplayValue('Solo el cielo azul');
  click('Cancel');
  expect(screen.getByLabelText('Edit', {selector: 'textarea'})).toHaveValue('Solo el cielo');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('does not apply a cancelled request to a reopened dialog', async () => {
  let finish!: (value: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      finish = resolve;
    }),
  );
  render(<Fields />);
  click('Improve prompt');
  click('Apply');
  click('Cancel');
  click('Improve prompt');
  await act(async () => finish(Response.json({prompt: 'Late result'})));
  expect(screen.queryByDisplayValue('Late result')).toBeNull();
  expect(screen.getByRole('button', {name: 'Accept'})).toBeDisabled();
});

it('keeps oversized drafts local without limiting ordinary editing', () => {
  render(<Fields />);
  const draft = 'a'.repeat(20001);
  fireEvent.change(screen.getByLabelText('Edit'), {target: {value: draft}});
  click('Improve prompt');
  click('Apply');
  expect(screen.getByRole('alert')).toHaveTextContent('Shorten the prompt');
  expect(request).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Edit', {selector: 'textarea'})).toHaveValue(draft);
});

it('retries the same Add input, then replaces without sending the old draft', async () => {
  render(<Fields />);
  click('Improve prompt');
  const draft = screen.getByLabelText('Working draft');
  fireEvent.change(draft, {target: {value: 'My manual edit'}});
  fireEvent.blur(draft);
  click('Add');
  fireEvent.change(screen.getByLabelText('Instructions (optional)'), {target: {value: 'More'}});
  request.mockResolvedValueOnce(Response.json({prompt: 'My manual edit plus one'}));
  click('Apply');
  await screen.findByDisplayValue('My manual edit plus one');
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    operation: 'add',
    prompt: 'My manual edit',
    instructions: 'More',
  });
  request.mockResolvedValueOnce(Response.json({prompt: 'My manual edit plus two'}));
  click('Try again');
  await screen.findByDisplayValue('My manual edit plus two');
  expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
  fireEvent.click(actions('Working draft').getByRole('button', {name: 'Undo'}));
  expect(draft).toHaveValue('My manual edit plus one');
  click('Replace');
  request.mockResolvedValueOnce(Response.json({prompt: 'New idea'}));
  click('Surprise me');
  await screen.findByDisplayValue('New idea');
  expect(JSON.parse(request.mock.calls[2][1].body)).toMatchObject({
    prompt: '',
    operation: 'replace',
  });
  click('Cancel');
  expect(screen.getByDisplayValue('Solo el cielo')).toBeVisible();
});

it('accepts a manual draft without contacting the provider', () => {
  render(<Fields />);
  click('Generate prompt');
  fireEvent.change(screen.getByLabelText('Working draft'), {target: {value: 'Manual'}});
  click('Accept');
  expect(screen.getByLabelText('Card')).toHaveValue('Manual');
  expect(request).not.toHaveBeenCalled();
});
