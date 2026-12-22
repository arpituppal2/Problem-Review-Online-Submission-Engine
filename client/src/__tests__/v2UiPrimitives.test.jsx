// @vitest-environment jsdom
//
// Primitive behavior tests (WS1). These assert what a user can do — keyboard,
// focus, roles, disabled/busy — not markup snapshots, so a restyle cannot make
// them pass or fail.
import { afterEach, describe, it, expect, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '../v2/ui/Button.jsx';
import { Dialog } from '../v2/ui/Dialog.jsx';
import { Menu } from '../v2/ui/Menu.jsx';
import { Tooltip } from '../v2/ui/Tooltip.jsx';

// The suite runner and the client package resolve separate vitest copies, so
// the side-effect `jest-dom/vitest` entry extends the wrong `expect`. Extend
// the runner's instance explicitly.
expect.extend(jestDomMatchers);

// Vitest globals are not enabled in this suite, so RTL cannot auto-clean.
afterEach(cleanup);

describe('Button', () => {
  it('runs a click from the keyboard', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('blocks activation and announces work when busy', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button busy onClick={onClick}>
        Saving
      </Button>
    );
    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps a disabled button out of the tab order', async () => {
    const user = userEvent.setup();
    render(<Button disabled>Nope</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Nope' })).not.toHaveFocus();
  });
});

describe('Dialog', () => {
  it('locks body scroll and restores the opener and prior overflow on close', () => {
    const prior = document.body.style.overflow;
    document.body.style.overflow = 'auto';
    const opener = document.createElement('button');
    opener.textContent = 'Open dialog';
    document.body.appendChild(opener);
    opener.focus();

    const { unmount } = render(
      <Dialog open onClose={() => {}} title="Locked">
        <button type="button">Inside</button>
      </Dialog>
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('auto');
    expect(opener).toHaveFocus();

    opener.remove();
    document.body.style.overflow = prior;
  });

  it('focuses the panel when there are no controls and ignores clicks inside the panel', () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Information">
        <p>Nothing to do.</p>
      </Dialog>
    );
    const dialog = screen.getByRole('dialog', { name: 'Information' });
    expect(dialog).toHaveFocus();
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.querySelector('.v2-scrim'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not steal focus when a parent recreates onClose', () => {
    const { rerender } = render(
      <Dialog open onClose={() => {}} title="Stable">
        <button type="button">First</button>
        <button type="button">Last</button>
      </Dialog>
    );
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    rerender(
      <Dialog open onClose={() => {}} title="Stable">
        <button type="button">First</button>
        <button type="button">Last</button>
      </Dialog>
    );
    expect(last).toHaveFocus();
  });

  it('traps Tab, closes on Escape and is modal', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Confirm">
        <button type="button">First</button>
        <button type="button">Last</button>
      </Dialog>
    );
    const dialog = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: 'First' })).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'First' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Tooltip', () => {
  it('shows on focus and wires aria-describedby', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip label="Open settings">
        <button type="button">Settings</button>
      </Tooltip>
    );
    // Tab in rather than calling .focus(): jsdom's focus() does not emit the
    // focusin React listens for, and a keyboard user reaches it by tabbing.
    await user.tab();
    const trigger = screen.getByRole('button', { name: 'Settings' });
    expect(trigger).toHaveFocus();
    expect(screen.getByRole('tooltip')).toHaveTextContent('Open settings');
    expect(trigger).toHaveAccessibleDescription('Open settings');
    await user.tab();
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('Menu', () => {
  it('moves with arrows and closes on Escape', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <Menu
        label="Row actions"
        items={[
          { id: 'open', label: 'Open' },
          { id: 'archive', label: 'Archive' },
        ]}
        onSelect={onSelect}
      />
    );
    const items = screen.getAllByRole('menuitem');
    items[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onSelect).toHaveBeenCalledWith(null);
  });
});
