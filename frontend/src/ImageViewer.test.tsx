// @vitest-environment jsdom
import React from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {ImageViewer} from './ImageViewer';

afterEach(cleanup);
describe('image viewer', () => {
  it('switches the preview background without changing the image', () => {
    render(
      <ImageViewer
        id="image"
        title="Pose"
        onClose={vi.fn()}
        onClear={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    const toggle = screen.getByRole('button', {name: 'Change background'});
    const image = screen.getByRole('img', {name: 'Pose'});
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.textContent).toBe('Change background');
    expect(image.parentElement?.classList.contains('checkered')).toBe(true);
    expect(image.getAttribute('src')).toBe('/api/assets/image/file');
    fireEvent.click(toggle);
    expect(image.parentElement?.classList.contains('checkered')).toBe(false);
  });
  it('offers the full image, download, confirmation, cancel and close', async () => {
    const close = vi.fn(),
      clear = vi.fn(async () => {}),
      remove = vi.fn(async () => {});
    render(
      <ImageViewer id="image" title="Pose" onClose={close} onClear={clear} onDelete={remove} />,
    );
    const dialog = screen.getByRole('dialog', {name: 'Image: Pose'});
    expect(within(dialog).getByRole('img', {name: 'Pose'}).getAttribute('src')).toBe(
      '/api/assets/image/file',
    );
    expect(within(dialog).getByRole('link', {name: 'Download'}).getAttribute('href')).toBe(
      '/api/assets/image/file?download=true',
    );
    fireEvent.click(within(dialog).getByRole('button', {name: 'Clear'}));
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Cancel'}));
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete'}));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Delete image'}));
    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
    expect(close).toHaveBeenCalledOnce();
  });
  it('shows errors and can retry a confirmed clear', async () => {
    const close = vi.fn(),
      clear = vi
        .fn()
        .mockRejectedValueOnce(new Error('Could not clear'))
        .mockResolvedValueOnce(undefined);
    render(
      <ImageViewer
        id="image"
        title="Pose"
        onClose={close}
        onClear={clear}
        onDelete={async () => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', {name: 'Clear'}));
    fireEvent.click(screen.getByRole('button', {name: 'Clear preview'}));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not clear');
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: 'Clear preview'}));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });
  it('closes confirmations and the viewer with Escape', () => {
    const close = vi.fn();
    render(
      <ImageViewer
        id="image"
        title="Pose"
        onClose={close}
        onClear={async () => {}}
        onDelete={async () => {}}
      />,
    );
    const dialog = screen.getByRole('dialog');
    fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
    fireEvent.keyDown(dialog, {key: 'Escape'});
    expect(screen.queryByRole('group', {name: 'Confirm delete'})).toBeNull();
    fireEvent.keyDown(dialog, {key: 'Escape'});
    expect(close).toHaveBeenCalledOnce();
  });
});
