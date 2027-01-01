// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {App} from '../../main';
import i18n from '../../i18n/i18n';

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  await i18n.changeLanguage('en');
  i18n.removeResourceBundle('fr', 'translation');
});

async function openCard(
  parameters: Record<string, unknown> = {size: 'auto', n: 1, quality: 'auto'},
  extra: Record<string, unknown> = {},
) {
  const card = {
    id: 'c',
    title: 'Pose',
    prompt: 'Pose prompt',
    provider: 'openai',
    parameters,
    workflow_id: null,
    parent_id: null,
    ...extra,
  };
  const requests: {url: string; body: any}[] = [];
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
            ? [{id: 'wf', name: 'Workflow A'}]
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
                        parameters: {
                          size: {
                            type: 'string',
                            format: 'image_size',
                            pattern: '^(auto|[0-9]+x[0-9]+)$',
                            default: 'auto',
                          },
                          n: {type: 'integer', default: 1, minimum: 1, maximum: 4},
                          quality: {type: 'enum', default: 'auto', values: ['auto', 'high']},
                        },
                      },
                      {
                        id: 'other',
                        label: 'Other model',
                        catalogued: true,
                        active: true,
                        capabilities: {},
                        parameters: {n: {type: 'integer', default: 2}},
                      },
                    ],
                  },
                  {
                    id: 'comfyui',
                    name: 'ComfyUI / Flux',
                    workflows: [
                      {
                        id: 'wf',
                        label: 'Workflow A',
                        capabilities: {},
                        parameters: {seed: {type: 'integer'}},
                      },
                    ],
                  },
                ]
              : url === '/api/settings'
                ? {instructions: '', comfyui_url: '', openai_model: null}
                : url === '/api/projects'
                  ? [{id: 'p', name: 'Hero'}]
                  : url === '/api/projects/p'
                    ? {id: 'p', name: 'Hero', instructions: '', cards: [card], assets: [], runs: []}
                    : {};
      return {ok: true, json: async () => data};
    }),
  );
  render(<App />);
  await screen.findByRole('heading', {name: 'Hero'});
  fireEvent.click(screen.getByRole('button', {name: 'Edit Pose'}));
  return requests;
}

