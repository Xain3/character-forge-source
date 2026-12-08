// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {removeSourceCard} from './sourceCardRemoval';
import type {Card, Project} from './workspaceTypes';

const project = {id: 'root', name: 'Root', linked_children: 1} as Project;
const card = {id: 'card', title: 'Portrait'} as Card;
const translate = ((_: string, values: {name: string; names: string}) =>
  `${values.name}: ${values.names}`) as any;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('previews dependents and requires confirmation before preserving', async () => {
  const requests: {url: string; body: any}[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: any = {}) => {
      requests.push({url, body: options.body ? JSON.parse(options.body) : null});
      return {
        ok: true,
        json: async () => ({dependents: [{name: 'Child'}], versions: {root: 'v1', child: 'v2'}}),
      };
    }),
  );
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  expect(await removeSourceCard(project, card, translate)).toBe(false);
  expect(requests).toHaveLength(1);
  expect(await removeSourceCard(project, card, translate)).toBe(true);
  expect(requests[2]).toEqual({
    url: '/api/cards/card/preserve-and-remove',
    body: {expected_versions: {root: 'v1', child: 'v2'}, confirmed: true},
  });
});
