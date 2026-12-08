// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {PresetUpdate} from './PresetUpdate';
import type {PrimitivePreset} from './PrimitivePresets';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('moves focus into the review, traps it, and restores the trigger on close', async () => {
  const preset: PrimitivePreset = {
    id: 'p',
    builtin: false,
    archived: false,
    revision: 2,
    preset: {title: 'New', prompt: 'New'},
    revisions: [],
  };
  let finish!: (value: unknown) => void;
  const api = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <>
      <button>Background</button>
      <PresetUpdate
        card={{title: 'Card', preset_source: {preset_id: 'p', revision: 1}}}
        kind="card"
        targetId="c"
        presets={[preset]}
        api={api}
        onApplied={async () => {}}
      />
    </>,
  );
  const trigger = screen.getByRole('button', {name: 'Review preset update for Card'});
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveFocus();
  fireEvent.keyDown(dialog, {key: 'Tab'});
  expect(dialog).toHaveFocus();
  finish({
    title: 'Card',
    source_revision: 1,
    target_revision: 2,
    base_version: 'hash',
    preset_version: 'hash',
    changes: [],
  });
  const close = await within(dialog).findByRole('button', {name: 'Close dialog'});
  await waitFor(() => expect(close).toHaveFocus());
  fireEvent.keyDown(close, {key: 'Tab', shiftKey: true});
  expect(within(dialog).getByRole('button', {name: 'Apply selected changes'})).toHaveFocus();
  fireEvent.keyDown(document.activeElement!, {key: 'Tab'});
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, {key: 'Escape'});
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it('keeps conflicts and removed settings unless the user explicitly selects a replacement', async () => {
  const preset: PrimitivePreset = {
    id: 'p',
    builtin: false,
    archived: false,
    revision: 3,
    preset: {title: 'New', prompt: 'New prompt'},
    revisions: [],
  };
  const api = vi.fn(async (_path: string, method?: string) =>
    method === 'POST'
      ? {}
      : {
          title: 'My card',
          source_revision: 1,
          target_revision: 3,
          base_version: 'hash',
          preset_version: 'preset-hash',
          changes: [
            {
              key: 'field:title',
              previous_specified: true,
              previous: 'Old',
              current_specified: true,
              current: 'Old',
              proposed_specified: true,
              proposed: 'New',
              removed: false,
              conflict: false,
              default_apply: true,
            },
            {
              key: 'field:prompt',
              previous_specified: true,
              previous: 'Old prompt',
              current_specified: true,
              current: 'Mine',
              proposed_specified: true,
              proposed: 'New prompt',
              removed: false,
              conflict: true,
              default_apply: false,
            },
            {
              key: 'parameter:size',
              previous_specified: true,
              previous: 'auto',
              current_specified: true,
              current: 'auto',
              proposed_specified: false,
              proposed: null,
              removed: true,
              conflict: false,
              default_apply: false,
            },
          ],
        },
  );
  const onApplied = vi.fn(async () => {});
  render(
    <PresetUpdate
      card={{title: 'My card', preset_source: {preset_id: 'p', revision: 1}}}
      kind="card"
      targetId="c"
      presets={[preset]}
      api={api}
      onApplied={onApplied}
    />,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Review preset update for My card'}));
  const dialog = await screen.findByRole('dialog', {name: 'Review preset update: My card'});
  expect(within(dialog).getByLabelText('Use proposed Title')).toBeChecked();
  expect(within(dialog).getByLabelText('Use proposed Prompt')).not.toBeChecked();
  expect(
    within(dialog).getByText(/current value will be retained as an override/),
  ).toBeInTheDocument();
  expect(within(dialog).queryByLabelText('Use proposed Parameter: size')).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByLabelText('Use proposed Prompt'));
  fireEvent.click(within(dialog).getByRole('button', {name: 'Apply selected changes'}));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/preset-updates/card/c', 'POST', {
      base_version: 'hash',
      preset_version: 'preset-hash',
      target_revision: 3,
      selected: ['field:title', 'field:prompt'],
    }),
  );
  expect(onApplied).toHaveBeenCalled();
});

