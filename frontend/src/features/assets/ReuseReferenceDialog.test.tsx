// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {ReuseReferenceDialog} from './ReuseReferenceDialog';
import {referencePolicy} from './referenceCapacity';

afterEach(cleanup);

it('applies composition mappings per card and replaces a shared layout at capacity', () => {
  const cards = ['mapped', 'unmapped'].map((id) => ({
    id,
    title: id,
    provider: 'comfyui',
    workflow_id: id,
  }));
  const policy = referencePolicy(
    cards,
    {openai_model: null},
    [],
    [
      {
        id: 'mapped',
        name: 'Mapped',
        graph: {},
        outputs: [],
        mappings: {composition: ['1', 'image'], style: ['2', 'image']},
      },
      {id: 'unmapped', name: 'Unmapped', graph: {}, outputs: [], mappings: {style: ['2', 'image']}},
    ],
  );
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'new', role: 'output', name: 'New', path: 'new.png'}}
      cards={cards}
      references={[{id: 'layout', role: 'composition', name: 'Layout', path: 'old.png'}]}
      supportedRolesForCard={policy.supportedReferenceRolesForCard}
      referenceLimitForCard={policy.referenceLimitForCard}
      totalLimit={1}
      defaultTargetCardId="unmapped"
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  const unmapped = screen.getByRole('option', {name: 'unmapped'});
  expect(unmapped).toHaveAttribute('aria-disabled', 'false');
  expect(unmapped).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(unmapped);
  expect(unmapped).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('radio', {name: 'Project-wide'}));
  expect(screen.queryByRole('radio', {name: /Composition reference/})).toBeNull();
  expect(screen.getByText(/Every card must support composition/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', {name: 'This card'}));
  fireEvent.click(screen.getByRole('radio', {name: /Composition reference/}));
  const unsupportedUnmapped = screen.getByRole('option', {name: 'unmapped'});
  expect(unsupportedUnmapped).toHaveAttribute('aria-disabled', 'true');
  expect(unsupportedUnmapped).toHaveAttribute('aria-selected', 'false');
  expect(unsupportedUnmapped).toHaveAccessibleDescription(/Composition reference unsupported/);
  fireEvent.click(screen.getByRole('option', {name: 'mapped'}));
  expect(screen.getByRole('radio', {name: /Composition reference/})).toBeChecked();
  expect(screen.getByRole('option', {name: 'mapped'})).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByText(/Composition reference: 1\/1 · Replaces existing/)).toBeInTheDocument();
  expect(screen.queryByRole('heading', {name: 'References to remove'})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Use reference'}));
  expect(onConfirm).toHaveBeenCalledWith('composition', 'mapped', []);
});

it('requires a new target when switching between disjoint workflow roles', () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[
        {id: 'style', title: 'Portrait', model: 'Watercolor'},
        {id: 'character', title: 'Portrait', tags: ['hero']},
      ]}
      archivedCards={[{id: 'old', title: 'Old portrait'}]}
      defaultTargetCardId="character"
      references={[]}
      supportedRolesForCard={(id) => (id === 'style' ? ['style'] : ['character'])}
      referenceLimitForCard={(_, role) => (role === 'style' ? 1 : 3)}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  const search = screen.getByRole('combobox', {name: 'Target card'});
  expect(search).toHaveFocus();
  const [hero, style] = screen.getAllByRole('option');
  expect(hero).toHaveAttribute('aria-selected', 'true');
  expect(style).toHaveAttribute('aria-disabled', 'true');
  expect(style).toHaveAccessibleDescription(/Character reference unsupported/);
  fireEvent.click(style);
  expect(hero).toHaveAttribute('aria-selected', 'true');
  expect(style).toHaveAttribute('aria-selected', 'false');
  fireEvent.click(screen.getByRole('checkbox', {name: 'Archived (1)'}));
  expect(screen.getByRole('option', {name: 'Old portrait'})).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  fireEvent.click(screen.getByRole('radio', {name: /Style reference/}));
  expect(hero).toHaveAttribute('aria-selected', 'false');
  expect(style).toHaveAttribute('aria-disabled', 'false');
  fireEvent.click(style);
  expect(style).toHaveAttribute('aria-selected', 'true');
  const submit = screen.getByRole('button', {name: 'Use reference'});
  expect(submit).toBeEnabled();
  fireEvent.change(search, {target: {value: 'watercolor'}});
  fireEvent.keyDown(search, {key: 'Enter'});
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('style', 'style', []);
});

