'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';

import {
  CHECKBOX_CLASS,
  FREE_SOURCES,
  SETTINGS_TAB_PROBLEMS,
  SOURCE_CREDENTIAL_KEYS,
  SOURCE_KEY_SAVE_REASON,
  SOURCE_KEYS_SHARED,
  SOURCE_NAMES,
} from '../../lib/constants.ts';
import { keysSavable } from '../../lib/connections/keysSavable.ts';
import { keyStatus } from '../../lib/settings/keyStatus.ts';
import { saveSettingsTabAction } from '../../lib/settings/actions/saveSettingsTabAction.ts';
import { sourceState } from '../../lib/settings/sourceState.ts';
import { formatUsd } from '../../lib/format/formatUsd.ts';
import type {
  KeyedSource,
  ListenSourceType,
  LiveSourcesData,
  SavedKeyProps,
} from '../../lib/types.ts';
import { PasswordConfirmDialog } from '../auth/PasswordConfirmDialog.tsx';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionTest } from '../setup/ConnectionTest.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { IntervalChoice } from '../setup/IntervalChoice.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Button } from '../ui/button.tsx';
import { Switch } from '../ui/switch.tsx';
import { useSaveResult } from '../toast/useSaveResult.ts';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';
import { SourceRow } from './SourceRow.tsx';