it('keeps the review open after a stale update and lets the user reload', async () => {
  const preset: PrimitivePreset = {
    id: 'p',
    builtin: false,
    archived: false,
    revision: 2,
    preset: {title: 'New', prompt: 'New'},
    revisions: [],
  };
  const api = vi.fn(async (_path: string, method?: string) => {
    if (method === 'POST') throw new Error('This card changed.');
    return {
      title: 'Card',
      source_revision: 1,
      target_revision: 2,
      base_version: 'hash',
      preset_version: 'preset-hash',
      changes: [],
    };
  });
  render(
    <PresetUpdate
      card={{title: 'Card', preset_source: {preset_id: 'p', revision: 1}}}
      kind="saved"
      targetId="s"
      presets={[preset]}
      api={api}
      onApplied={async () => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Review preset update for Card'}));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText(/There are no configuration changes/);
  fireEvent.click(within(dialog).getByRole('button', {name: 'Apply selected changes'}));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('This card changed.');
  expect(within(dialog).getByRole('button', {name: 'Apply selected changes'})).toBeDisabled();
  fireEvent.click(within(dialog).getByRole('button', {name: 'Review again'}));
  await waitFor(() => expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument());
});

it('requires explicit selection and confirmation for a skipped compatibility reset', async () => {
  const preset: PrimitivePreset = {
    id: 'p',
    builtin: false,
    archived: false,
    revision: 3,
    preset: {title: 'New', prompt: 'New'},
    revisions: [],
  };
  const api = vi.fn(async (_path: string, method?: string) =>
    method === 'POST'
      ? {}
      : {
          title: 'Card',
          source_revision: 1,
          target_revision: 3,
          base_version: 'hash',
          preset_version: 'preset-hash',
          changes: [
            {
              key: 'parameter:quality',
              setting: 'parameter:quality',
              previous_specified: true,
              previous: 'low',
              current_specified: true,
              current: 'high',
              proposed_specified: true,
              proposed: 'medium',
              removed: false,
              conflict: true,
              default_apply: false,
            },
            {
              key: 'reset:2:0',
              setting: 'parameter:quality',
              previous_specified: true,
              previous: 'low',
              current_specified: true,
              current: 'high',
              proposed_specified: true,
              proposed: null,
              removed: false,
              conflict: true,
              default_apply: false,
              reset: true,
              inherit: true,
              reason: 'Old model is incompatible',
              reset_revision: 2,
            },
          ],
        },
  );
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(
    <PresetUpdate
      card={{title: 'Card', preset_source: {preset_id: 'p', revision: 1}}}
      kind="card"
      targetId="c"
      presets={[preset]}
      api={api}
      onApplied={async () => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Review preset update for Card'}));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText(/Old model is incompatible/);
  const regular = within(dialog).getByLabelText('Use proposed Parameter: quality');
  const reset = within(dialog).getByLabelText(
    'Apply revision 2 compatibility reset for Parameter: quality',
  );
  expect(reset).not.toBeChecked();
  fireEvent.click(regular);
  fireEvent.click(reset);
  expect(regular).not.toBeChecked();
  expect(within(dialog).getByText('Inherited default')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', {name: 'Apply selected changes'}));
  expect(confirm).toHaveBeenCalled();
  expect(api).not.toHaveBeenCalledWith(expect.anything(), 'POST', expect.anything());
  confirm.mockReturnValue(true);
  fireEvent.click(within(dialog).getByRole('button', {name: 'Apply selected changes'}));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/preset-updates/card/c', 'POST', {
      base_version: 'hash',
      preset_version: 'preset-hash',
      target_revision: 3,
      selected: ['reset:2:0'],
      confirm_resets: true,
    }),
  );
});

it('reviews and applies a linked card preset against its project-scoped version', async () => {
  const preset: PrimitivePreset = {
    id: 'p',
    builtin: false,
    archived: false,
    revision: 2,
    preset: {title: 'New', prompt: 'New'},
    revisions: [],
  };
  const api = vi.fn(async (_path: string, method?: string) =>
    method === 'POST'
      ? {}
      : {
          title: 'Card',
          source_revision: 1,
          target_revision: 2,
          base_version: 'chain-version',
          preset_version: 'preset-version',
          changes: [],
        },
  );
  render(
    <PresetUpdate
      card={{title: 'Card', preset_source: {preset_id: 'p', revision: 1}}}
      kind="card"
      targetId="projected"
      linkedProjectId="child"
      presets={[preset]}
      api={api}
      onApplied={async () => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', {name: 'Review preset update for Card'}));
  const dialog = await screen.findByRole('dialog', {name: 'Review preset update: Card'});
  const apply = await within(dialog).findByRole('button', {name: 'Apply selected changes'});
  fireEvent.click(apply);
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/projects/child/linked-cards/projected/preset-update',
      'POST',
      {
        base_version: 'chain-version',
        preset_version: 'preset-version',
        target_revision: 2,
        selected: [],
      },
    ),
  );
});