describe('card setting override summaries', () => {
  it('starts collapsed without badges and tracks other parameters independently of size', async () => {
    const requests = await openCard();
    const other = screen.getByText('Other parameters').closest('details')!;
    const advanced = screen.getByText('Advanced').closest('details')!;
    expect(other.open).toBe(false);
    expect(advanced.open).toBe(false);
    expect(other.querySelector('.settings-override-badge')).toBeNull();
    expect(advanced.querySelector('.settings-override-badge')).toBeNull();
    fireEvent.change(screen.getByLabelText('Resolution'), {target: {value: '1024x1024'}});
    expect(other.querySelector('.settings-override-badge')).toBeNull();
    expect(advanced.querySelector('.settings-override-badge')).toBeNull();
    fireEvent.click(screen.getByText('Other parameters'));
    fireEvent.change(screen.getByLabelText('Number of images'), {target: {value: '3'}});
    fireEvent.change(screen.getByLabelText('Image quality'), {target: {value: 'high'}});
    fireEvent.click(screen.getByText('Other parameters'));
    const badge = within(other).getByText('2 overrides');
    expect(badge).toHaveAttribute('title', 'n: 3\nquality: high');
    expect(badge).toHaveAttribute('aria-label', 'Overrides: n: 3\nquality: high');
    badge.focus();
    expect(badge).toHaveFocus();
    fireEvent.click(badge);
    expect(other.open).toBe(false);
    fireEvent.click(screen.getByText('Other parameters'));
    fireEvent.change(screen.getByLabelText('Number of images'), {target: {value: '1'}});
    fireEvent.change(screen.getByLabelText('Image quality'), {target: {value: 'auto'}});
    fireEvent.click(screen.getByText('Other parameters'));
    expect(other.querySelector('.settings-override-badge')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
    await waitFor(() =>
      expect(
        requests.find((request) => request.url === '/api/projects/p/cards/c')?.body.parameters,
      ).toEqual({
        size: '1024x1024',
        n: 1,
        quality: 'auto',
      }),
    );
  });

  it('hydrates overrides, counts additional JSON only in Advanced, and updates on model change', async () => {
    await openCard({size: 'auto', n: 3, quality: 'auto', extra: 'custom'});
    const other = screen.getByText('Other parameters').closest('details')!;
    const advanced = screen.getByText('Advanced').closest('details')!;
    expect(within(other).getByText('1 override')).toHaveAttribute('title', 'n: 3');
    expect(within(advanced).getByText('1 override')).toHaveAttribute('title', 'extra: custom');
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '{"size":"auto","n":1,"quality":"auto"}'},
    });
    fireEvent.click(screen.getByText('Advanced'));
    expect(other.querySelector('.settings-override-badge')).toBeNull();
    expect(advanced.querySelector('.settings-override-badge')).toBeNull();
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('OpenAI model override'), {target: {value: 'other'}});
    fireEvent.click(screen.getByText('Advanced'));
    expect(advanced.querySelector('.settings-override-badge')).toBeNull();
    expect(screen.getByLabelText('OpenAI model override')).toHaveValue('other');
    expect(other.querySelector('.settings-override-badge')).toBeNull();
  });

  it('counts only additional parameters in Advanced and surfaces invalid JSON', async () => {
    await openCard();
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('Provider'), {
      target: {value: 'comfyui'},
    });
    fireEvent.change(screen.getByLabelText('Workflow'), {target: {value: 'wf'}});
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {
      target: {value: '{"seed":42,"extra":1}'},
    });
    fireEvent.click(screen.getByText('Advanced'));
    const advanced = screen.getByText('Advanced').closest('details')!;
    // The mapped seed has its own control, so only the other parameter is counted.
    expect(within(advanced).getByText('1 override')).toHaveAttribute('title', 'extra: 1');
    fireEvent.click(screen.getByText('Advanced'));
    fireEvent.change(screen.getByLabelText('Additional parameters (JSON)'), {target: {value: '{'}});
    fireEvent.click(screen.getByText('Advanced'));
    expect(within(advanced).getByText('1 override')).toHaveAttribute(
      'title',
      'Invalid parameter JSON',
    );
  });

  it('opens Other parameters when a hidden input is invalid', async () => {
    await openCard({size: 'auto', n: 5});
    const other = screen.getByText('Other parameters').closest('details')!;
    expect(other.open).toBe(false);
    fireEvent.invalid(screen.getByLabelText('Number of images'));
    expect(other.open).toBe(true);
  });
  it('retranslates the badge while preserving parameter values', async () => {
    await openCard({size: 'auto', n: 3});
    i18n.addResourceBundle(
      'fr',
      'translation',
      {
        workspace: {
          otherParameters: 'Autres paramètres',
          overrides_one: '{{count}} modification',
          overrideDetails: 'Modifications : {{details}}',
        },
      },
      true,
      true,
    );
    await i18n.changeLanguage('fr');
    const badge = await screen.findByRole('img', {name: 'Modifications : n: 3'});
    expect(badge).toHaveTextContent('1 modification');
    expect(badge).toHaveAttribute('title', 'n: 3');
  });
});

it('clears only incompatible OpenAI overrides and saves the remaining settings', async () => {
  const requests = await openCard({n: 3, size: '1024x1024', quality: 'retired', image_size: '8K'});
  expect(screen.getByText(/Correct or clear Image quality and image_size/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name: 'Clear incompatible settings'}));
  expect(screen.queryByText(/Generation is blocked/)).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
  await waitFor(() =>
    expect(requests.find((r) => r.url === '/api/projects/p/cards/c')?.body.parameters).toEqual({
      n: 3,
      size: '1024x1024',
    }),
  );
});

it('does not send non-object JSON to the card API', async () => {
  const requests = await openCard();
  fireEvent.click(screen.getByText('Advanced'));
  const input = screen.getByLabelText('Additional parameters (JSON)');
  fireEvent.change(input, {target: {value: '[]'}});
  fireEvent.click(screen.getByRole('button', {name: 'Save card'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a JSON object');
  expect(input).toHaveValue('[]');
  expect(requests.some((r) => r.url === '/api/projects/p/cards/c')).toBe(false);
});
