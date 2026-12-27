// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import '../../i18n/i18n';
import {LinkedCardControls, LinkedDependents, LinkedVariantControls} from './LinkedVariantControls';
import type {Project, ProjectSummary} from '../../workspace/workspaceTypes';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const project: Project = {
  id: 'child',
  name: 'Child',
  instructions: '',
  cards: [],
  assets: [],
  runs: [],
  variant: {mode: 'linked', parent_id: 'root'},
  linked_version: 'v1',
  linked_fields: {instructions: {owner: 'root', mode: 'local'}},
};

it('distinguishes same-name dependents using their persisted markers, including in trash', async () => {
  const dependents = [
    {id: 'one', name: 'Child', marker: {shapes: ['star'], color: 'rose'}},
    {id: 'two', name: 'Child', marker: {shapes: ['moon'], color: 'blue'}},
    {id: 'three', name: 'Child', marker: {shapes: ['circle'], color: 'teal'}, trashed: true},
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ok: true, json: async () => ({dependents})})),
  );
  const source = {...project, linked_children: 3};
  const onOpen = vi.fn();
  render(<LinkedDependents project={source} projects={[source]} busy={false} onOpen={onOpen} />);

  const first = await screen.findByRole('button', {
    name: 'Open Child',
    description: 'Rose marker: Star',
  });
  const second = screen.getByRole('button', {name: 'Open Child', description: 'Blue marker: Moon'});
  fireEvent.click(first);
  fireEvent.click(second);
  expect(onOpen.mock.calls).toEqual([['one'], ['two']]);
  const trashed = screen.getByRole('img', {name: 'Teal marker: Circle'}).closest('li')!;
  expect(trashed.textContent).toContain('Child');
  expect(within(trashed).queryByRole('button')).toBeNull();
});

it('saves before confirmation and submits the version reviewed after saving', async () => {
  const requests: {url: string; body: any}[] = [];
  const events: string[] = [];
  let latestVersion = 'v1';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, opts: any = {}) => {
      requests.push({url, body: opts.body ? JSON.parse(opts.body) : null});
      const data = url.endsWith('/linked-state')
        ? {version: latestVersion, dependents: [], hidden: {cards: [], references: []}}
        : url.endsWith('/root')
          ? {id: 'root', name: 'Root', cards: [], assets: [], runs: []}
          : {};
      return {ok: true, json: async () => data};
    }),
  );
  const confirm = vi.spyOn(window, 'confirm').mockImplementation(() => {
    events.push('confirm');
    if (confirm.mock.calls.length === 2) latestVersion = 'v2';
    return confirm.mock.calls.length === 2;
  });
  const saveBeforeNavigation = vi.fn(async () => {
    events.push('save');
    return 'saved-version';
  });
  const refresh = vi.fn(async () => {});
  render(
    <LinkedVariantControls
      project={project}
      projects={[{id: 'root', name: 'Root'}]}
      busy={false}
      act={async (fn) => {
        await fn();
      }}
      refresh={refresh}
      saveBeforeNavigation={saveBeforeNavigation}
    />,
  );
  await screen.findByText('Linked to Root');
  fireEvent.click(screen.getByRole('button', {name: 'Clear overrides'}));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(requests.some((r) => r.url.endsWith('/linked-overrides/clear'))).toBe(false);
  fireEvent.click(screen.getByRole('button', {name: 'Clear overrides'}));
  await waitFor(() =>
    expect(requests.find((r) => r.url.endsWith('/linked-overrides/clear'))?.body).toEqual({
      expected_version: 'saved-version',
      confirmed: true,
    }),
  );
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(events).toEqual(['save', 'confirm', 'save', 'confirm']);
  expect(refresh).toHaveBeenCalledWith('child');
});

