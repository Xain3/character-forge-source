// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {ModelManager} from './ModelManager';
import '../../i18n/i18n';

afterEach(() => {
  cleanup();
});

const models = [
  {
    id: 'gpt-image-1-ultra-long-identifier-without-spaces',
    label: 'Primary Ultra Model',
    alias: '',
    status: 'current' as const,
    active: true,
    capabilities: {text_to_image: true, image_editing: true, transparent_background: true},
    parameters: {},
  },
  {
    id: 'legacy-image-v1',
    label: 'Legacy Studio',
    alias: 'Classic',
    status: 'deprecated' as const,
    active: false,
    capabilities: {text_to_image: true},
    parameters: {},
  },
];

describe('ModelManager', () => {
  it('distinguishes empty catalogs from zero filter matches and clears active filters', () => {
    const empty = render(
      <ModelManager models={[]} busy={false} onSave={vi.fn()} onBack={vi.fn()} />,
    );
    expect(screen.getByText('No catalogued models are available.')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Clear filters'})).toBeNull();
    empty.unmount();

    render(<ModelManager models={models} busy={false} onSave={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getByRole('status', {name: '2 models shown'}).textContent).toBe('2');

    fireEvent.change(screen.getByLabelText('Search models'), {target: {value: 'missing'}});
    fireEvent.change(screen.getByLabelText('Filter by capability'), {
      target: {value: 'transparency'},
    });
    expect(screen.getByRole('status', {name: '0 models shown'}).textContent).toBe('0');
    expect(screen.getByText('No models match your search.')).toBeTruthy();

    const summary = screen.getByRole('group', {name: 'Active filters'});
    expect(summary.textContent).toContain('Search: missing');
    expect(summary.textContent).toContain('Transparent background');

    fireEvent.click(within(summary).getByRole('button', {name: 'Clear filters'}));
    expect(screen.getByRole('status', {name: '2 models shown'}).textContent).toBe('2');
    expect(screen.queryByRole('group', {name: 'Active filters'})).toBeNull();
  });

  it('discloses alias, catalog name, and capabilities while keeping reorder and save intact', () => {
    const onSave = vi.fn();
    render(<ModelManager models={models} busy={false} onSave={onSave} onBack={vi.fn()} />);

    const legacyRow = screen.getByText('Classic').closest('section')!;
    const details = legacyRow.querySelector('details')!;
    expect(details.open).toBe(false);
    fireEvent.click(within(legacyRow).getByText('Alias and capabilities'));
    expect(details.open).toBe(true);
    expect(within(legacyRow).getByText('Catalog name: Legacy Studio')).toBeTruthy();
    expect(within(legacyRow).getByText('Text to image')).toBeTruthy();

    fireEvent.change(within(legacyRow).getByLabelText('Friendly alias for Legacy Studio'), {
      target: {value: 'Vintage'},
    });
    fireEvent.click(within(legacyRow).getByRole('button', {name: 'Move Legacy Studio up'}));
    fireEvent.click(screen.getByRole('button', {name: 'Save models'}));

    expect(onSave).toHaveBeenCalledWith([
      {provider: 'openai', model_id: 'legacy-image-v1', active: false, alias: 'Vintage'},
      {
        provider: 'openai',
        model_id: 'gpt-image-1-ultra-long-identifier-without-spaces',
        active: true,
        alias: '',
      },
    ]);
  });
});
