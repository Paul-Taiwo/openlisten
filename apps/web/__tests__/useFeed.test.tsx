// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminSaveRow } from '../components/admin/AdminSaveRow.tsx';
import { useFeed } from '../components/feed/useFeed.ts';
import { ToastProvider } from '../components/toast/ToastProvider.tsx';
import { ADMIN_PROBLEMS, UNDO_MS } from '../lib/constants.ts';
import type { ActionResult, FeedMention, LabelOption } from '../lib/types.ts';

const { mockMarkHandled, mockRelabel } = vi.hoisted(() => ({
  mockMarkHandled:
    vi.fn<
      (projectId: string, id: string, state: string) => Promise<ActionResult>
    >(),
  mockRelabel:
    vi.fn<
      (projectId: string, id: string, label: string) => Promise<ActionResult>
    >(),
}));

vi.mock('../lib/feed/actions/setMentionStateAction.ts', () => ({
  setMentionStateAction: mockMarkHandled,
}));
vi.mock('../lib/feed/actions/relabelAction.ts', () => ({
  relabelAction: mockRelabel,
}));

const OK: ActionResult = { ok: true };
const FAILED: ActionResult = { ok: false };
const BUG: LabelOption = { id: 'bug', parent: 'bug', name: 'Bug' };
const QUESTION: LabelOption = {
  id: 'question',
  parent: 'question',
  name: 'Question',
};

function deferred() {
  const settle: { resolve: (result: ActionResult) => void } = {
    resolve: () => undefined,
  };
  const promise = new Promise<ActionResult>((resolve) => {
    settle.resolve = resolve;
  });
  return {
    promise,
    resolve: (result: ActionResult) => {
      settle.resolve(result);
    },
  };
}

function mention(id: string): FeedMention {
  return {
    id,
    sourceType: 'rss',
    url: `https://invented.example/${id}`,
    author: null,
    text: `Invented mention ${id}`,
    age: '1h',
    relevance: 80,
    label: 'praise',
    parentLabel: 'praise',
    sentiment: 'positive',
    summary: null,
    state: 'open',
    matchedKeywords: [],
    copies: [],
  };
}

