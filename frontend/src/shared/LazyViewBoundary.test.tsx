// @vitest-environment jsdom
import {lazy, useState} from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {afterEach, describe, expect, it, vi} from 'vitest';
import '../i18n/i18n';
import {LazyViewBoundary} from './LazyViewBoundary';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('lazy view recovery', () => {
  it('keeps the workspace and its draft intact when a module fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const BrokenView = lazy(() => Promise.reject(new Error('chunk unavailable')));
    function Workspace() {
      const [open, setOpen] = useState(true);
      const [draft, setDraft] = useState('unsaved draft');
      return (
        <>
          <label>
            Draft
            <input value={draft} onChange={(e) => setDraft(e.target.value)} />
          </label>
          {open && (
            <LazyViewBoundary onDismiss={() => setOpen(false)}>
              <BrokenView />
            </LazyViewBoundary>
          )}
        </>
      );
    }
    render(<Workspace />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This view could not be loaded.');
    expect(screen.getByRole('button', {name: 'Reload page'})).toBeInTheDocument();
    expect(screen.getByRole('textbox', {name: 'Draft'})).toHaveValue('unsaved draft');
    fireEvent.click(screen.getByRole('button', {name: 'Return to previous screen'}));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', {name: 'Draft'})).toHaveValue('unsaved draft');
  });
});
