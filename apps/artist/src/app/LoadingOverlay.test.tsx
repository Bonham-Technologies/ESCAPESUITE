// The modal spinner on its own. The `{isLoading && …}` guard stays in App, so
// this renders only while a project is loading.
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { LoadingOverlay } from './LoadingOverlay';

describe('LoadingOverlay', () => {
  it('is a modal dialog labelled by its own message', () => {
    render(<LoadingOverlay />);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'loading-message');
    expect(screen.getByText('Loading project...')).toHaveAttribute('id', 'loading-message');
  });

  it('keeps the focus until the load ends, then gives it back (ESCSUITE-718)', () => {
    const editor = (overlay: boolean) => (
      <>
        <button>Duplicate</button>
        {overlay && <LoadingOverlay />}
      </>
    );
    const { rerender } = render(editor(false));
    const behind = screen.getByRole('button', { name: 'Duplicate' });
    behind.focus();

    rerender(editor(true));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus();
    // Tab is refused outright, and Escape goes no further than the overlay.
    expect(fireEvent.keyDown(dialog, { key: 'Tab' })).toBe(false);
    expect(fireEvent.keyDown(dialog, { key: 'Escape' })).toBe(false);
    expect(dialog).toBeInTheDocument();

    rerender(editor(false));
    expect(behind).toHaveFocus();
  });
});