it('clears an incompatible target rather than changing roles implicitly', () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[
        {id: 'style', title: 'Watercolor'},
        {id: 'character', title: 'Hero'},
      ]}
      defaultTargetCardId="character"
      references={[]}
      supportedRolesForCard={(id) => (id === 'style' ? ['style'] : ['character'])}
      referenceLimitForCard={() => 3}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );

  fireEvent.click(screen.getByRole('radio', {name: /Style reference/}));
  expect(screen.queryByRole('option', {name: 'Hero'})).toHaveAttribute('aria-selected', 'false');
  expect(screen.getByRole('option', {name: 'Hero'})).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('option', {name: 'Watercolor'})).toHaveAttribute(
    'aria-disabled',
    'false',
  );
  expect(screen.getByRole('button', {name: 'Use reference'})).toBeDisabled();

  fireEvent.click(screen.getByRole('option', {name: 'Watercolor'}));
  fireEvent.click(screen.getByRole('radio', {name: /Character reference/}));
  expect(screen.queryByRole('option', {name: 'Watercolor'})).toHaveAttribute(
    'aria-selected',
    'false',
  );
  expect(screen.getByRole('option', {name: 'Hero'})).toHaveAttribute('aria-disabled', 'false');
  expect(screen.getByRole('button', {name: 'Use reference'})).toBeDisabled();

  fireEvent.click(screen.getByRole('option', {name: 'Hero'}));
  fireEvent.click(screen.getByRole('button', {name: 'Use reference'}));
  expect(onConfirm).toHaveBeenCalledWith('character', 'character', []);
});

it('distinguishes full cards from unsupported cards and preserves explicit removal', () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[
        {id: 'full', title: 'Full'},
        {id: 'open', title: 'Open'},
      ]}
      defaultTargetCardId="open"
      references={['One', 'Two'].map((name) => ({
        id: name,
        role: 'character',
        card_id: 'full',
        name,
        path: name,
      }))}
      supportedRolesForCard={() => ['character']}
      referenceLimitForCard={() => 2}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  expect(screen.getAllByRole('option')[0]).toHaveAccessibleName('Open');
  expect(screen.getByRole('option', {name: 'Full'})).toHaveAccessibleDescription(
    /2\/2.*removal required/,
  );
  const filter = screen.getByRole('checkbox', {name: 'Compatible only'});
  fireEvent.click(filter);
  expect(screen.queryByRole('option', {name: 'Full'})).not.toBeInTheDocument();
  fireEvent.click(filter);
  fireEvent.click(screen.getByRole('option', {name: 'Full'}));
  expect(screen.getByRole('heading', {name: 'References to remove'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Use reference'}));
  expect(onConfirm).toHaveBeenCalledWith('character', 'full', ['One']);
});

it('replaces a singleton role without a removal prompt', async () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[{id: 'portrait', title: 'Portrait'}]}
      references={[{id: 'existing', role: 'character', name: 'Existing', path: 'existing.png'}]}
      supportedRolesForCard={() => ['character']}
      referenceLimitForCard={() => 1}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  const button = screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'});
  expect(button.disabled).toBe(false);
  expect(screen.queryByRole('heading', {name: 'References to remove'})).not.toBeInTheDocument();
  fireEvent.submit(button.form!);
  expect(onConfirm).toHaveBeenCalledWith('character', 'portrait', []);
});

it('can submit a project-wide reference', () => {
  const onConfirm = vi.fn(async () => {});
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[{id: 'portrait', title: 'Portrait'}]}
      references={[]}
      supportedRolesForCard={() => ['source', 'character', 'style']}
      referenceLimitForCard={() => 3}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );

  fireEvent.click(screen.getByRole('radio', {name: /Project-wide/}));
  fireEvent.submit(screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'}).form!);

  expect(onConfirm).toHaveBeenCalledWith('character', null, []);
});

