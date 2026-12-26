// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {CharacterSidebarSections} from './CharacterSidebarSections';
import {CharacterProfile} from './CharacterProfile';
import type {Asset} from '../../workspace/workspaceTypes';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function sidebar(
  roles: string[],
  order: 'hybrid' | 'images_first' | 'instructions_first' = 'hybrid',
) {
  return (
    <CharacterSidebarSections
      project={{instructions: 'Use warm light', description: 'Courier', personality: ' '}}
      settings={{
        sidebar_order: order,
        instructions: '',
        comfyui_url: '',
        openai_model: null,
        open_character_on_startup: true,
        reference_limits: {source: 1, character: 3, style: 1, composition: 1},
        total_reference_limit: 5,
      }}
      busy={false}
      sharedReferences={roles.map((role, i) => ({
        role,
        id: String(i),
        name: role + i + '.png',
        path: '',
      }))}
      supportsSharedComposition
      uploadNeedsRemoval={() => roles.length >= 5}
      upload={vi.fn()}
      replaceReference={vi.fn()}
      removeReference={vi.fn()}
      act={async (fn) => {
        await fn();
      }}
    >
      <textarea />
    </CharacterSidebarSections>
  );
}

it('keeps focus on the character upload as thumbnails appear', () => {
  const view = render(sidebar([]));
  const input = screen.getByText('Character references').querySelector('input')!;
  input.focus();
  for (const roles of [['character'], ['character', 'character']]) {
    view.rerender(sidebar(roles));
    expect(input).toHaveFocus();
  }
});

it('includes each visible compact label in its upload name', () => {
  render(sidebar([]));
  expect(screen.queryByText('No slots available')).toBeNull();
  for (const label of [
    'Add source image',
    'Character references',
    'Style reference',
    'Composition reference',
  ]) {
    expect(screen.getByText(label).querySelector('input')).toHaveAccessibleName(
      new RegExp(label, 'i'),
    );
  }
});

const full = ['source', 'character', 'character', 'style', 'composition'];
it('identifies each replacement by role and filename', () => {
  render(sidebar(full));
  full.forEach((role, i) => {
    const name = 'Replace ' + role + ' image: ' + role + i + '.png';
    expect(screen.getByLabelText(name).closest('label')).toHaveAttribute('title', name);
  });
});

it('keeps the shared limit visible with the section closed and updates it after removal', () => {
  const view = render(sidebar(full));
  const toggle = screen.getByRole('button', {name: 'Additional references'});
  const header = within(toggle.parentElement!);
  expect(screen.getByText('2/3')).toBeVisible();
  expect(header.getByText('5/5')).toBeVisible();
  fireEvent.click(toggle);
  expect(header.getByText('5/5')).toBeVisible();
  view.rerender(sidebar(full.slice(1)));
  expect(header.getByText('4/5')).toBeVisible();
});

function mobileViewport() {
  const media = Object.assign(new EventTarget(), {matches: true});
  vi.stubGlobal('matchMedia', (query: string) => {
    expect(query).toBe('(max-width: 720px)');
    return media;
  });
  return (matches: boolean) => {
    act(() => {
      media.matches = matches;
      media.dispatchEvent(new Event('change'));
    });
  };
}

function section(name: string) {
  return screen.getByRole('button', {name});
}

it.each(['hybrid', 'instructions_first', 'images_first'] as const)(
  'uses mobile defaults for %s and keeps all reference controls reachable',
  (order) => {
    mobileViewport();
    render(sidebar(full, order));
    const source = section('Source image');
    expect(source).toHaveAttribute('aria-expanded', String(order === 'images_first'));
    expect(section('Profile and instructions')).toHaveAttribute('aria-expanded', 'true');
    expect(section('Additional references')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('5/5')).toBeVisible();
    if (order !== 'images_first') fireEvent.click(source);
    fireEvent.click(section('Additional references'));
    expect(screen.getAllByRole('img')).toHaveLength(5);
  },
);

it('keeps desktop choices across resizing and restores mobile choices after remount', () => {
  localStorage.setItem('character-forge:sidebar-sections', JSON.stringify({instructions: false}));
  const resize = mobileViewport();
  const view = render(sidebar([]));
  fireEvent.click(section('Additional references'));
  resize(false);
  expect(section('Profile and instructions')).toHaveAttribute('aria-expanded', 'false');
  expect(section('Source image')).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(section('Additional references'));
  resize(true);
  expect(section('Additional references')).toHaveAttribute('aria-expanded', 'true');
  expect(section('Profile and instructions')).toHaveAttribute('aria-expanded', 'true');
  view.unmount();
  render(sidebar([]));
  expect(section('Additional references')).toHaveAttribute('aria-expanded', 'true');
  resize(false);
  expect(section('Additional references')).toHaveAttribute('aria-expanded', 'false');
});

