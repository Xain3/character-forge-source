// @vitest-environment jsdom
import React from 'react';
import {expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {StudioSettingsForm} from './StudioSettingsForm';
import '../../i18n/i18n';

it('keeps the unavailable Google choice visible until explicitly reset', () => {
  const props = {
    settingsDraft: {
      instructions: '',
      comfyui_url: '',
      openai_model: null,
      open_character_on_startup: true,
      google_model: 'hidden-id',
    },
    providers: [
      {
        id: 'google',
        name: 'Google',
        configured: true,
        models: [
          {
            id: 'hidden-id',
            label: 'Hidden',
            catalogued: true,
            parameters: {},
            capabilities: {},
            active: false,
          },
        ],
      },
    ],
    defaultModel: '',
    catalogModels: [],
    workflows: [],
    busy: false,
    setSettingsDraft: vi.fn(),
    setError: vi.fn(),
    onSave: vi.fn(),
    onOpen: vi.fn(),
    onValidateWorkflow: vi.fn(),
  };
  const {container, rerender} = render(<StudioSettingsForm {...props} />);
  const option = screen.getByRole('option', {name: /hidden-id/}) as HTMLOptionElement;
  expect(option.selected).toBe(true);
  expect(option.disabled).toBe(true);
  const save = container.querySelector('button.primary') as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(option.parentElement!, {target: {value: ''}});
  expect(props.setSettingsDraft).toHaveBeenCalledWith({...props.settingsDraft, google_model: null});
  rerender(
    <StudioSettingsForm {...props} settingsDraft={props.setSettingsDraft.mock.calls[0][0]} />,
  );
  expect(save.disabled).toBe(false);
});
