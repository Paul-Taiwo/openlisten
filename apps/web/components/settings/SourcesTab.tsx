'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CHECKBOX_CLASS,
  FREE_SOURCES,
  KEYED_SOURCES,
  SELECT_CLASS,
  SETTINGS_TAB_PROBLEMS,
  SOURCE_NAMES,
  X_POLL_INTERVAL_OPTIONS,
} from '../../lib/constants.ts';
import { keyStatus } from '../../lib/settings/keyStatus.ts';
import { saveSettingsTabAction } from '../../lib/settings/saveSettingsTabAction.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import { sourceState } from '../../lib/settings/sourceState.ts';
import type {
  ListenSourceType,
  LiveSourcesData,
  SettingsTabOutcome,
} from '../../lib/types.ts';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';
import { SourceRow } from './SourceRow.tsx';

function SourcesForm({
  projectId,
  manageKeys,
  data,
  saved,
  onSaved,
}: {
  projectId: string;
  manageKeys: boolean;
  data: LiveSourcesData;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const router = useRouter();
  const [listen, setListen] = useState(data.listen);
  const [feeds, setFeeds] = useState(data.rss);
  const [newFeed, setNewFeed] = useState('');
  const [password, setPassword] = useState('');
  const [xInterval, setXInterval] = useState(data.xPollIntervalOverride);
  const [xConsent, setXConsent] = useState(false);
  const [outcome, setOutcome] = useState<SettingsTabOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const name = data.projectName;
  const addingFeed =
    newFeed.trim() !== '' &&
    !data.rss.some((feed) => feed.url === newFeed.trim());
  const toggle = (type: ListenSourceType) => (
    <label className="flex items-center gap-2 max-sm:min-h-11">
      <input
        type="checkbox"
        checked={listen[type]}
        disabled={!data.ready[type] && !listen[type]}
        aria-label={`Listen to ${SOURCE_NAMES[type]} on ${name}`}
        onChange={(event) => {
          setListen((current) => ({
            ...current,
            [type]: event.target.checked,
          }));
        }}
        className={CHECKBOX_CLASS}
      />
      On
    </label>
  );
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        onSaved(false);
        startTransition(async () => {
          const result = await saveSettingsTabAction(projectId, {
            revision: data.connections.revision,
            set: {},
            clear: [],
            password: addingFeed && password !== '' ? password : null,
            sources: {
              listen,
              rss: [
                ...feeds,
                ...(addingFeed ? [{ url: newFeed.trim(), on: true }] : []),
              ],
              xPollIntervalMinutes: xInterval,
              xConsent,
            },
          }).catch(() => 'failed' as const);
          setOutcome(result);
          if (result !== 'ok') return;
          onSaved(true);
          router.refresh();
        });
      }}
    >
      <ConnectionsNotices data={data.connections} />
      <p className="settings-lead">
        Choose what {name} listens to. Turning a source back on continues from
        where it stopped. Earlier posts aren’t fetched.
      </p>
      {manageKeys ? (
        <p className="mb-2 text-xs text-muted-foreground">
          Keys are saved for the whole workspace.{' '}
          <Link
            href={settingsUrl(projectId, 'connections')}
            className="font-medium text-brand"
          >
            Manage keys in Connections
          </Link>
        </p>
      ) : null}
      <SourceRow
        type="x"
        detail="Paid. Each request is checked against this project’s cap."
        status={keyStatus('x', data.ready.x)}
        ready={data.ready.x}
        control={toggle('x')}
      >
        {listen.x ? (
          <div className="grid content-start gap-[7px] sm:max-w-sm">
            <Label htmlFor="x-interval" className="leading-normal font-medium">
              X poll interval
            </Label>
            <select
              id="x-interval"
              value={xInterval ?? data.xPollIntervalMinutes}
              onChange={(event) => {
                setXInterval(Number(event.target.value));
              }}
              className={SELECT_CLASS}
            >
              {X_POLL_INTERVAL_OPTIONS.some(
                (option) => option.minutes === data.xPollIntervalMinutes,
              ) ? null : (
                <option value={data.xPollIntervalMinutes}>
                  {`Every ${String(data.xPollIntervalMinutes)} minutes`}
                </option>
              )}
              {X_POLL_INTERVAL_OPTIONS.map((option) => (
                <option key={option.minutes} value={option.minutes}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {listen.x && !data.listen.x ? (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={xConsent}
              onChange={(event) => {
                setXConsent(event.target.checked);
              }}
              className={CHECKBOX_CLASS}
            />
            Allow paid X polling for {name}, within its cap
          </label>
        ) : null}
      </SourceRow>
      {[...KEYED_SOURCES, ...FREE_SOURCES].map((type) => (
        <SourceRow
          key={type}
          type={type}
          detail={
            data.ready[type] || data.listen[type]
              ? sourceState(data.listen[type])
              : 'Save a key in Connections first.'
          }
          status={keyStatus(type, data.ready[type])}
          ready={data.ready[type]}
          control={toggle(type)}
        />
      ))}
      <SourceRow
        type="rss"
        detail="Feeds this project reads."
        status={keyStatus('rss', true)}
        ready
      >
        <div className="grid gap-[5px]">
          {feeds.map((feed) => (
            <label
              key={feed.url}
              className="flex items-center gap-2 break-all max-sm:min-h-11"
            >
              <input
                type="checkbox"
                checked={feed.on}
                onChange={(event) => {
                  setFeeds((current) =>
                    current.map((item) =>
                      item.url === feed.url
                        ? { ...item, on: event.target.checked }
                        : item,
                    ),
                  );
                }}
                className={CHECKBOX_CLASS}
              />
              {feed.url}
            </label>
          ))}
        </div>
        <SetupField
          id="settings-rss"
          label="Add a feed address"
          type="url"
          placeholder="https://"
          help="A new address needs your password."
          value={newFeed}
          onChange={(event) => {
            setNewFeed(event.target.value);
          }}
        />
      </SourceRow>
      {addingFeed ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="settings-password"
            label="Your password"
            help="Needed to add a new feed address."
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
        </div>
      ) : null}
      {outcome === 'conflict' ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            router.refresh();
          }}
          className="mt-4 h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
        >
          Reload
        </Button>
      ) : null}
      <SettingsSaveRow
        pending={pending}
        message={
          outcome !== null && outcome !== 'ok'
            ? SETTINGS_TAB_PROBLEMS[outcome]
            : saved
              ? 'Saved.'
              : null
        }
        failed={outcome !== null && outcome !== 'ok'}
      />
    </form>
  );
}

export function SourcesTab({
  projectId,
  manageKeys,
  data,
}: {
  projectId: string;
  manageKeys: boolean;
  data: LiveSourcesData;
}) {
  const [saved, setSaved] = useState(false);
  const [saves, setSaves] = useState(0);
  return (
    <SourcesForm
      key={JSON.stringify([
        saves,
        data.connections.revision,
        data.listen,
        data.rss,
        data.xPollIntervalMinutes,
        data.xPollIntervalOverride,
      ])}
      projectId={projectId}
      manageKeys={manageKeys}
      data={data}
      saved={saved}
      onSaved={(done) => {
        setSaved(done);
        if (done) setSaves((count) => count + 1);
      }}
    />
  );
}
