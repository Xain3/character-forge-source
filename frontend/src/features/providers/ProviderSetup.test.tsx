// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {ProviderSetup} from './ProviderSetup';
import type {CustomProvider, ProviderList} from './types';
import '../../i18n/i18n';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const provider: CustomProvider = {
  id: 'custom-one',
  name: 'Lab',
  connection_type: 'openai_compatible',
  network: 'local',
  base_url: 'http://127.0.0.1:1234/v1',
  endpoint_label: 'http://127.0.0.1:1234',
  auth: 'api_key',
  has_key: true,
  text_model: '',
  text_image_input: false,
  generation_model: 'draw',
  editing_model: '',
  enabled: true,
};

function serve(
  providers: CustomProvider[],
  reply: (method: string, path: string) => [number, unknown] = () => [200, provider],
) {
  const list: ProviderList = {
    management: {enabled: true, reason: null},
    csrf_token: 'test-token',
    providers,
  };
  const request = vi.fn(async (path: string, options: RequestInit) => {
    const [status, body] = options.method === 'GET' ? [200, list] : reply(options.method!, path);
    return {ok: status < 400, status, json: async () => body};
  });
  vi.stubGlobal('fetch', request);
  return request;
}
const changes = (request: ReturnType<typeof serve>) =>
  request.mock.calls
    .filter(([, options]) => options.method !== 'GET')
    .map(([path, options]) => ({
      path,
      method: options.method,
      token: (options.headers as Record<string, string>)['X-CSRF-Token'],
      body: options.body ? JSON.parse(options.body as string) : undefined,
    }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), {target: {value}});

it('submits a key once, clears the input even on failure and never stores it', async () => {
  let attempts = 0;
  const request = serve([], () =>
    attempts++ ? [200, provider] : [400, {detail: 'That base URL is not allowed.'}],
  );
  render(<ProviderSetup />);
  fireEvent.click(await screen.findByRole('button', {name: 'Add provider'}));
  type('Provider name', 'Lab');
  type('Base URL', 'http://127.0.0.1:1234/v1');
  type('Authentication', 'api_key');
  type('Image generation model', 'draw');
  type('API key', 'fake-key-for-tests');
  const key = screen.getByLabelText<HTMLInputElement>('API key');
  fireEvent.click(screen.getByRole('button', {name: 'Save provider'}));
  expect(key.value).toBe('');
  expect((await screen.findByRole('alert')).textContent).toBe('That base URL is not allowed.');

  type('API key', 'fake-key-for-tests');
  fireEvent.click(screen.getByRole('button', {name: 'Save provider'}));
  expect(await screen.findByText('Provider saved.')).toBeTruthy();
  expect(changes(request)[1]).toMatchObject({
    path: '/api/custom-providers',
    method: 'POST',
    token: 'test-token',
    body: {api_key: 'fake-key-for-tests', generation_model: 'draw', remove_api_key: false},
  });
  expect(JSON.stringify({...window.localStorage})).not.toContain('fake-key-for-tests');
});

it('clears a typed key when editing is cancelled and never prefills a saved key', async () => {
  const request = serve([provider]);
  render(<ProviderSetup />);
  fireEvent.click(await screen.findByRole('button', {name: 'Edit'}));
  const key = screen.getByLabelText<HTMLInputElement>('New API key');
  expect(key.value).toBe('');
  expect(key.type).toBe('password');
  type('New API key', 'fake-replacement');
  fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
  expect(key.value).toBe('');
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Edit'})),
  );
  expect(changes(request)).toEqual([]);
});

it('reports capability gaps and missing models, and confirms removal', async () => {
  const request = serve([provider], (method, path) =>
    path.endsWith('/check')
      ? [
          200,
          {
            models: ['other'],
            missing_models: ['draw'],
            verification: {image_generation: 'unknown'},
          },
        ]
      : [200, method === 'DELETE' ? {deleted: true} : provider],
  );
  render(<ProviderSetup />);
  expect(await screen.findByText(/Image editing: not available/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Check connection'}));
  expect(await screen.findByText('Connected. The server lists 1 model.')).toBeTruthy();
  expect(screen.getByText(/Support unverified/)).toBeTruthy();
  expect(screen.getByText(/The server doesn't list: draw\./)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', {name: 'Disable'}));
  await screen.findByText('Provider saved.');
  const update = changes(request).at(-1)!;
  expect(update).toMatchObject({method: 'PUT', body: {enabled: false}});
  expect(update.body).not.toHaveProperty('api_key');

  fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
  expect(changes(request).some((change) => change.method === 'DELETE')).toBe(false);
  fireEvent.click(screen.getByRole('button', {name: 'Remove'}));
  expect(await screen.findByText('Provider removed.')).toBeTruthy();
  expect(changes(request).at(-1)).toMatchObject({
    path: '/api/custom-providers/custom-one',
    method: 'DELETE',
    token: 'test-token',
  });
});

it('explains why provider setup is unavailable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        management: {enabled: false, reason: 'Use a loopback connection.'},
        providers: [],
      }),
    })),
  );
  render(<ProviderSetup />);
  expect(await screen.findByText('Use a loopback connection.')).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Add provider'})).toBeNull();
});
