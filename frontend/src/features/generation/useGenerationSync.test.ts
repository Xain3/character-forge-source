// @vitest-environment jsdom
import {useState} from 'react';
import {act, renderHook} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import type {Project} from '../../workspace/workspaceTypes';
import {useGenerationSync} from './useGenerationSync';

afterEach(() => vi.unstubAllGlobals());

it('patches running progress without refetching or overwriting drafts and ignores stale streams', async () => {
  const streams: {onmessage?: (event: MessageEvent) => Promise<void>}[] = [];
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage?: (event: MessageEvent) => Promise<void>;
      constructor() {
        streams.push(this);
      }
      close() {}
    },
  );
  const refresh = vi.fn(async () => {});
  const {result, unmount} = renderHook(() => {
    const [project, setProject] = useState<Project | null>({
      id: 'p',
      name: 'Portrait',
      instructions: 'draft',
      cards: [],
      assets: [],
      runs: [
        {
          id: 'job',
          card_id: 'card',
          title: 'Pose',
          status: 'running',
          message: 'Started',
          selected: null,
          outputs: [],
          snapshot: {prompt: 'saved'},
        },
      ],
    });
    useGenerationSync('p', {
      refresh,
      refreshDeveloperMode: async () => {},
      setProject,
      getActiveProject: () => 'p',
    });
    return project;
  });
  const send = async (data: unknown) => {
    await act(async () =>
      streams[0].onmessage?.(new MessageEvent('message', {data: JSON.stringify(data)})),
    );
  };
  await send({progress: [{id: 'job', message: 'Sampling', percent: 42, preview_version: 2}]});
  expect(refresh).not.toHaveBeenCalled();
  expect(result.current).toMatchObject({
    instructions: 'draft',
    runs: [{message: 'Sampling', percent: 42, preview_version: 2, snapshot: {prompt: 'saved'}}],
  });
  await send([]);
  expect(refresh).toHaveBeenCalledTimes(1);
  unmount();
  await send([]);
  expect(refresh).toHaveBeenCalledTimes(1);
});
