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
import { SETUP_PATH } from '../lib/constants.ts';
import type { OwnerLinkResult } from '../lib/types.ts';

const { mockCreate, mockReissue, mockRefresh, mockPush } = vi.hoisted(() => ({
  mockCreate:
    vi.fn<(input: unknown, password: unknown) => Promise<OwnerLinkResult>>(),
  mockReissue:
    vi.fn<(input: unknown, password: unknown) => Promise<OwnerLinkResult>>(),
  mockRefresh: vi.fn(),
  mockPush: vi.fn(),
}));

vi.mock('../lib/admin/actions/createWorkspaceAction.ts', () => ({
  createWorkspaceAction: mockCreate,
}));
vi.mock('../lib/admin/actions/reissueOwnerLinkAction.ts', () => ({
  reissueOwnerLinkAction: mockReissue,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh, push: mockPush }),
}));

const LINK = 'https://openlisten.example/invite#token=invented-first-owner';

afterEach(() => {
  cleanup();
  mockCreate.mockReset();
  mockReissue.mockReset();
  mockPush.mockReset();
});

function submit(label: string) {
  const form = screen.getByLabelText(label).closest('form');
  if (form === null) throw new Error('No form');
  fireEvent.submit(form);
}

async function confirmPassword() {
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'invented-password' },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await Promise.resolve();
  });
}

function reissueForm() {
  render(
    <ToastProvider>
      <OwnerLinkForm
        invitationDays={7}
        workspace={{ id: 'ws-1', name: 'Kudi' }}
      />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'New owner link' }));
  fireEvent.change(screen.getByLabelText('First owner’s email'), {
    target: { value: 'next@example.test' },
  });
  submit('First owner’s email');
}

describe('creating a workspace', () => {
  it('sends only the name and opens setup in the new workspace', async () => {
    mockCreate.mockResolvedValue({ status: 'joined' });
    render(
      <ToastProvider>
        <OwnerLinkForm invitationDays={7} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(screen.queryByLabelText('First owner’s email')).toBeNull();
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: 'Kudi' },
    });
    submit('Workspace name');
    await confirmPassword();
    expect(mockCreate).toHaveBeenCalledWith(
      { name: 'Kudi' },
      'invented-password',
    );
    expect(mockPush).toHaveBeenCalledWith(SETUP_PATH);
  });
});

describe('a new owner link for a waiting workspace', () => {
  it('sends the workspace id and owner email, then shows the link', async () => {
    mockReissue.mockResolvedValue({ status: 'created', url: LINK });
    reissueForm();
    await confirmPassword();
    expect(mockReissue).toHaveBeenCalledWith(
      { workspaceId: 'ws-1', ownerEmail: 'next@example.test' },
      'invented-password',
    );
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue(LINK)).toBeDefined();
  });

  it('clears a revealed link when the page is left', async () => {
    mockReissue.mockResolvedValue({ status: 'created', url: LINK });
    reissueForm();
    await confirmPassword();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(screen.queryByDisplayValue(LINK)).toBeNull();
  });

  it('ignores a result that arrives after the page was left', async () => {
    let finish: (result: OwnerLinkResult) => void = () => undefined;
    mockReissue.mockReturnValue(
      new Promise((done) => {
        finish = done;
      }),
    );
    reissueForm();
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'invented-password' },
    });
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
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

  it('selects only its own link when the clipboard is refused', async () => {
    const second = 'https://openlisten.example/invite#token=invented-second';
    mockReissue
      .mockResolvedValueOnce({ status: 'created', url: LINK })
      .mockResolvedValueOnce({ status: 'created', url: second });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
    render(
      <ToastProvider>
        <OwnerLinkForm
          invitationDays={7}
          workspace={{ id: 'ws-1', name: 'Kudi' }}
        />
        <OwnerLinkForm
          invitationDays={7}
          workspace={{ id: 'ws-2', name: 'Paystack' }}
        />
      </ToastProvider>,
    );
    for (const open of screen.getAllByRole('button', {
      name: 'New owner link',
    }))
      fireEvent.click(open);
    for (const field of screen.getAllByLabelText('First owner’s email'))
      fireEvent.change(field, { target: { value: 'owner@example.test' } });
    for (const field of screen.getAllByLabelText('First owner’s email')) {
      const form = field.closest('form');
      if (form === null) throw new Error('No form');
      fireEvent.submit(form);
      await confirmPassword();
    }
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
