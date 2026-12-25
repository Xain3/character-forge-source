// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {afterEach, expect, it, vi} from 'vitest';
import {CardPicker} from './CardPicker';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cards = [
  {id: 'full', title: 'Full', status: '3/3', disabled: true},
  {id: 'a', title: 'Portrait', model: 'Alpha', thumbnail: '/preview'},
  {id: 'old', title: 'Original', archived: true},
  {id: 'replace', title: 'Replace', incompatible: true, status: 'Remove first'},
  {id: 'b', title: 'Portrait', tags: ['Forest']},
];

const props = {cards, selectionMode: 'single' as const, label: 'Target', selectedIds: ['a']};

it('keeps board order within compatibility groups and preserves filtered selections', () => {
  const onChange = vi.fn();
  render(<CardPicker {...props} onChange={onChange} />);
  const options = screen.getAllByRole('option');
  expect(options.map((row) => row.textContent)).toEqual([
    'PortraitAlpha',
    'Portrait#Forest',
    'Full3/3',
    'ReplaceRemove first',
  ]);
  expect(options[0]).toHaveAttribute('aria-selected', 'true');
  expect(options[2]).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(options[2]);
  fireEvent.click(screen.getByLabelText('Compatible only'));
  expect(screen.getAllByRole('option')).toHaveLength(2);
  fireEvent.click(screen.getByLabelText('Archived (1)'));
  expect(screen.getByRole('option', {name: 'Original'})).toHaveAccessibleDescription('Archived');
  const search = screen.getByRole('combobox', {name: 'Target'});
  fireEvent.change(search, {target: {value: ' #forest '}});
  expect(screen.getByRole('option')).toHaveAccessibleDescription('#Forest');
  expect(screen.getByText('Selected: Portrait')).toBeVisible();
  fireEvent.change(search, {target: {value: 'ALPHA'}});
  expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true');
  fireEvent.change(search, {target: {value: 'unknown'}});
  expect(screen.getByRole('status')).toHaveTextContent('No matching cards');
  expect(search).not.toHaveAttribute('aria-activedescendant');
  fireEvent.keyDown(search, {key: 'Enter'});
  fireEvent.keyDown(search, {key: 'Escape'});
  expect(search).toHaveValue('');
  expect(onChange).not.toHaveBeenCalled();
});

it('navigates enabled options without committing until Enter and allows removable incompatibilities', () => {
  const onChange = vi.fn();
  render(<CardPicker {...props} onChange={onChange} />);
  const search = screen.getByRole('combobox');
  search.focus();
  fireEvent.keyDown(search, {key: 'ArrowDown'});
  expect(search).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1].id);
  fireEvent.keyDown(search, {key: 'ArrowDown'});
  expect(search).toHaveAttribute(
    'aria-activedescendant',
    screen.getByRole('option', {name: 'Replace'}).id,
  );
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyDown(search, {key: 'Enter'});
  expect(onChange).toHaveBeenCalledWith(['replace']);
  fireEvent.keyDown(search, {key: 'ArrowUp'});
  fireEvent.keyDown(search, {key: 'Enter'});
  expect(onChange).toHaveBeenLastCalledWith(['b']);
  expect(search).toHaveFocus();
});

function mockLayout() {
  const pointer = Object.assign(new EventTarget(), {matches: true});
  vi.stubGlobal('matchMedia', () => pointer);
  let resize!: (width: number) => void;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = (width) =>
          act(() =>
            callback([{contentRect: {width}} as ResizeObserverEntry], this as ResizeObserver),
          );
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  return {pointer, resize: (width: number) => resize(width)};
}

it('uses unfiltered, non-archived count at the exact strip boundary and responds to pointer changes', () => {
  const {pointer, resize} = mockLayout();
  const onChange = vi.fn();
  render(<CardPicker {...props} onChange={onChange} />);
  resize(431);
  const input = screen.getByRole('combobox');
  fireEvent.change(input, {target: {value: 'alpha'}});
  expect(screen.getByRole('option')).toBeVisible();
  resize(432);
  expect(screen.getByRole('radio')).toBeChecked();
  fireEvent.keyDown(input, {key: 'Escape'});
  expect(input).toHaveValue('');
  const [first, second, disabled] = screen.getAllByRole('radio');
  expect(first).toHaveAttribute('tabindex', '0');
  expect(disabled).toBeDisabled();
  fireEvent.keyDown(first, {key: 'ArrowRight'});
  expect(second).toHaveFocus();
  fireEvent.keyDown(second, {key: 'ArrowLeft'});
  expect(first).toHaveFocus();
  fireEvent.click(first);
  expect(onChange).toHaveBeenCalledWith(['a']);
  expect(fireEvent.keyDown(first, {key: 'Escape'})).toBe(true);
  pointer.matches = false;
  act(() => {
    pointer.dispatchEvent(new Event('change'));
  });
  expect(screen.getByRole('listbox')).toBeVisible();
});

it('keeps short lists inline on a narrow viewport even with a fine pointer', () => {
  vi.stubGlobal('innerWidth', 375);
  const {resize} = mockLayout();
  render(<CardPicker {...props} cards={cards.slice(0, 2)} onChange={vi.fn()} />);
  resize(330);
  expect(screen.getByRole('listbox')).toBeVisible();
});

it('keeps native checkbox selections independent from sibling accessories and hidden cards', () => {
  mockLayout();
  const onChange = vi.fn();
  render(
    <CardPicker
      {...props}
      selectionMode="multiple"
      selectedIds={['old', 'a']}
      onChange={onChange}
      renderItemAccessory={(id) => (
        <select aria-label={`Revision ${id}`}>
          <option>1</option>
        </select>
      )}
    />,
  );
  const list = within(screen.getByRole('group', {name: 'Target'}));
  const [first, second, disabled] = list.getAllByRole('checkbox');
  expect(first).toBeChecked();
  expect(disabled).toBeDisabled();
  fireEvent.click(list.getByLabelText('Revision a'));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(second);
  expect(onChange).toHaveBeenCalledWith(['old', 'a', 'b']);
  fireEvent.click(first);
  expect(onChange).toHaveBeenLastCalledWith(['old']);
});