function SavedKey({
  form,
  type,
  editing,
  onEdit,
  fields,
  test,
}: SavedKeyProps) {
  const keys = SOURCE_CREDENTIAL_KEYS[type];
  const saved = keys.some((key) => form.data.stored.includes(key));
  const removed = saved && keys.every((key) => form.cleared.includes(key));
  const remove = (clear: boolean) => {
    for (const key of keys)
      if (form.data.stored.includes(key)) form.setCleared(key, clear);
  };
  if (removed)
    return (
      <div className="grid gap-1">
        <p role="status" className="text-xs text-(--warning)">
          {type === 'x'
            ? 'Removing the saved X token turns X off on every project.'
            : `The saved ${SOURCE_NAMES[type]} key will be removed when you save.`}
        </p>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            remove(false);
          }}
          className="h-7 w-fit px-0 text-xs text-brand hover:bg-transparent"
        >
          Keep the saved key
        </Button>
      </div>
    );
  if (saved && !editing)
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span>Using saved key</span>
        <Button
          type="button"
          variant="ghost"
          disabled={form.locked}
          onClick={() => {
            onEdit(true);
          }}
          className="h-7 px-0 text-xs text-brand hover:bg-transparent"
        >
          Change
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={form.locked}
          onClick={() => {
            remove(true);
          }}
          className="h-7 px-0 text-xs text-brand hover:bg-transparent"
        >
          Remove
        </Button>
        {test}
      </div>
    );
  return (
    <div className="grid gap-3 sm:max-w-sm">
      {fields}
      <div className="flex flex-wrap items-center gap-3">
        {test}
        {saved ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              for (const key of keys) {
                form.setValue(key, form.data.values[key] ?? '');
                form.setCleared(key, false);
              }
              onEdit(false);
            }}
            className="h-7 px-0 text-xs text-brand hover:bg-transparent"
          >
            Keep the saved key
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function SourcesForm({
  projectId,
  manageKeys,
  data,
  onSaved,
}: {
  projectId: string;
  manageKeys: boolean;
  data: LiveSourcesData;
  onSaved: () => void;
}) {
  const router = useRouter();
  const report = useSaveResult(SETTINGS_TAB_PROBLEMS);
  const form = useConnectionsForm(data.connections);
  const [listen, setListen] = useState(data.listen);
  const [feeds, setFeeds] = useState(data.rss);
  const [newFeed, setNewFeed] = useState('');
  const [xInterval, setXInterval] = useState(data.xPollIntervalOverride);
  const [xConsent, setXConsent] = useState(false);
  const [editing, setEditing] = useState<KeyedSource[]>([]);
  const [pending, startTransition] = useTransition();
  const name = data.projectName;
  const keysEditable =
    manageKeys &&
    keysSavable(data.connections.status, data.connections.repairable);
  const addingFeed =
    newFeed.trim() !== '' &&
    !data.rss.some((feed) => feed.url === newFeed.trim());
  const edit = (type: KeyedSource) => (on: boolean) => {
    setEditing((current) =>
      on ? [...current, type] : current.filter((item) => item !== type),
    );
  };
  const toggle = (type: ListenSourceType) => (
    <Switch
      checked={listen[type]}
      disabled={!keysEditable && !data.ready[type] && !listen[type]}
      aria-label={`Listen to ${SOURCE_NAMES[type]} on ${name}`}
      onCheckedChange={(on) => {
        setListen((current) => ({ ...current, [type]: on }));
      }}
    />
  );
  const keys = (type: KeyedSource, fields: ReactNode) =>
    keysEditable && (listen[type] || data.ready[type]) ? (
      <SavedKey
        form={form}
        type={type}
        editing={editing.includes(type)}
        onEdit={edit(type)}
        fields={fields}
        test={type === 'x' ? null : <ConnectionTest form={form} kind={type} />}
      />
    ) : null;
  return (
    <>
      <form
        className="max-w-[760px]"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          startTransition(() =>
            form.confirm.run({
              askFirst: false,
              reason: SOURCE_KEY_SAVE_REASON,
              action: 'Save',
              attempt: async (password) => {
                const result = await saveSettingsTabAction(projectId, {
                  revision: data.connections.revision,
                  ...(form.changing ? form.change : { set: {}, clear: [] }),
                  password,
                  sources: {
                    listen,
                    rss: [
                      ...feeds,
                      ...(addingFeed
                        ? [{ url: newFeed.trim(), on: true }]
                        : []),
                    ],
                    xPollIntervalMinutes: xInterval,
                    xConsent,
                  },
                }).catch(() => 'failed' as const);
                if (result === 'password') return 'password';
                report(result);
                if (result === 'ok') {
                  onSaved();
                  router.refresh();
                }
                return 'done';
              },
            }),
          );
        }}
      >
        <ConnectionsNotices data={data.connections} />
        <p className="settings-lead">
          Choose what {name} listens to. Turning a source back on continues from
          where it stopped. Earlier posts aren’t fetched.
        </p>
        <SourceRow
          type="x"
          detail={`Paid. Each request is checked against this project’s cap. ${SOURCE_KEYS_SHARED}`}
          status={keyStatus('x', data.ready.x)}
          ready={data.ready.x}
          control={toggle('x')}
        >
          {keys(
            'x',
            <ConnectionSecret
              form={form}
              name="X_BEARER_TOKEN"
              label="Bearer token"
            />,
          )}
          {listen.x ? (
            <div className="sm:max-w-sm">
              <IntervalChoice
                id="x-interval"
                label="X poll interval"
                value={xInterval}
                effective={data.xPollIntervalMinutes}
                defaults={data.xInterval}
                disabled={false}
                onChange={setXInterval}
              />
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
              Allow paid X polling for {name}, within its{' '}
              {formatUsd(data.xCapUsd)} monthly cap
            </label>
          ) : null}
        </SourceRow>
        <SourceRow
          type="reddit"
          detail={`${sourceState(listen.reddit)}. Your own approved app credentials. ${SOURCE_KEYS_SHARED}`}
          status={keyStatus('reddit', data.ready.reddit)}
          ready={data.ready.reddit}
          control={toggle('reddit')}
        >
          {keys(
            'reddit',
            <>
              <ConnectionText
                form={form}
                name="REDDIT_CLIENT_ID"
                label="Client id"
              />
              <ConnectionSecret
                form={form}
                name="REDDIT_CLIENT_SECRET"
                label="Client secret"
              />
              <ConnectionText
                form={form}
                name="REDDIT_USERNAME"
                label="Username"
                help="The account that owns the app."
              />
              <ConnectionSecret
                form={form}
                name="REDDIT_PASSWORD"
                label="Password"
              />
              <ConnectionText
                form={form}
                name="REDDIT_USER_AGENT"
                label="User agent"
              />
            </>,
          )}
        </SourceRow>
        <SourceRow
          type="github"
          detail={`${sourceState(listen.github)}. Token for public issues and discussions. ${SOURCE_KEYS_SHARED}`}
          status={keyStatus('github', data.ready.github)}
          ready={data.ready.github}
          control={toggle('github')}
        >
          {keys(
            'github',
            <ConnectionSecret
              form={form}
              name="GITHUB_TOKEN"
              label="GitHub token"
            />,
          )}
        </SourceRow>
        <SourceRow
          type="bluesky"
          detail={`${sourceState(listen.bluesky)}. Your handle and app password. ${SOURCE_KEYS_SHARED}`}
          status={keyStatus('bluesky', data.ready.bluesky)}
          ready={data.ready.bluesky}
          control={toggle('bluesky')}
        >
          {keys(
            'bluesky',
            <>
              <ConnectionText
                form={form}
                name="BLUESKY_HANDLE"
                label="Handle"
              />
              <ConnectionSecret
                form={form}
                name="BLUESKY_APP_PASSWORD"
                label="App password"
              />
            </>,
          )}
        </SourceRow>
        {FREE_SOURCES.map((type) => (
          <SourceRow
            key={type}
            type={type}
            detail={sourceState(listen[type])}
            status={keyStatus(type, true)}
            ready
            control={toggle(type)}
          />
        ))}
        <SourceRow
          type="rss"
          detail="Feeds this project reads. Switch each feed on or off."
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
            value={newFeed}
            onChange={(event) => {
              setNewFeed(event.target.value);
            }}
          />
        </SourceRow>
        <SettingsSaveRow pending={pending} />
      </form>
      <PasswordConfirmDialog state={form.confirm.dialog} />
    </>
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
      onSaved={() => {
        setSaves((count) => count + 1);
      }}
    />
  );
}