it('shows field provenance and sends an individual reset with the chain version', async () => {
  const requests: {url: string; body: any}[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, opts: any = {}) => {
      requests.push({url, body: opts.body ? JSON.parse(opts.body) : null});
      return {ok: true, json: async () => ({})};
    }),
  );
  const card = {
    id: 'projected',
    title: 'Portrait',
    prompt: '',
    provider: 'openai',
    parameters: {},
    workflow_id: null,
    parent_id: null,
    linked: {
      origin_id: 'origin',
      inherited: true,
      provenance: {
        owner: 'root',
        mode: 'local',
        fields: {prompt: {owner: 'child', mode: 'override'}},
      },
    },
  };
  render(
    <LinkedCardControls
      project={project}
      card={card}
      busy={false}
      act={async (fn) => {
        await fn();
      }}
      refresh={async () => {}}
    />,
  );
  fireEvent.click(screen.getByText('Inherited card settings'));
  expect(screen.getByText('Selected field: overridden here')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Reset field'}));
  await waitFor(() =>
    expect(requests[0]).toEqual({
      url: '/api/projects/child/linked-cards/projected/fields/prompt',
      body: {expected_version: 'v1', action: 'reset'},
    }),
  );
  fireEvent.change(screen.getByRole('combobox', {name: 'Card field'}), {
    target: {value: 'prompt_values'},
  });
  expect(screen.getByRole('option', {name: 'Prompt variables', selected: true})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Freeze field'}));
  fireEvent.click(screen.getByRole('button', {name: 'Reset field'}));
  const url = '/api/projects/child/linked-cards/projected/fields/prompt_values';
  await waitFor(() =>
    expect(requests.slice(1)).toEqual([
      {url, body: {expected_version: 'v1', action: 'freeze'}},
      {url, body: {expected_version: 'v1', action: 'reset'}},
    ]),
  );
});

it('explains that hidden local card changes are archived before detaching', async () => {
  const requests: {url: string; body: any}[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, opts: any = {}) => {
      requests.push({url, body: opts.body ? JSON.parse(opts.body) : null});
      const data = url.endsWith('/linked-state')
        ? {version: 'v2', dependents: [], hidden: {cards: [], references: []}}
        : url.endsWith('/root')
          ? {id: 'root', name: 'Root', cards: [], assets: [], runs: []}
          : {};
      return {ok: true, json: async () => data};
    }),
  );
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(
    <LinkedVariantControls
      project={project}
      projects={[{id: 'root', name: 'Root'}]}
      busy={false}
      act={async (fn) => {
        await fn();
      }}
      refresh={async () => {}}
      saveBeforeNavigation={async () => 'v2'}
    />,
  );
  await screen.findByText('Linked to Root');
  fireEvent.click(screen.getByRole('button', {name: 'Detach character'}));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenLastCalledWith(
    expect.stringContaining('Hidden cards with local changes will be kept in the archive.'),
  );
  expect(requests.some((item) => item.url.endsWith('/detach-linked'))).toBe(false);
  fireEvent.click(screen.getByRole('button', {name: 'Detach character'}));
  await waitFor(() =>
    expect(requests.find((item) => item.url.endsWith('/detach-linked'))?.body).toEqual({
      expected_version: 'v2',
    }),
  );
});

it('updates dependent marker after projects refresh', async () => {
  const source = {...project, linked_children: 1};
  let child: ProjectSummary = {
    id: 'one',
    name: 'Child',
    marker: {shapes: ['star'], color: 'rose'},
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ok: true, json: async () => ({dependents: [child]})})),
  );
  const view = () => (
    <LinkedDependents
      project={{...source}}
      projects={[source, child]}
      busy={false}
      onOpen={vi.fn()}
    />
  );
  const {rerender} = render(view());
  await screen.findByRole('button', {description: 'Rose marker: Star'});
  child = {...child, name: 'Updated', marker: {shapes: ['moon'], color: 'blue'}};
  rerender(view());
  await screen.findByRole('button', {name: 'Open Updated', description: 'Blue marker: Moon'});
});
