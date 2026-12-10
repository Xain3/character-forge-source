// @vitest-environment jsdom
import React, {useState} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {SizeControl, SizeDefinition, supportsSize, validSize} from './SizeControl';
import {App} from '../main';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const flexible: SizeDefinition = {
  type: 'string',
  format: 'image_size',
  pattern: '^(auto|[0-9]+x[0-9]+)$',
};
const limited: SizeDefinition = {
  type: 'enum',
  values: ['auto', '1024x1024', '1536x1024', '1024x1536'],
};

function Editor({
  definition = flexible,
  initial = 'auto',
}: {
  definition?: SizeDefinition;
  initial?: string;
}) {
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (e.currentTarget.reportValidity()) setSaved(value);
      }}
    >
      <SizeControl definition={definition} value={value} onChange={setValue} />
      <button>Save</button>
      <output>{saved}</output>
    </form>
  );
}

describe('size control', () => {
  it('filters presets by ratio and model rules', () => {
    render(<Editor definition={limited} />);
    const resolution = screen.getByLabelText('Resolution');
    expect(within(resolution).getByRole('option', {name: 'Auto'})).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by aspect ratio'), {target: {value: '3:2'}});
    expect(within(resolution).getByRole('option', {name: '1536x1024'})).toBeInTheDocument();
    expect(within(resolution).queryByRole('option', {name: '1024x1024'})).toBeNull();
    expect(within(resolution).queryByRole('option', {name: '1024x768'})).toBeNull();
    fireEvent.change(resolution, {target: {value: '1536x1024'}});
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByText('1536x1024', {selector: 'output'})).toBeInTheDocument();
  });
  it('validates custom sizes and optional ratio enforcement', () => {
    render(<Editor />);
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: 'custom'}});
    const width = screen.getByLabelText('Width (px)'),
      height = screen.getByLabelText('Height (px)');
    fireEvent.change(width, {target: {value: '1'}});
    fireEvent.change(height, {target: {value: '1024'}});
    expect(screen.getByRole('alert')).toHaveTextContent('positive multiples of 16');
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent('');
    fireEvent.change(width, {target: {value: '768'}});
    fireEvent.change(screen.getByLabelText('Aspect ratio'), {target: {value: '3:4'}});
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(width, {target: {value: '800'}});
    expect(screen.getByLabelText('Aspect ratio')).toHaveValue('3:4');
    fireEvent.change(width, {target: {value: '768'}});
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent('768x1024');
    fireEvent.change(screen.getByLabelText('Aspect ratio'), {target: {value: '1:1'}});
    expect(screen.getByRole('alert')).toHaveTextContent('must match');
    expect(screen.getByLabelText('Resolution')).toBeInvalid();
    fireEvent.change(screen.getByLabelText('Aspect ratio'), {target: {value: ''}});
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent('768x1024');
  });
  it('hydrates custom dimensions and preserves unrecognized values until changed', () => {
    const view = render(<Editor initial="800x1200" />);
    expect(screen.getByLabelText('Width (px)')).toHaveValue(800);
    expect(screen.getByLabelText('Height (px)')).toHaveValue(1200);
    view.unmount();
    render(<Editor initial="provider-specific" />);
    expect(screen.getByText(/Existing value/)).toHaveTextContent('provider-specific');
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent('provider-specific');
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '16'}});
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
  it('honors enum, pattern and adapter format rules', () => {
    expect(supportsSize({type: 'string'})).toBe(false);
    expect(supportsSize(limited)).toBe(true);
    expect(validSize('1024x768', limited)).toBe(false);
    expect(validSize('16x1024', flexible)).toBe(false);
    expect(validSize('1024x1024', {...flexible, pattern: '^1024x1024$'})).toBe(true);
    expect(validSize('auto', {...flexible, pattern: '^1024x1024$'})).toBe(false);
  });
  it('requires edited enum sizes to be listed by the model', () => {
    render(<Editor definition={{type: 'enum', values: ['1024x1024']}} initial="1024x1024" />);
    expect(
      within(screen.getByLabelText('Resolution')).queryByRole('option', {name: 'Auto'}),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: 'custom'}});
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '768'}});
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose a resolution listed for the selected model',
    );
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent('');
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '1'}});
    expect(screen.getByLabelText('Resolution')).toBeInvalid();
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '1000000000'}});
    expect(screen.getByLabelText('Resolution')).toBeInvalid();
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '1024'}});
    expect(screen.getByLabelText('Resolution')).toBeValid();
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent('1024x1024');
  });
  it.each([
    [flexible, '1023x1024'],
    [{...flexible, pattern: '^1024x1024$'}, '768x1024'],
    [limited, '768x1024'],
  ])('preserves an invalid initial value until the size is edited', (definition, initial) => {
    render(<Editor definition={definition} initial={initial} />);
    expect(screen.getByText(/Existing value/)).toHaveTextContent(initial);
    expect(screen.getByLabelText('Resolution')).toBeValid();
    fireEvent.click(screen.getByText('Save'));
    expect(screen.getByRole('status')).toHaveTextContent(initial);
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: '1024x1024'}});
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: 'custom'}});
    const [width, height] = initial.split('x');
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: width}});
    fireEvent.change(screen.getByLabelText('Height (px)'), {target: {value: height}});
    expect(screen.queryByText(/Existing value/)).toBeNull();
    expect(screen.getByLabelText('Resolution')).toBeInvalid();
  });
  it('preserves unsupported Auto only until the supplied size changes', () => {
    const definition: SizeDefinition = {type: 'enum', values: ['1024x1024']};
    const view = render(<SizeControl definition={definition} value="auto" onChange={() => {}} />);
    expect(screen.getByText(/Existing value/)).toHaveTextContent('auto');
    expect(screen.getByLabelText('Resolution')).toBeValid();
    view.rerender(<SizeControl definition={definition} value="1024x1024" onChange={() => {}} />);
    view.rerender(<SizeControl definition={definition} value="auto" onChange={() => {}} />);
    expect(screen.getByLabelText('Resolution')).toBeInvalid();
  });
  it('rejects an unlisted enum value supplied externally', () => {
    const view = render(<SizeControl definition={limited} value="1024x1024" onChange={() => {}} />);
    view.rerender(<SizeControl definition={limited} value="768x1024" onChange={() => {}} />);
    expect(screen.getByLabelText('Resolution')).toBeInvalid();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose a resolution listed for the selected model',
    );
  });
  it('synchronizes custom mode and ratio when size changes externally', () => {
    const view = render(<SizeControl definition={flexible} value="800x1200" onChange={() => {}} />);
    fireEvent.change(screen.getByLabelText('Aspect ratio'), {target: {value: '3:4'}});
    view.rerender(<SizeControl definition={flexible} value="1024x1024" onChange={() => {}} />);
    expect(screen.queryByLabelText('Width (px)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: 'custom'}});
    expect(screen.getByLabelText('Aspect ratio')).toHaveValue('');
    view.rerender(
      <SizeControl definition={flexible} value="provider-specific" onChange={() => {}} />,
    );
    expect(screen.getByLabelText('Width (px)')).toBeInTheDocument();
  });
  it('filters presets and explains constraints encoded in the model pattern', () => {
    const definition = {...flexible, pattern: '^(auto|1024x1024|1024x1536)$'};
    render(<Editor definition={definition} />);
    const resolution = screen.getByLabelText('Resolution');
    expect(within(resolution).getByRole('option', {name: '1024x1024'})).toBeInTheDocument();
    expect(within(resolution).queryByRole('option', {name: '1536x1024'})).toBeNull();
    fireEvent.change(resolution, {target: {value: 'custom'}});
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '768'}});
    fireEvent.change(screen.getByLabelText('Height (px)'), {target: {value: '1024'}});
    expect(screen.getByRole('alert')).toHaveTextContent("matches the model's size pattern");
    expect(resolution).toBeInvalid();
  });
  it('validates multiples and ratio restrictions from the image-size format', () => {
    expect(validSize('1024x1024', flexible)).toBe(true);
    expect(validSize('1023x1024', flexible)).toBe(false);
    expect(validSize('16x1024', flexible)).toBe(false);
    expect(validSize('1024x3072', flexible)).toBe(true);
    expect(validSize('1024x3088', flexible)).toBe(false);
    render(<Editor initial="1024x1024" />);
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: 'custom'}});
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '1023'}});
    expect(screen.getByRole('alert')).toHaveTextContent('positive multiples of 16');
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '16'}});
    expect(screen.getByRole('alert')).toHaveTextContent('between 1:3 and 3:1');
  });
  it('edits and saves size through the existing card payload and validates advanced JSON', async () => {
    const requests: {url: string; body: any}[] = [];
    const card = {
      id: 'c',
      title: 'Pose',
      prompt: 'Pose prompt',
      provider: 'openai',
      parameters: {size: '1023x1024', n: 1},
      workflow_id: null,
      parent_id: null,
    };
    vi.stubGlobal(
      'EventSource',
      class {
        close() {}
        onmessage: unknown;
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: RequestInit = {}) => {
        if (typeof options.body === 'string') requests.push({url, body: JSON.parse(options.body)});
        const data =
          url === '/api/presets'
            ? {Pose: 'Pose prompt'}
            : url === '/api/workflows'
              ? []
              : url === '/api/providers'
                ? [
                    {
                      id: 'openai',
                      name: 'OpenAI Images',
                      configured: true,
                      default_model: 'model',
                      models: [
                        {
                          id: 'model',
                          label: 'Model',
                          catalogued: true,
                          active: true,
                          capabilities: {},
                          parameters: {size: flexible, n: {type: 'integer', default: 1}},
                        },
                      ],
                    },
                  ]
                : url === '/api/settings'
                  ? {instructions: '', comfyui_url: '', openai_model: null}
                  : url === '/api/projects'
                    ? [{id: 'p', name: 'Hero'}]
                    : url === '/api/projects/p'
                      ? {
                          id: 'p',
                          name: 'Hero',
                          instructions: '',
                          cards: [card],
                          assets: [],
                          runs: [],
                        }
                      : {};
        return {ok: true, json: async () => data};
      }),
    );
    render(<App />);
    await screen.findByRole('heading', {name: 'Hero'});
    fireEvent.click(screen.getByRole('button', {name: 'Edit Pose'}));
    expect(screen.queryByLabelText('size (string)')).toBeNull();
    expect(screen.getByLabelText('Width (px)')).toHaveValue(1023);
    fireEvent.change(screen.getByLabelText('Card title'), {target: {value: 'New title'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(
        requests.find((request) => request.url === '/api/projects/p/cards/c')?.body,
      ).toMatchObject({
        title: 'New title',
        parameters: {size: '1023x1024', n: 1},
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    requests.length = 0;
    fireEvent.click(screen.getByRole('button', {name: 'Edit Pose'}));
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '{"size":"1x1024","n":1}'},
    });
    fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    expect(requests.find((request) => request.url === '/api/projects/p/cards/c')).toBeUndefined();
    fireEvent.change(screen.getByLabelText('Width (px)'), {target: {value: '768'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(
        requests.find((request) => request.url === '/api/projects/p/cards/c')?.body.parameters,
      ).toEqual({
        size: '768x1024',
        n: 1,
      }),
    );
  });
});