it('requires a removal at a higher role cap and warns when selecting extra references', () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'new-image', role: 'output', name: 'New image', path: 'new.png'}}
      cards={[{id: 'portrait', title: 'Portrait'}]}
      references={[
        {id: 'one', role: 'character', name: 'One', path: 'one.png'},
        {id: 'two', role: 'character', name: 'Two', path: 'two.png'},
      ]}
      supportedRolesForCard={() => ['character']}
      referenceLimitForCard={() => 2}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );

  const submit = screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'});
  expect(submit.disabled).toBe(true);
  const choices = screen.getAllByRole('button', {name: /One|Two/});
  fireEvent.click(choices[0]);
  expect(submit.disabled).toBe(false);
  fireEvent.click(choices[1]);
  expect(screen.getByText(/extra selected references will also be removed/i)).toBeInTheDocument();
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('character', 'portrait', ['one', 'two']);
});

it('shows separate role galleries when only the overall cap is reached', () => {
  render(
    <ReuseReferenceDialog
      asset={{id: 'new-image', role: 'output', name: 'New image', path: 'new.png'}}
      cards={[{id: 'portrait', title: 'Portrait'}]}
      references={[
        {id: 'source', role: 'source', name: 'Source', path: 'source.png'},
        {id: 'style', role: 'style', name: 'Style', path: 'style.png'},
      ]}
      supportedRolesForCard={() => ['source', 'character', 'style']}
      referenceLimitForCard={() => 3}
      totalLimit={2}
      onClose={vi.fn()}
      onConfirm={vi.fn()}
    />,
  );

  fireEvent.click(screen.getByRole('radio', {name: /Project-wide/}));
  expect(screen.getByRole('heading', {name: 'Generation source'})).toBeInTheDocument();
  expect(screen.getByRole('heading', {name: 'Character reference'})).toBeInTheDocument();
  expect(screen.getByRole('heading', {name: 'Style reference'})).toBeInTheDocument();
});

it('requires removals for each card when project-wide workflow limits differ', () => {
  const onConfirm = vi.fn(async () => {});
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[
        {id: 'single', title: 'Single'},
        {id: 'multiple', title: 'Multiple'},
      ]}
      references={[
        {id: 'single-ref', role: 'character', name: 'Single ref', path: 'a.png', card_id: 'single'},
        {id: 'one', role: 'character', name: 'One', path: 'b.png', card_id: 'multiple'},
        {id: 'two', role: 'character', name: 'Two', path: 'c.png', card_id: 'multiple'},
        {id: 'three', role: 'character', name: 'Three', path: 'd.png', card_id: 'multiple'},
      ]}
      supportedRolesForCard={() => ['character']}
      referenceLimitForCard={(cardId) => (cardId === 'single' ? 1 : 3)}
      totalLimit={10}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );

  fireEvent.click(screen.getByRole('radio', {name: /Project-wide/}));
  expect(screen.getByRole('heading', {name: 'References to remove'})).toBeInTheDocument();
  const submit = screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'});
  expect(submit.disabled).toBe(true);
  const singleRef = screen.getByRole('button', {name: /Single ref/});
  expect(singleRef).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(singleRef);
  expect(submit.disabled).toBe(true);
  fireEvent.click(singleRef);
  fireEvent.click(screen.getByRole('button', {name: /One/}));
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('character', null, ['one']);
});

it('allows removing an override and the project reference it hides', () => {
  const onConfirm = vi.fn(async () => {});
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[{id: 'card', title: 'Card'}]}
      references={[
        {id: 'shared', role: 'source', name: 'Shared source', path: 'a.png'},
        {id: 'local', role: 'source', name: 'Card source', path: 'b.png', card_id: 'card'},
      ]}
      fixedRole="style"
      supportedRolesForCard={() => ['source', 'style']}
      referenceLimitForCard={() => 1}
      totalLimit={1}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  const submit = screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'});
  fireEvent.click(screen.getByRole('button', {name: /Card source/}));
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: /Shared source/}));
  expect(submit.disabled).toBe(false);
  expect(
    screen.queryByText(/extra selected references will also be removed/i),
  ).not.toBeInTheDocument();
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('style', null, ['local', 'shared']);
});