it('shows only populated field names when the editor is collapsed', () => {
  render(sidebar([]));
  fireEvent.click(section('Profile and instructions'));
  expect(screen.getByText('Description and Generation instructions')).toBeVisible();
  expect(screen.queryByText(/Courier|Use warm light/)).toBeNull();
  fireEvent.click(section('Profile and instructions'));
  expect(screen.queryByText('Description and Generation instructions')).toBeNull();
});

it('blocks repeat uploads while busy even if the source section is reopened', () => {
  mobileViewport();
  const {props} = sidebar([]);
  const view = render(<CharacterSidebarSections {...props} busy />);
  expect(screen.getByLabelText('Add source image')).toBeDisabled();
  fireEvent.click(section('Source image'));
  expect(screen.getByLabelText('Add source image')).toBeDisabled();
  view.rerender(<CharacterSidebarSections {...props} busy={false} />);
  expect(screen.getByLabelText('Add source image')).toBeEnabled();
});

it('updates both summaries when switching characters and editing the profile', () => {
  const {props} = sidebar([]);
  function character(id: string, description: string, personality: string, instructions: string) {
    const project = {
      id,
      name: id,
      description,
      personality,
      instructions,
      cards: [],
      assets: [],
      runs: [],
    };
    return (
      <CharacterSidebarSections {...props} project={project}>
        <CharacterProfile key={id} project={project} onChange={vi.fn()} onSave={vi.fn()} />
      </CharacterSidebarSections>
    );
  }
  const view = render(character('a', 'Courier', ' ', 'Warm light'));
  const summary = () => within(screen.getByText('Character profile').closest('summary')!);
  expect(summary().getByText('Description')).toBeVisible();
  expect(summary().queryByText(/Generation instructions/)).toBeNull();
  fireEvent.click(section('Profile and instructions'));
  view.rerender(character('b', '', 'Quiet', ''));
  expect(screen.getByText('Personality')).toBeVisible();
  expect(screen.queryByText(/Description/)).toBeNull();
  fireEvent.click(section('Profile and instructions'));
  expect(summary().getByText('Personality')).toBeVisible();
  view.rerender(character('b', '', ' ', 'Lighting'));
  expect(summary().queryByText(/Personality|Generation instructions/)).toBeNull();
});

it('marks inherited previews in both collapsed sections', () => {
  mobileViewport();
  const {props} = sidebar(['source', 'style', 'composition']);
  const refs = props.sharedReferences.map((asset: Asset) => ({
    ...asset,
    linked: {origin_id: asset.id, inherited: asset.id !== '2'},
  }));
  render(<CharacterSidebarSections {...props} sharedReferences={refs} />);
  expect(screen.getAllByRole('img', {name: /Inherited/})).toHaveLength(2);
  expect(screen.getByRole('img', {name: /composition2.png/})).not.toHaveAccessibleName(/Inherited/);
});

it('keeps collapsed previews in sync with the current attachments', () => {
  mobileViewport();
  const view = render(sidebar(full));
  expect(screen.getByRole('img', {name: 'source0.png'})).toBeVisible();
  expect(screen.getAllByRole('img')).toHaveLength(5);
  expect(screen.getByText('5/5')).toBeVisible();
  view.rerender(sidebar(['style']));
  expect(screen.getAllByRole('img')).toHaveLength(1);
  expect(screen.getByRole('img', {name: /style0.png/})).toBeVisible();
  expect(screen.getByLabelText('Add source image')).toBeInTheDocument();
  view.rerender(sidebar([]));
  expect(screen.queryByRole('img')).toBeNull();
});

it('respects the shared limit when adding a source from the closed header', () => {
  mobileViewport();
  const view = render(sidebar(['character', 'character', 'character', 'style', 'composition']));
  expect(screen.queryByLabelText('Add source image')).toBeNull();
  expect(screen.getByText('No slots available')).toBeVisible();
  const empty = sidebar([]);
  view.rerender(empty);
  const file = new File(['image'], 'fox.png', {type: 'image/png'});
  screen.getByLabelText('Add source image').focus();
  fireEvent.change(screen.getByLabelText('Add source image'), {target: {files: [file]}});
  expect(section('Source image')).toHaveFocus();
  expect(empty.props.upload).toHaveBeenCalledWith('source', file);
  expect(section('Source image')).toHaveAttribute('aria-expanded', 'false');
});
