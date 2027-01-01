// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {ModelContext} from '../../shared/modelChoices';
import {SavedCardSettings} from './SavedCardSettings';
import type {SavedCopy} from './savedCards';

afterEach(cleanup);

const card = (tags: string[], export_options: SavedCopy['export_options'] = null): SavedCopy => ({
  id: 'card-1',
  title: 'Portrait',
  prompt: 'Portrait prompt',
  provider: 'openai',
  parameters: {},
  workflow_id: null,
  parent_id: null,
  tags,
  export_options,
});

describe('saved card settings', () => {
  it('updates the tag field when the draft changes elsewhere', () => {
    const change = vi.fn();
    const initial = card(['first']);
    const view = render(
      <SavedCardSettings
        draft={initial}
        change={change}
        parametersText="{}"
        setParametersText={vi.fn()}
      />,
    );

    view.rerender(
      <SavedCardSettings
        draft={card(['updated tag'])}
        change={change}
        parametersText="{}"
        setParametersText={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Tags (comma separated)')).toHaveValue('updated tag');
  });

  it('preserves typed tag text but applies distinct external updates while focused', () => {
    const change = vi.fn();
    const view = render(
      <SavedCardSettings
        draft={card(['first'])}
        change={change}
        parametersText="{}"
        setParametersText={vi.fn()}
      />,
    );
    const tags = screen.getByLabelText('Tags (comma separated)');
    tags.focus();
    fireEvent.change(tags, {target: {value: 'first, second'}});
    expect(change).toHaveBeenLastCalledWith({tags: ['first', 'second']});
    view.rerender(
      <SavedCardSettings
        draft={card(['first', 'second'])}
        change={change}
        parametersText="{}"
        setParametersText={vi.fn()}
      />,
    );
    expect(tags).toHaveValue('first, second');

    view.rerender(
      <SavedCardSettings
        draft={card(['external'])}
        change={change}
        parametersText="{}"
        setParametersText={vi.fn()}
      />,
    );
    expect(tags).toHaveValue('external');
  });

  it('clears export overrides to use defaults', () => {
    const change = vi.fn();
    render(
      <SavedCardSettings
        draft={card([], {format: 'png'} as SavedCopy['export_options'])}
        change={change}
        parametersText="{}"
        setParametersText={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', {name: 'Use default export settings'}));

    expect(change).toHaveBeenCalledWith({export_options: null});
  });
});

it.each([true, false])(
  'repairs obsolete Google options in a saved or template card (template %s)',
  (templateDraft) => {
    const change = vi.fn(),
      setParametersText = vi.fn();
    const providers = [
      {
        id: 'google',
        name: 'Google',
        configured: true,
        default_model: 'lite',
        models: [
          {
            id: 'lite',
            label: 'Lite',
            catalogued: true,
            capabilities: {},
            parameters: {aspect_ratio: {type: 'enum', values: ['auto', '3:4']}},
          },
        ],
      },
    ];
    render(
      <ModelContext.Provider
        value={{settings: {openai_model: 'other'}, providers, developerMode: false}}
      >
        <SavedCardSettings
          draft={{...card([]), provider: 'google'}}
          change={change}
          parametersText='{"aspect_ratio":"3:4","image_size":"1K"}'
          templateDraft={templateDraft}
          setParametersText={setParametersText}
        />
      </ModelContext.Provider>,
    );
    expect(screen.getByText(/Correct or clear Image size/)).toBeVisible();
    expect(screen.getByText('"1K"')).toBeVisible();
    expect(screen.getByLabelText('Aspect ratio')).toBeVisible();
    expect(screen.getByLabelText('Aspect ratio')).toHaveValue('3:4');
    expect(screen.getByText(/sets the image size automatically/)).toBeVisible();
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Clear incompatible settings'}));
    expect(change).toHaveBeenCalledWith({parameters: {aspect_ratio: '3:4'}});
    expect(JSON.parse(setParametersText.mock.calls[0][0])).toEqual({aspect_ratio: '3:4'});
  },
);
