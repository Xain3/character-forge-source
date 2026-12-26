// @vitest-environment jsdom
import React, {useState} from 'react';
import {expect, it, vi, afterEach} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {PromptField} from './PromptField';

afterEach(cleanup);
const commit = vi.fn();
function Editor({label}: {label: string}) {
  const [text, setText] = useState('Original');
  return <PromptField label={label} value={text} onChange={setText} onCommit={commit} />;
}
it('groups typing until blur and keeps independent history without a provider', () => {
  render(
    <>
      <Editor label="Card" />
      <Editor label="Edit" />
    </>,
  );
  const card = screen.getByLabelText('Card');
  const history = within(screen.getByRole('group', {name: 'Prompt actions for Card'}));
  const change = (value: string) => fireEvent.change(card, {target: {value}});
  change('A');
  change('AB');
  fireEvent.blur(card);
  change('ABC');
  const click = (name: string) => fireEvent.click(history.getByRole('button', {name}));
  click('Undo');
  expect(card).toHaveValue('AB');
  click('Undo');
  expect(commit).toHaveBeenLastCalledWith('Original');
  click('Redo');
  expect(card).toHaveValue('AB');
  change('New');
  expect(history.getByRole('button', {name: 'Redo'})).toBeDisabled();
  expect(screen.getByLabelText('Edit')).toHaveValue('Original');
});

it('shares keyboard and button history for Ctrl and Command shortcuts', () => {
  render(<Editor label="Prompt" />);
  const field = screen.getByLabelText('Prompt');
  const history = within(screen.getByRole('group', {name: 'Prompt actions for Prompt'}));
  const undo = history.getByRole('button', {name: 'Undo'});
  const redo = history.getByRole('button', {name: 'Redo'});
  fireEvent.change(field, {target: {value: 'First'}});
  fireEvent.blur(field);
  fireEvent.change(field, {target: {value: 'Second'}});
  expect(fireEvent.keyDown(field, {key: 'z', ctrlKey: true})).toBe(false);
  expect(field).toHaveValue('First');
  expect(redo).toBeEnabled();
  fireEvent.click(redo);
  expect(field).toHaveValue('Second');
  fireEvent.keyDown(field, {key: 'z', metaKey: true});
  fireEvent.keyDown(field, {key: 'Z', metaKey: true, shiftKey: true});
  expect(field).toHaveValue('Second');
  fireEvent.click(undo);
  fireEvent.keyDown(field, {key: 'y', ctrlKey: true});
  expect(field).toHaveValue('Second');
  fireEvent.keyDown(field, {key: 'z', ctrlKey: true});
  fireEvent.change(field, {target: {value: 'New'}});
  expect(redo).toBeDisabled();
});
