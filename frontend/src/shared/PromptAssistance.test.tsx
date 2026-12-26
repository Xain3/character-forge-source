// @vitest-environment jsdom
import React, {useState} from 'react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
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
  click('Get suggestion');
  expect(screen.getByRole('status')).toBeVisible();
  await screen.findByDisplayValue('A lighthouse');
  expect(request).toHaveBeenCalledWith(
    '/api/prompt-suggestion',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({prompt: '  ', instructions: '', kind: 'image'}),
    }),
  );
  expect(card).toHaveValue('  ');
  click('Accept prompt');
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
  click('Get suggestion');
  expect(await screen.findByRole('alert')).toHaveTextContent('errors.requestFailed');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    prompt: 'Solo el cielo',
    instructions: 'Azul',
    kind: 'edit',
  });
  request.mockResolvedValueOnce(Response.json({prompt: 'Solo el cielo azul'}));
  click('Get suggestion');
  await screen.findByDisplayValue('Solo el cielo azul');
  click('Cancel');
  expect(screen.getByDisplayValue('Solo el cielo')).toBeVisible();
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
  click('Get suggestion');
  click('Cancel');
  click('Improve prompt');
  await act(async () => finish(Response.json({prompt: 'Late result'})));
  expect(screen.queryByDisplayValue('Late result')).toBeNull();
  expect(screen.queryByText('Accept prompt')).toBeNull();
});

it('keeps oversized drafts local without limiting ordinary editing', () => {
  render(<Fields />);
  const draft = 'a'.repeat(20001);
  fireEvent.change(screen.getByLabelText('Edit'), {target: {value: draft}});
  click('Improve prompt');
  click('Get suggestion');
  expect(screen.getByRole('alert')).toHaveTextContent('Shorten the prompt');
  expect(request).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Edit')).toHaveValue(draft);
});
