'use client';

import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';

import { ChoiceMenu } from '../../../web/components/ChoiceMenu.tsx';
import { Icon } from '../../../web/components/Icon.tsx';
import { Wordmark } from '../../../web/components/Wordmark.tsx';
import { MentionDetail } from '../../../web/components/feed/MentionDetail.tsx';
import { MentionRow } from '../../../web/components/feed/MentionRow.tsx';
import {
  Dialog,
  DialogPortal,
  DialogTitle,
} from '../../../web/components/ui/dialog.tsx';
import { Switch } from '../../../web/components/ui/switch.tsx';
import { useIsMobile } from '../../../web/hooks/useIsMobile.ts';
import type { FeedMention, FilterOption } from '../../../web/lib/types.ts';
import {
  INBOX_FLOW_MAX_WIDTH,
  INBOX_SIZE_MESSAGE,
  SAMPLE_LABEL_OPTIONS,
  SAMPLE_LABELS,
  SAMPLE_MENTIONS,
  SAMPLE_NAV_ITEMS,
  SAMPLE_RELEVANCE_OPTIONS,
  SAMPLE_SOURCE_OPTIONS,
  SAMPLE_STATUSES,
} from '../../lib/constants.ts';
import type { InboxSizeMessage } from '../../lib/types.ts';