it('offers shared references when the project is full but overrides keep each card below the cap', () => {
  const onConfirm = vi.fn(async () => {});
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[{id: 'card', title: 'Card'}]}
      references={[
        {id: 'shared-one', role: 'character', name: 'Shared one', path: 'a.png'},
        {id: 'shared-two', role: 'character', name: 'Shared two', path: 'b.png'},
        {id: 'local', role: 'character', name: 'Override', path: 'c.png', card_id: 'card'},
      ]}
      fixedRole="style"
      supportedRolesForCard={() => ['character', 'style']}
      referenceLimitForCard={() => 1}
      totalLimit={2}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  const submit = screen.getByRole<HTMLButtonElement>('button', {name: 'Use reference'});
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: /Shared one/}));
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('style', null, ['shared-one']);
});

it('requires an explicit shared removal when a single-slot card uses its own override', () => {
  const onConfirm = vi.fn();
  render(
    <ReuseReferenceDialog
      asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
      cards={[
        {id: 'single', title: 'Single'},
        {id: 'multi', title: 'Multi'},
      ]}
      references={[
        {id: 'local', role: 'character', name: 'Override', path: 'a.png', card_id: 'single'},
        ...['One', 'Two', 'Three'].map((name) => ({id: name, role: 'character', name, path: name})),
      ]}
      supportedRolesForCard={() => ['character']}
      referenceLimitForCard={(id) => (id === 'single' ? 1 : 3)}
      projectRoleLimits={{character: 3}}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  fireEvent.click(screen.getByRole('radio', {name: /Project-wide/}));
  const submit = screen.getByRole('button', {name: 'Use reference'});
  expect(submit).toBeDisabled();
  expect(screen.queryByText(/This replaces the current reference/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: /One/}));
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('character', null, ['One']);
});

it('keeps a composition override when only another card needs space', () => {
  const onConfirm = vi.fn();
  const cards = ['A', 'B'].map((id) => ({id, title: id, provider: 'openai', workflow_id: null}));
  const policy = referencePolicy(cards, {openai_model: null}, [], []);
  render(
    <ReuseReferenceDialog
      asset={{id: 'new', role: 'output', name: 'New', path: 'new.png'}}
      cards={cards}
      references={[
        {id: 'source', role: 'source', name: 'Source', path: 'source.png'},
        ...['One', 'Two', 'Three'].map((name) => ({id: name, role: 'character', name, path: name})),
        {id: 'layout', role: 'composition', name: 'Layout', path: 'a.png', card_id: 'A'},
        {id: 'style', role: 'style', name: 'Palette', path: 'b.png', card_id: 'B'},
      ]}
      supportedRolesForCard={policy.supportedReferenceRolesForCard}
      referenceLimitForCard={policy.referenceLimitForCard}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  fireEvent.click(screen.getByRole('radio', {name: 'Project-wide'}));
  fireEvent.click(screen.getByRole('radio', {name: /Composition reference/}));
  expect(screen.getByRole('button', {name: /Layout/})).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', {name: /Palette/}));
  fireEvent.click(screen.getByRole('button', {name: 'Use reference'}));
  expect(onConfirm).toHaveBeenCalledWith('composition', null, ['style']);
});

it('does not preselect card references for project-wide removals', () => {
  const cards = ['A', 'B'].map((id) => ({id, title: id, provider: 'openai', workflow_id: null}));
  const policy = referencePolicy(cards, {openai_model: null}, [], []);
  render(
    <ReuseReferenceDialog
      asset={{id: 'new', role: 'output', name: 'New', path: 'new.png'}}
      cards={cards}
      references={[
        {id: 'shared', role: 'source', name: 'Shared', path: 'shared.png'},
        ...['Keep', 'One', 'Two'].map((id) => ({id, role: 'character', name: id, path: id})),
        {id: 'override', role: 'character', name: 'Override', path: 'override.png', card_id: 'A'},
      ]}
      supportedRolesForCard={policy.supportedReferenceRolesForCard}
      referenceLimitForCard={policy.referenceLimitForCard}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('radio', {name: 'Project-wide'}));
  expect(screen.queryByRole('button', {name: /Override/})).toBeNull();
});

it('does not offer the reused image as a removal candidate', () => {
  const onConfirm = vi.fn();
  const cards = [{id: 'A', title: 'A', provider: 'openai', workflow_id: null}];
  const policy = referencePolicy(cards, {openai_model: null}, [], []);
  render(
    <ReuseReferenceDialog
      asset={{id: 'layout', role: 'composition', name: 'Layout', path: 'layout.png'}}
      cards={cards}
      references={[
        {id: 'layout', role: 'composition', name: 'Layout', path: 'layout.png'},
        ...['source', 'One', 'Two', 'Three'].map((id, index) => ({
          id,
          role: index ? 'character' : 'source',
          name: id,
          path: id,
        })),
      ]}
      supportedRolesForCard={policy.supportedReferenceRolesForCard}
      referenceLimitForCard={policy.referenceLimitForCard}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  fireEvent.click(screen.getByRole('radio', {name: 'Project-wide'}));
  fireEvent.click(screen.getByRole('radio', {name: /Composition reference/}));
  expect(screen.queryByRole('button', {name: /Layout/})).toBeNull();
});

it('counts the reused image toward capacity but never offers it for removal', () => {
  const onConfirm = vi.fn();
  const asset = {id: 'layout', role: 'composition', name: 'Layout', path: 'layout.png'};
  render(
    <ReuseReferenceDialog
      asset={asset}
      cards={[{id: 'A', title: 'Portrait'}]}
      references={[asset, {id: 'source', role: 'source', name: 'Source', path: 'source.png'}]}
      supportedRolesForCard={() => ['source', 'composition', 'style']}
      referenceLimitForCard={() => 1}
      totalLimit={2}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  fireEvent.click(screen.getByRole('radio', {name: /Style reference/}));
  const submit = screen.getByRole('button', {name: 'Use reference'});
  expect(submit).toBeDisabled();
  expect(screen.queryByRole('button', {name: /Layout/})).toBeNull();
  fireEvent.click(screen.getByRole('radio', {name: 'Project-wide'}));
  expect(screen.queryByRole('button', {name: /Layout/})).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: /Source/}));
  fireEvent.click(submit);
  expect(onConfirm).toHaveBeenCalledWith('style', null, ['source']);
});

