// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import i18n from '../../i18n/i18n';
import {removeSourceCard} from './sourceCardRemoval';
import type {Card, Project} from '../../workspace/workspaceTypes';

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
    url: '/api/projects/root/cards/card/preserve-and-remove',
    body: {expected_versions: {root: 'v1', child: 'v2'}, confirmed: true},
  });
});

it('explains hidden-card preservation and requires confirmation before removal', async () => {
  const requests: {url: string; body: any}[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, opts: any = {}) => {
      requests.push({url, body: opts.body ? JSON.parse(opts.body) : null});
      return {
        ok: true,
        json: async () =>
          url.endsWith('/preservation')
            ? {dependents: [{name: 'Child'}], versions: {root: 'r', child: 'c'}}
            : {},
      };
    }),
  );
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const project = {id: 'root', linked_children: 1} as Project;
  const card = {id: 'source', title: 'Portrait'} as Card;
  expect(await removeSourceCard(project, card, i18n.t.bind(i18n))).toBe(false);
  expect(confirm).toHaveBeenLastCalledWith(
    expect.stringContaining('Hidden cards with local changes will be kept in their archives.'),
  );
  expect(requests.some((item) => item.url.endsWith('/preserve-and-remove'))).toBe(false);
  expect(await removeSourceCard(project, card, i18n.t.bind(i18n))).toBe(true);
  expect(requests.find((item) => item.url.endsWith('/preserve-and-remove'))?.body).toEqual({
    expected_versions: {root: 'r', child: 'c'},
    confirmed: true,
  });
});
