// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {CharacterSidebarSections} from './CharacterSidebarSections';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function sidebar(roles: string[]) {
  return (
    <CharacterSidebarSections
      settings={{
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
      act={vi.fn()}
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