function wrapper({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}

function feed(ids: string[]) {
  return renderHook(
    () => useFeed('project', ids.map(mention), 'open', null, (list) => list),
    {
      wrapper,
    },
  );
}

const ids = (list: FeedMention[]) => list.map((item) => item.id);

beforeEach(() => {
  vi.useFakeTimers();
  mockMarkHandled.mockReset();
  mockRelabel.mockReset();
  mockMarkHandled.mockResolvedValue(OK);
  mockRelabel.mockResolvedValue(OK);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('feed Undo', () => {
  it('removes a handled mention only when its Undo toast closes', async () => {
    const { result } = feed(['a', 'b']);
    await act(() => result.current.toggleHandled('a'));
    expect(ids(result.current.mentions)).toEqual(['a', 'b']);
    act(() => {
      vi.advanceTimersByTime(UNDO_MS + 100);
    });
    expect(ids(result.current.mentions)).toEqual(['b']);
  });

  it('keeps a mention reopened by the row Undo after the old toast would have closed', async () => {
    const { result } = feed(['a']);
    await act(() => result.current.toggleHandled('a'));
    await act(() => result.current.undo('a'));
    act(() => {
      vi.advanceTimersByTime(UNDO_MS * 2);
    });
    expect(result.current.mentions).toEqual([
      expect.objectContaining({ id: 'a', state: 'open' }),
    ]);
  });

  it('keeps a mention reopened through the toast Undo', async () => {
    const { result } = feed(['a']);
    await act(() => result.current.toggleHandled('a'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(UNDO_MS * 2);
    });
    expect(mockMarkHandled.mock.calls.map((call) => call[2])).toEqual([
      'handled',
      'open',
    ]);
    expect(result.current.mentions).toEqual([
      expect.objectContaining({ id: 'a', state: 'open' }),
    ]);
  });
});

describe('feed Dismiss', () => {
  it('dismisses a handled mention and Undo puts it back to handled', async () => {
    const { result } = renderHook(
      () => useFeed('project', [mention('a')], 'all', null, (list) => list),
      { wrapper },
    );
    await act(() => result.current.toggleHandled('a'));
    act(() => {
      vi.advanceTimersByTime(UNDO_MS * 2);
    });
    await act(() => result.current.toggleDismissed('a'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await Promise.resolve();
    });
    expect(mockMarkHandled.mock.calls.map((call) => call[2])).toEqual([
      'handled',
      'dismissed',
      'handled',
    ]);
  });
});

describe('feed actions racing each other', () => {
  it('keeps A in place with a Retry when A fails after B was handled', async () => {
    const first = deferred();
    mockMarkHandled.mockReturnValueOnce(first.promise);
    const { result } = feed(['a', 'b']);
    let pendingA: Promise<void> = Promise.resolve();
    act(() => {
      pendingA = result.current.toggleHandled('a');
    });
    await act(() => result.current.toggleHandled('b'));
    await act(async () => {
      first.resolve(FAILED);
      await pendingA;
    });
    expect(result.current.mentions).toEqual([
      expect.objectContaining({ id: 'a', state: 'open' }),
      expect.objectContaining({ id: 'b', state: 'handled' }),
    ]);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it.each([
    { outcome: 'succeeds', result: OK, state: 'open', retry: false },
    { outcome: 'fails', result: FAILED, state: 'handled', retry: true },
  ])(
    'keeps A visible when its Undo $outcome after B was handled, without taking B’s place',
    async ({ result: undone, state, retry }) => {
      const { result } = feed(['a', 'b', 'c']);
      await act(() => result.current.toggleHandled('a'));
      const reversal = deferred();
      mockMarkHandled.mockReturnValueOnce(reversal.promise);
      let undoing: Promise<void> = Promise.resolve();
      act(() => {
        undoing = result.current.undo('a');
      });
      act(() => {
        result.current.select('b');
      });
      await act(() => result.current.toggleHandled('b'));
      await act(async () => {
        reversal.resolve(undone);
        await undoing;
      });
      act(() => {
        vi.advanceTimersByTime(UNDO_MS * 2);
      });
      expect(result.current.mentions).toEqual([
        expect.objectContaining({ id: 'a', state }),
        expect.objectContaining({ id: 'c', state: 'open' }),
      ]);
      expect(result.current.selectedId).toBe('c');
      expect(screen.queryByRole('button', { name: 'Retry' }) !== null).toBe(
        retry,
      );
    },
  );

  it('retries the state the failed action intended', async () => {
    mockMarkHandled.mockResolvedValueOnce(FAILED);
    const { result } = feed(['a']);
    await act(() => result.current.toggleHandled('a'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await Promise.resolve();
    });
    expect(mockMarkHandled.mock.calls.map((call) => call[2])).toEqual([
      'handled',
      'handled',
    ]);
  });

  it('drops an obsolete Retry once a newer action on the mention starts', async () => {
    mockMarkHandled.mockResolvedValueOnce(FAILED);
    const { result } = feed(['a']);
    await act(() => result.current.toggleHandled('a'));
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    await act(() => result.current.toggleHandled('a'));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('ignores a late relabel failure after a newer relabel succeeded', async () => {
    const first = deferred();
    mockRelabel.mockReturnValueOnce(first.promise);
    const { result } = feed(['a']);
    let pendingFirst: Promise<void> = Promise.resolve();
    act(() => {
      pendingFirst = result.current.relabel('a', BUG);
    });
    await act(() => result.current.relabel('a', QUESTION));
    await act(async () => {
      first.resolve(FAILED);
      await pendingFirst;
    });
    expect(result.current.mentions[0]?.label).toBe('question');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});

describe('Admin save password problems', () => {
  it('leaves a wrong password to the password dialog, not a toast', () => {
    render(
      <AdminSaveRow
        outcome={{ status: 'password' }}
        pending={false}
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
      { wrapper },
    );
    expect(screen.queryByText(ADMIN_PROBLEMS.password)).toBeNull();
  });
});
