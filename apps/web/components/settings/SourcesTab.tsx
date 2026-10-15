'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  CHECKBOX_CLASS,
  SELECT_CLASS,
  SETTINGS_TAB_PROBLEMS,
  SOURCE_CREDENTIAL_KEYS,
  X_POLL_INTERVAL_OPTIONS,
} from '../../lib/constants.ts';
import { saveSettingsTabAction } from '../../lib/settings/saveSettingsTabAction.ts';
import type {
  ListenSourceType,
  LiveSourcesData,
  SettingsTabOutcome,
} from '../../lib/types.ts';
import { ConnectionSecret } from '../setup/ConnectionSecret.tsx';
import { ConnectionsNotices } from '../setup/ConnectionsNotices.tsx';
import { ConnectionTest } from '../setup/ConnectionTest.tsx';
import { ConnectionText } from '../setup/ConnectionText.tsx';
import { CredentialCard } from '../setup/CredentialCard.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { useConnectionsForm } from '../setup/useConnectionsForm.ts';
import { Button } from '../ui/button.tsx';
import { Label } from '../ui/label.tsx';
import { ListenTick } from './ListenTick.tsx';
import { SettingsSaveRow } from './SettingsSaveRow.tsx';

function SourcesForm({
  projectId,
  data,
  saved,
  onSaved,
}: {
  projectId: string;
  data: LiveSourcesData;
  saved: boolean;
  onSaved: (saved: boolean) => void;
}) {
  const router = useRouter();
  const form = useConnectionsForm(data.connections);
  const [listen, setListen] = useState(data.listen);
  const [feeds, setFeeds] = useState(data.rss);
  const [newFeed, setNewFeed] = useState('');
  const [xInterval, setXInterval] = useState(data.xPollIntervalMinutes);
  const [xConsent, setXConsent] = useState(false);
  const [outcome, setOutcome] = useState<SettingsTabOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const name = data.projectName;
  const blocked = (type: keyof typeof SOURCE_CREDENTIAL_KEYS) =>
    !data.ready[type] && !form.configured(...SOURCE_CREDENTIAL_KEYS[type]);
  const tick = (type: ListenSourceType) => (
    <ListenTick
      label={`Listen on ${name}`}
      checked={listen[type]}
      blocked={type !== 'hn' && type !== 'lobsters' && blocked(type)}
      onChange={(checked) => {
        setListen((current) => ({ ...current, [type]: checked }));
      }}
    />
  );
  const clearingX = form.cleared.includes('X_BEARER_TOKEN');
  const addingFeed =
    newFeed.trim() !== '' &&
    !data.rss.some((feed) => feed.url === newFeed.trim());
  return (
    <form
      className="max-w-[760px]"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        onSaved(false);
        startTransition(async () => {
          const submitted = {
            listen,
            rss: [
              ...feeds,
              ...(newFeed.trim() === '' ||
              feeds.some((feed) => feed.url === newFeed.trim())
                ? []
                : [{ url: newFeed.trim(), on: true }]),
            ],
            xPollIntervalMinutes: xInterval,
            xConsent,
          };
          const result = await saveSettingsTabAction(projectId, {
            revision: data.connections.revision,
            ...(form.changing ? form.change : { set: {}, clear: [] }),
            password:
              (form.changing || addingFeed) && form.password !== ''
                ? form.password
                : null,
            sources: submitted,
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
        Keys apply to every project. Each Listen tick applies to {name} only.
        Turning a source back on continues from where it stopped. Earlier posts
        aren’t fetched.
      </p>
      <div className="grid gap-4">
        <CredentialCard
          source="x"
          title="X"
          detail="Uses your own official API key. Subject to the project cap."
          configured={form.configured('X_BEARER_TOKEN')}
        >
          <ConnectionSecret
            form={form}
            name="X_BEARER_TOKEN"
            label="Bearer token"
          />
          {clearingX ? (
            <p role="status" className="text-xs text-(--warning)">
              {data.connections.fromEnv.includes('X_BEARER_TOKEN')
                ? 'Use .env token; X will need to be enabled again on each project.'
                : 'Removing the saved X token turns X off on every project.'}
            </p>
          ) : null}
          {tick('x')}
          {listen.x ? (
            <div className="grid content-start gap-[7px] sm:max-w-sm">
              <Label
                htmlFor="x-interval"
                className="leading-normal font-medium"
              >
                X poll interval
              </Label>
              <select
                id="x-interval"
                value={xInterval}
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
        </CredentialCard>
        <CredentialCard
          source="reddit"
          title="Reddit"
          detail="Optional. Your own approved app credentials."
          configured={form.configured(...SOURCE_CREDENTIAL_KEYS.reddit)}
          test={<ConnectionTest form={form} kind="reddit" />}
        >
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
          {tick('reddit')}
        </CredentialCard>
        <CredentialCard
          source="github"
          title="GitHub"
          detail="Token for public issues and discussions."
          configured={form.configured('GITHUB_TOKEN')}
          test={<ConnectionTest form={form} kind="github" />}
        >
          <ConnectionSecret
            form={form}
            name="GITHUB_TOKEN"
            label="GitHub token"
          />
          {tick('github')}
        </CredentialCard>
        <CredentialCard
          source="bluesky"
          title="Bluesky"
          detail="Your handle and app password."
          configured={form.configured(...SOURCE_CREDENTIAL_KEYS.bluesky)}
          test={<ConnectionTest form={form} kind="bluesky" />}
        >
          <ConnectionText form={form} name="BLUESKY_HANDLE" label="Handle" />
          <ConnectionSecret
            form={form}
            name="BLUESKY_APP_PASSWORD"
            label="App password"
          />
          {tick('bluesky')}
        </CredentialCard>
        <CredentialCard
          title="Feeds"
          detail="Hacker News, Lobsters and RSS do not need a key."
        >
          <div className="grid gap-[5px]">
            <label className="flex items-center gap-2 max-sm:min-h-11">
              <input
                type="checkbox"
                checked={listen.hn}
                onChange={(event) => {
                  setListen((current) => ({
                    ...current,
                    hn: event.target.checked,
                  }));
                }}
                className={CHECKBOX_CLASS}
              />
              Hacker News
            </label>
            <label className="flex items-center gap-2 max-sm:min-h-11">
              <input
                type="checkbox"
                checked={listen.lobsters}
                onChange={(event) => {
                  setListen((current) => ({
                    ...current,
                    lobsters: event.target.checked,
                  }));
                }}
                className={CHECKBOX_CLASS}
              />
              Lobsters
            </label>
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
            label="RSS feed URL"
            type="url"
            placeholder="https://"
            value={newFeed}
            onChange={(event) => {
              setNewFeed(event.target.value);
            }}
          />
        </CredentialCard>
      </div>
      {form.changing || addingFeed ? (
        <div className="mt-5 sm:max-w-sm">
          <SetupField
            id="settings-password"
            label="Admin password"
            help="Needed to save key changes and to add a new feed address."
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={(event) => {
              form.setPassword(event.target.value);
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
  data,
}: {
  projectId: string;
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
      ])}
      projectId={projectId}
      data={data}
      saved={saved}
      onSaved={(done) => {
        setSaved(done);
        if (done) setSaves((count) => count + 1);
      }}
    />
  );
}
