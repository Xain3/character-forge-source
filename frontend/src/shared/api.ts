import {InterfaceError} from '../i18n/i18n';

export class ApiError extends Error {
  constructor(public readonly detail: unknown) {
    super(typeof detail === 'string' ? detail : JSON.stringify(detail));
    this.name = 'ApiError';
  }
}

export async function api(
  path: string,
  method = 'GET',
  body?: unknown,
  headers?: Record<string, string>,
) {
  const res = await fetch('/api' + path, {
    method,
    headers:
      body instanceof FormData ? {...headers} : {'Content-Type': 'application/json', ...headers},
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  }).catch((error) => {
    if (error instanceof Error && !(error instanceof TypeError)) throw error;
    throw new InterfaceError('errors.requestFailed');
  });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    if (e?.detail == null) throw new InterfaceError('errors.requestFailed');
    throw new ApiError(e.detail);
  }
  return res.status === 204 ? null : res.json();
}
export const file = (id: string) => '/api/assets/' + id + '/file';

export function configuredDeveloperMode(config: unknown) {
  if (
    !config ||
    typeof config !== 'object' ||
    !('developer_mode' in config) ||
    typeof config.developer_mode !== 'boolean'
  )
    throw new InterfaceError('languageSettings.invalidConfig');
  return config.developer_mode;
}
