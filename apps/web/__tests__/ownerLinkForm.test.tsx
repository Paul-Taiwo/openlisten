// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OwnerLinkForm } from '../components/admin/OwnerLinkForm.tsx';
import { ToastProvider } from '../components/toast/ToastProvider.tsx';
import type { OwnerLinkResult } from '../lib/types.ts';

const { mockCreate, mockReissue, mockRefresh } = vi.hoisted(() => ({
  mockCreate:
    vi.fn<(input: unknown, password: unknown) => Promise<OwnerLinkResult>>(),
  mockReissue:
    vi.fn<(input: unknown, password: unknown) => Promise<OwnerLinkResult>>(),
  mockRefresh: vi.fn(),
}));

vi.mock('../lib/admin/actions/createWorkspaceAction.ts', () => ({
  createWorkspaceAction: mockCreate,
}));
vi.mock('../lib/admin/actions/reissueOwnerLinkAction.ts', () => ({
  reissueOwnerLinkAction: mockReissue,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const LINK = 'https://openlisten.example/invite#token=invented-first-owner';

afterEach(() => {
  cleanup();
  mockCreate.mockReset();
  mockReissue.mockReset();
});

function submitForm() {
  const form = screen.getByLabelText('Workspace name').closest('form');
  if (form === null) throw new Error('No form');
  fireEvent.submit(form);
}

function fill() {
  render(
    <ToastProvider>
      <OwnerLinkForm invitationDays={7} />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
  fireEvent.change(screen.getByLabelText('Workspace name'), {
    target: { value: 'Kudi' },
  });
  fireEvent.change(screen.getByLabelText('First owner’s email'), {
    target: { value: 'owner@example.test' },
  });
  fireEvent.change(screen.getByLabelText('Your password'), {
    target: { value: 'invented-password' },
  });
}

describe('CreateWorkspaceForm one-time link', () => {
  it('clears a revealed link and the typed password when the page is left', async () => {
    mockCreate.mockResolvedValue({ status: 'created', url: LINK });
    fill();
    await act(async () => {
      submitForm();
      await Promise.resolve();
    });
    expect(mockCreate).toHaveBeenCalledWith(
      { name: 'Kudi', ownerEmail: 'owner@example.test' },
      'invented-password',
    );
    expect(screen.getByDisplayValue(LINK)).toBeDefined();

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(screen.queryByDisplayValue(LINK)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(screen.getByLabelText<HTMLInputElement>('Your password').value).toBe(
      '',
    );
  });

  it('ignores a create result that arrives after the page was left', async () => {
    let finish: (result: OwnerLinkResult) => void = () => undefined;
    mockCreate.mockReturnValue(
      new Promise((done) => {
        finish = done;
      }),
    );
    fill();
    act(() => {
      submitForm();
    });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await act(async () => {
      finish({ status: 'created', url: LINK });
      await Promise.resolve();
    });
    expect(screen.queryByDisplayValue(LINK)).toBeNull();
  });
});

describe('OwnerLinkForm for an existing workspace', () => {
  it('asks only for the owner email and sends the workspace id', async () => {
    mockReissue.mockResolvedValue({ status: 'created', url: LINK });
    render(
      <ToastProvider>
        <OwnerLinkForm
          invitationDays={7}
          workspace={{ id: 'ws-1', name: 'Kudi' }}
        />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'New owner link' }));
    expect(screen.queryByLabelText('Workspace name')).toBeNull();
    fireEvent.change(screen.getByLabelText('First owner’s email'), {
      target: { value: 'next@example.test' },
    });
    fireEvent.change(screen.getByLabelText('Your password'), {
      target: { value: 'invented-password' },
    });
    await act(async () => {
      const form = screen.getByLabelText('Your password').closest('form');
      if (form === null) throw new Error('No form');
      fireEvent.submit(form);
      await Promise.resolve();
    });
    expect(mockReissue).toHaveBeenCalledWith(
      { workspaceId: 'ws-1', ownerEmail: 'next@example.test' },
      'invented-password',
    );
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue(LINK)).toBeDefined();
  });
});

describe('OwnerLinkForm with two links shown at once', () => {
  it('selects only its own link when the clipboard is refused', async () => {
    const second = 'https://openlisten.example/invite#token=invented-second';
    mockCreate.mockResolvedValue({ status: 'created', url: LINK });
    mockReissue.mockResolvedValue({ status: 'created', url: second });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
    render(
      <ToastProvider>
        <OwnerLinkForm invitationDays={7} />
        <OwnerLinkForm
          invitationDays={7}
          workspace={{ id: 'ws-1', name: 'Kudi' }}
        />
      </ToastProvider>,
    );
    for (const open of ['Create workspace', 'New owner link'])
      fireEvent.click(screen.getByRole('button', { name: open }));
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: 'Kudi' },
    });
    for (const field of screen.getAllByLabelText('First owner’s email'))
      fireEvent.change(field, { target: { value: 'owner@example.test' } });
    for (const field of screen.getAllByLabelText('Your password'))
      fireEvent.change(field, { target: { value: 'invented-password' } });
    for (const field of screen.getAllByLabelText('Your password'))
      await act(async () => {
        const form = field.closest('form');
        if (form === null) throw new Error('No form');
        fireEvent.submit(form);
        await Promise.resolve();
      });
    const first = screen.getByDisplayValue<HTMLTextAreaElement>(LINK);
    const other = screen.getByDisplayValue<HTMLTextAreaElement>(second);
    const [, copySecond] = screen.getAllByRole('button', { name: 'Copy link' });
    if (copySecond === undefined) throw new Error('No second copy button');
    await act(async () => {
      fireEvent.click(copySecond);
      await Promise.resolve();
    });
    expect(other.selectionEnd).toBe(second.length);
    expect(first.selectionEnd - first.selectionStart).toBe(0);
  });
});