it('skips the reused image when suggesting a card-specific removal', () => {
  const onConfirm = vi.fn();
  const asset = {id: 'one', role: 'character', name: 'One', path: 'one.png', card_id: 'A'};
  render(
    <ReuseReferenceDialog
      asset={asset}
      cards={[{id: 'A', title: 'Portrait'}]}
      references={[asset, {...asset, id: 'two', name: 'Two'}]}
      supportedRolesForCard={() => ['character']}
      referenceLimitForCard={() => 2}
      totalLimit={5}
      onClose={vi.fn()}
      onConfirm={onConfirm}
    />,
  );
  expect(screen.queryByRole('button', {name: /One/})).toBeNull();
  expect(screen.getByRole('button', {name: /Two/})).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', {name: 'Use reference'}));
  expect(onConfirm).toHaveBeenCalledWith('character', 'A', ['two']);
});

it.each(['unsupported', 'missing'])(
  'requires an explicit target when the originating card is %s',
  (defaultTargetCardId) => {
    const onConfirm = vi.fn();
    render(
      <ReuseReferenceDialog
        asset={{id: 'image', role: 'output', name: 'Image', path: 'image.png'}}
        cards={[
          {id: 'unsupported', title: 'Text only'},
          {id: 'other', title: 'Watercolor'},
        ]}
        defaultTargetCardId={defaultTargetCardId}
        references={[]}
        supportedRolesForCard={(id) => (id === 'other' ? ['style'] : [])}
        referenceLimitForCard={(id, role) => (id === 'other' && role === 'style' ? 1 : 0)}
        totalLimit={5}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );
    const submit = screen.getByRole('button', {name: 'Use reference'});
    expect(submit).toBeDisabled();
    expect(screen.getByRole('radio', {name: /Style reference/})).toBeChecked();
    const target = screen.getByRole('option', {name: 'Watercolor'});
    expect(target).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(target);
    fireEvent.click(submit);
    expect(onConfirm).toHaveBeenCalledWith('style', 'other', []);
  },
);
