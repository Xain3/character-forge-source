// @vitest-environment jsdom
import React from 'react';
import {cleanup, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {ModelContext} from '../../shared/modelChoices';
import {CardSelectionDialog} from './CardSelectionDialog';

afterEach(cleanup);

it('shows provider defaults, overrides and workflows together in the card picker', () => {
  const card = {prompt: '', parameters: {}, workflow_id: null, parent_id: null};
  const cards = [
    {...card, id: '1', title: 'Portrait', provider: 'google'},
    {...card, id: '2', title: 'Scene', provider: 'openai'},
    {...card, id: '3', title: 'Token', provider: 'google', model_override: 'lite'},
    {...card, id: '4', title: 'Pose', provider: 'openai', model_override: 'custom-image'},
    {...card, id: '5', title: 'Sketch', provider: 'comfyui', workflow_id: 'draw'},
  ];
  const providers = [
    {id: 'openai', name: 'OpenAI', configured: true, default_model: 'gpt-image-1'},
    {id: 'google', name: 'Google', configured: true, default_model: 'server-image'},
  ];
  const context = {settings: {google_model: 'studio-image'}, providers, developerMode: false};
  const picker = (
    <CardSelectionDialog
      source={{kind: 'template', cards, destination: 'character'}}
      workflows={[{id: 'draw', name: 'Pencil'}]}
      busy={false}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />
  );
  const view = render(<ModelContext.Provider value={context}>{picker}</ModelContext.Provider>);
  for (const label of [
    'google · studio-image',
    'openai · gpt-image-1',
    'google · lite',
    'openai · custom-image',
    'comfyui · Pencil',
  ]) {
    expect(screen.getByText(label)).toBeTruthy();
  }
  view.rerender(
    <ModelContext.Provider value={{...context, settings: {google_model: null}}}>
      {picker}
    </ModelContext.Provider>,
  );
  expect(screen.getByText('google · server-image')).toBeTruthy();
});