export function InboxDemo() {
  const [items, setItems] = useState<FeedMention[]>(SAMPLE_MENTIONS);
  const [selectedId, setSelectedId] = useState('1');
  const [status, setStatus] = useState('open');
  const [query, setQuery] = useState('');
  const [label, setLabel] = useState('any');
  const [source, setSource] = useState('any');
  const [min, setMin] = useState('0');
  const [sort, setSort] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [relabel, setRelabel] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const mobile = useIsMobile();
  if (!mobile && mobileDetail) setMobileDetail(false);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState('');
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.parent === window) return;
    document.documentElement.dataset.embedded = 'true';
    let frame = 0;
    const report = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const message: InboxSizeMessage = {
          type: INBOX_SIZE_MESSAGE,
          mobile,
          flow: window.innerWidth <= INBOX_FLOW_MAX_WIDTH,
          detailOpen: mobile && mobileDetail,
          height: root.current?.scrollHeight ?? 0,
        };
        window.parent.postMessage(message, location.origin);
      });
    };
    const observer = new ResizeObserver(report);
    if (root.current) observer.observe(root.current);
    report();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [mobile, mobileDetail]);

  const selected = items.find((item) => item.id === selectedId);
  const visible = items
    .filter(
      (item) =>
        (status === 'all' || item.state === status) &&
        (label === 'any' || item.label === label) &&
        (source === 'any' || item.sourceType === source) &&
        (item.relevance ?? 0) >= Number(min) &&
        `${item.text} ${item.author ?? ''}`
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort
        ? (b.relevance ?? 0) - (a.relevance ?? 0)
        : Number(a.id) - Number(b.id),
    );
  const [firstVisible] = visible;
  if (firstVisible && !visible.some((item) => item.id === selectedId)) {
    setSelectedId(firstVisible.id);
  }

  const focusRow = (id: string, options?: FocusOptions) => {
    root.current
      ?.querySelector<HTMLButtonElement>(`[data-mention-id="${id}"]`)
      ?.focus(options);
  };

  const changeState = (id: string, state: 'handled' | 'dismissed') => {
    setItems((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, state: item.state === state ? 'open' : state }
          : item,
      ),
    );
    setNotice('Demo updated locally. No real project was changed.');
  };

  const choose = (id: string) => {
    setSelectedId(id);
    if (mobile) setMobileDetail(true);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target as HTMLElement).closest('input,select,[role=menu]') !==
          null
      ) {
        return;
      }
      if (event.key === 'Escape') {
        setMobileDetail(false);
        setMenu(false);
        return;
      }
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        const index = visible.findIndex((item) => item.id === selectedId);
        const next =
          visible[
            Math.max(
              0,
              Math.min(
                visible.length - 1,
                index + (event.key === 'j' ? 1 : -1),
              ),
            )
          ];
        if (next) {
          setSelectedId(next.id);
          focusRow(next.id);
        }
      }
      if (event.key === 'e') changeState(selectedId, 'handled');
      if (event.key === 'x') changeState(selectedId, 'dismissed');
      if (event.key === 'l') setRelabel(true);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  });

  const demoNav = (name: string) => {
    setNotice(
      `${name} is outside this inbox demo. Explore it in your own Openlisten instance.`,
    );
    setMenu(false);
  };

  const navigation = (
    <nav aria-label="Demo app navigation" className="grid gap-1">
      {SAMPLE_NAV_ITEMS.map(([name, icon]) => (
        <button
          key={name}
          aria-current={name === 'Mentions' ? 'page' : undefined}
          className={`demo-nav-item ${name === 'Mentions' ? 'current' : ''}`}
          onClick={() => {
            if (name === 'Mentions') setMenu(false);
            else demoNav(name);
          }}
        >
          <Icon name={icon} />
          {name}
          {name === 'Suggestions' ? <small className="ml-auto">3</small> : null}
        </button>
      ))}
    </nav>
  );

  const detail =
    selected && visible.length ? (
      <MentionDetail
        mention={selected}
        labelOptions={SAMPLE_LABEL_OPTIONS}
        relabelOpen={relabel}
        onRelabelOpenChange={setRelabel}
        onRelabel={(option) => {
          setItems((current) =>
            current.map((item) =>
              item.id === selectedId
                ? { ...item, label: option.id, parentLabel: option.parent }
                : item,
            ),
          );
          setRelabel(false);
          setNotice('Sample label changed locally.');
        }}
        onRelabelEscape={() => {
          setRelabel(false);
        }}
        onRelabelClose={() => {
          focusRow(selectedId);
        }}
        onToggleHandled={() => {
          changeState(selectedId, 'handled');
        }}
        onToggleDismissed={() => {
          changeState(selectedId, 'dismissed');
        }}
      />
    ) : null;

  const filter = (
    title: string,
    value: string,
    choices: FilterOption[],
    onChange: (value: string) => void,
  ) => (
    <ChoiceMenu
      title={title}
      value={value}
      options={choices}
      onChange={onChange}
    >
      <button
        className={`demo-filter ${value !== 'any' && value !== '0' ? 'chosen' : ''}`}
      >
        {title}
        <Icon name="caret-down" className="size-3" />
      </button>
    </ChoiceMenu>
  );

  const sections = grouped
    ? Object.entries(SAMPLE_LABELS)
        .map(([kind, name]) => ({
          title: name,
          items: visible.filter((item) => item.label === kind),
        }))
        .filter((section) => section.items.length)
    : [{ title: '', items: visible }];

  return (
    <div
      ref={root}
      className="demo-app"
      onClickCapture={(event) => {
        const anchor = (event.target as HTMLElement).closest('a');
        if (anchor) {
          event.preventDefault();
          if (anchor.getAttribute('href') === '#copies') {
            root.current
              ?.querySelector('#copies')
              ?.scrollIntoView({ block: 'nearest' });
            return;
          }
          setNotice('Invented sample post. There is no live original to open.');
        }
      }}
    >
      <aside className="app-sidebar demo-sidebar">
        <Wordmark />
        <div className="grid gap-3">
          <span className="text-sm px-2">
            Zuripay team <span className="float-right">⌄</span>
          </span>
          <div className="flex items-center gap-3 rounded-md p-2">
            <span className="demo-project">Z</span>
            <span>
              Zuripay
              <small className="block text-xs mt-1">Nigeria pack active</small>
            </span>
            <span className="ml-auto">›</span>
          </div>
          <button
            className="demo-new"
            onClick={() => {
              demoNav('New project');
            }}
          >
            <Icon name="plus" />
            New project
          </button>
        </div>
        {navigation}
        <div className="mt-auto px-2">
          <div className="demo-spend">
            <div className="flex justify-between gap-2 text-xs">
              <span>X spend this month</span>
              <span className="font-mono">$4.24 / $10</span>
            </div>
            <div className="demo-meter">
              <span />
            </div>
          </div>
          <p className="text-xs mt-3">
            <span className="demo-listening" />
            Listening to 5 sources
          </p>
          <div className="flex items-center gap-2 mt-5 text-xs">
            <span className="demo-avatar">AO</span>
            <span>
              Ada Okeke<small className="block mt-1">Owner</small>
            </span>
            <span className="ml-auto">☼</span>
          </div>
        </div>
      </aside>
      <div className="demo-main">
        <header className="demo-app-header">
          <span className="demo-breadcrumb">
            Zuripay team / Zuripay / <b>Mentions</b>
          </span>
          <div className="demo-mobile-brand">
            <Wordmark />
            <small>Zuripay team · Zuripay</small>
          </div>
          <span className="demo-listening-label">
            <span className="demo-listening" />
            Listening
          </span>
          <button
            className="demo-menu"
            aria-label="Open sample app menu"
            aria-expanded={menu}
            onClick={() => {
              setMenu(!menu);
            }}
          >
            <Icon name="list" />
          </button>
        </header>
        {menu ? <div className="demo-menu-panel">{navigation}</div> : null}
        <p className="shell-banner">
          Sample project. Its mentions are invented, and it sends no real
          requests.
        </p>
        <div className="demo-toolbar">
          <div className="demo-toolbar-top">
            <div
              className="demo-status"
              role="group"
              aria-label="Mention status"
            >
              {SAMPLE_STATUSES.map((value) => (
                <button
                  key={value}
                  aria-pressed={status === value}
                  onClick={() => {
                    setStatus(value);
                  }}
                >
                  {value.charAt(0).toUpperCase() + value.slice(1)}
                </button>
              ))}
            </div>
            <button
              className="demo-sort"
              onClick={() => {
                setSort(!sort);
              }}
            >
              Sort: {sort ? 'Relevance' : 'Latest'}
              <Icon name="caret-down" className="size-3" />
            </button>
          </div>
          <div className="demo-toolbar-filters">
            <label className="demo-search">
              <Icon name="magnifying-glass" />
              <input
                aria-label="Search mentions"
                placeholder="Search mentions"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
              />
            </label>
            <div className="flex gap-2">
              {filter(
                'Label',
                label,
                [
                  { value: 'any', name: 'Any label' },
                  ...Object.entries(SAMPLE_LABELS).map(([value, name]) => ({
                    value,
                    name,
                  })),
                ],
                setLabel,
              )}
              {filter('Source', source, SAMPLE_SOURCE_OPTIONS, setSource)}
              {filter('Relevance', min, SAMPLE_RELEVANCE_OPTIONS, setMin)}
            </div>
          </div>
          <div className="demo-toolbar-bottom">
            <label className="flex items-center gap-[7px]">
              <Switch checked={grouped} onCheckedChange={setGrouped} />
              Group by intent
            </label>
            <span>j/k move · e handle · x dismiss · l relabel</span>
          </div>
        </div>
        {notice ? (
          <div className="demo-notice" role="status">
            {notice}
            <button
              aria-label="Dismiss demo notification"
              onClick={() => {
                setNotice('');
              }}
            >
              ×
            </button>
          </div>
        ) : null}
        <div className="demo-feed">
          <div
            className="demo-mention-list"
            role="radiogroup"
            aria-label="Mentions"
          >
            {visible.length ? (
              sections.map((section) => (
                <section key={section.title || 'all'}>
                  {section.title ? (
                    <h3 className="demo-group-title">
                      {section.title}
                      <span>{section.items.length}</span>
                    </h3>
                  ) : null}
                  {section.items.map((item) => (
                    <MentionRow
                      key={item.id}
                      mention={item}
                      selected={selectedId === item.id}
                      pending={false}
                      onSelect={() => {
                        choose(item.id);
                      }}
                      onToggleHandled={() => {
                        changeState(item.id, 'handled');
                      }}
                      onToggleDismissed={() => {
                        changeState(item.id, 'dismissed');
                      }}
                      onUndo={() => undefined}
                      onRelabel={() => {
                        setSelectedId(item.id);
                        setRelabel(true);
                      }}
                    />
                  ))}
                </section>
              ))
            ) : (
              <div className="demo-empty">
                <Icon name="magnifying-glass" className="size-7" />
                <p>No mentions in this view</p>
                <button
                  onClick={() => {
                    setQuery('');
                    setStatus('all');
                    setLabel('any');
                    setSource('any');
                    setMin('0');
                  }}
                >
                  Show all sample mentions
                </button>
              </div>
            )}
          </div>
          <div className="demo-detail">{mobile ? null : detail}</div>
        </div>
        <nav className="demo-bottom" aria-label="Sample mobile navigation">
          {SAMPLE_NAV_ITEMS.slice(0, 4).map(([name, icon]) => (
            <button
              key={name}
              onClick={() => {
                if (name === 'Mentions') setMobileDetail(false);
                else demoNav(name);
              }}
            >
              <Icon name={icon} />
              {name}
            </button>
          ))}
          <button
            onClick={() => {
              setMenu(!menu);
            }}
          >
            <Icon name="list" />
            More
          </button>
        </nav>
      </div>
      <Dialog
        open={mobile && mobileDetail}
        modal={false}
        onOpenChange={setMobileDetail}
      >
        <DialogPortal>
          <DialogPrimitive.Content
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              document
                .querySelector<HTMLButtonElement>('.demo-back')
                ?.focus({ preventScroll: true });
            }}
            onInteractOutside={(event) => {
              event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusRow(selectedId, { preventScroll: true });
            }}
            className="demo-mobile-detail"
          >
            <DialogTitle className="sr-only">Mention details</DialogTitle>
            <DialogPrimitive.Close asChild>
              <button className="demo-back">
                <Icon name="caret-left" />
                Back to mentions
              </button>
            </DialogPrimitive.Close>
            {detail}
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    </div>
  );
}
