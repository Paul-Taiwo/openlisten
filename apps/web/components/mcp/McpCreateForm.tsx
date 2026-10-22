'use client';

import { useRef, useState } from 'react';

import {
  CHECKBOX_CLASS,
  LOGIN_WINDOW_MINUTES,
  MCP_ISSUE_PROBLEMS,
  MCP_SCOPE_COPY,
  MCP_UI,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import type { McpCreateProps } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';
import { McpNotice } from './McpNotice.tsx';

export function McpCreateForm({
  data,
  workspaceName,
  pending,
  problem,
  onSubmit,
  onCancel,
}: McpCreateProps) {
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState(
    [data.scopes[0]].filter((scope) => scope !== undefined),
  );
  const [days, setDays] = useState(data.defaultLifetimeDays);
  const [invalid, setInvalid] = useState<'name' | 'scopes' | 'password' | null>(
    null,
  );
  const password = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const scopesInput = useRef<HTMLInputElement>(null);
  const max = String(data.nameMax);
  const passwordProblem = problem === 'password';
  const blocked = problem === 'forbidden' || problem === 'rollout-disabled';
  return (
    <>
      <h2 tabIndex={-1}>{MCP_UI.createTitle}</h2>
      <p className="mcp-muted">
        {MCP_UI.createLead.replace('{workspace}', workspaceName)}
      </p>
      {problem === null || passwordProblem ? null : (
        <McpNotice
          title={MCP_UI.issueError}
          body={MCP_ISSUE_PROBLEMS[problem]}
          error
        />
      )}
      {blocked ? (
        <Button asChild variant="outline" className="mcp-action">
          <a href="?section=mcp">{MCP_UI.reload}</a>
        </Button>
      ) : null}
      <form
        className="mcp-form"
        noValidate
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || blocked) return;
          const value = password.current?.value ?? '';
          const error =
            name.trim() === '' || name.trim().length > data.nameMax
              ? 'name'
              : scopes.length === 0
                ? 'scopes'
                : value === ''
                  ? 'password'
                  : null;
          setInvalid(error);
          if (error !== null) {
            (error === 'name'
              ? nameInput
              : error === 'scopes'
                ? scopesInput
                : password
            ).current?.focus();
            return;
          }
          if (password.current !== null) password.current.value = '';
          void onSubmit(
            { name: name.trim(), scopes, lifetimeDays: days },
            value,
          ).then(() => {
            password.current?.focus();
          });
        }}
      >
        <fieldset disabled={pending || blocked} className="mcp-fieldset">
          <div className="mcp-field">
            <Label htmlFor="mcp-name">{MCP_UI.name}</Label>
            <Input
              ref={nameInput}
              id="mcp-name"
              autoComplete="off"
              maxLength={data.nameMax}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setInvalid(null);
              }}
              aria-invalid={invalid === 'name'}
              aria-describedby="mcp-name-help"
            />
            <p
              id="mcp-name-help"
              className={`mcp-small ${invalid === 'name' ? 'text-danger' : 'mcp-muted'}`}
            >
              {(invalid === 'name'
                ? MCP_UI.nameError
                : MCP_UI.nameHelp
              ).replace('{max}', max)}
            </p>
          </div>
          <fieldset
            className="mcp-scope-options"
            aria-describedby="mcp-scopes-help"
          >
            <legend>{MCP_UI.access}</legend>
            {data.scopes.map((scope, index) => (
              <label className="mcp-scope-choice" key={scope}>
                <input
                  ref={index === 0 ? scopesInput : undefined}
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={scopes.includes(scope)}
                  aria-invalid={invalid === 'scopes'}
                  onChange={(event) => {
                    setScopes((current) =>
                      event.target.checked
                        ? [...current, scope]
                        : current.filter((value) => value !== scope),
                    );
                    setInvalid(null);
                  }}
                />
                <span>
                  <b>{MCP_SCOPE_COPY[scope].title}</b>
                  <span className="mcp-small mcp-muted">
                    {MCP_SCOPE_COPY[scope].body}
                  </span>
                </span>
              </label>
            ))}
            <p
              id="mcp-scopes-help"
              className={`mcp-small ${invalid === 'scopes' ? 'text-danger' : 'mcp-muted'}`}
            >
              {invalid === 'scopes' ? MCP_UI.accessError : MCP_UI.accessHelp}
            </p>
          </fieldset>
          <div className="mcp-field mcp-lifetime">
            <Label htmlFor="mcp-days">{MCP_UI.lifetime}</Label>
            <select
              id="mcp-days"
              className={SELECT_CLASS}
              value={days}
              onChange={(event) => {
                setDays(Number(event.target.value));
              }}
              aria-describedby="mcp-days-help"
            >
              {data.lifetimes.map((lifetime) => (
                <option key={lifetime} value={lifetime}>
                  {(lifetime === data.defaultLifetimeDays
                    ? MCP_UI.defaultDays
                    : MCP_UI.days
                  ).replace('{days}', String(lifetime))}
                </option>
              ))}
            </select>
            <p id="mcp-days-help" className="mcp-small mcp-muted">
              {MCP_UI.lifetimeHelp.replace(
                '{max}',
                String(Math.max(...data.lifetimes)),
              )}
            </p>
          </div>
          <div className="mcp-field">
            <Label htmlFor="mcp-password">{MCP_UI.password}</Label>
            <Input
              ref={password}
              id="mcp-password"
              type="password"
              autoComplete="current-password"
              aria-invalid={passwordProblem || invalid === 'password'}
              aria-describedby="mcp-password-help"
            />
            <p
              id="mcp-password-help"
              role={
                passwordProblem || invalid === 'password' ? 'alert' : undefined
              }
              className={`mcp-small ${passwordProblem || invalid === 'password' ? 'text-danger' : 'mcp-muted'}`}
            >
              {passwordProblem
                ? MCP_ISSUE_PROBLEMS.password.replace(
                    '{minutes}',
                    String(LOGIN_WINDOW_MINUTES),
                  )
                : invalid === 'password'
                  ? MCP_UI.passwordRequired
                  : MCP_UI.passwordHelp}
            </p>
          </div>
        </fieldset>
        <div className="mcp-actions">
          <Button
            className="mcp-action"
            type="submit"
            disabled={pending || blocked}
          >
            {pending ? MCP_UI.creating : MCP_UI.create}
          </Button>
          <Button
            variant="outline"
            className="mcp-action"
            type="button"
            disabled={pending}
            onClick={onCancel}
          >
            {MCP_UI.cancel}
          </Button>
        </div>
      </form>
      <p className="mcp-small mcp-muted mcp-footnote">{MCP_UI.footnote}</p>
    </>
  );
}
