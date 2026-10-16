'use client';

import { cn } from 'cn';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react';

import {
  NETWORK_COPY,
  NETWORK_FIELDS,
  NETWORK_PROBLEMS,
  NETWORK_SMTP_TLS_LABELS,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import { formatOrList } from '../../lib/format/formatOrList.ts';
import { approveNetworkExceptionAction } from '../../lib/instance/approveNetworkExceptionAction.ts';
import { confirmationText } from '../../lib/instance/confirmationText.ts';
import { fieldError } from '../../lib/instance/fieldError.ts';
import { networkApprovalReducer } from '../../lib/instance/networkApprovalReducer.ts';
import { networkProblem } from '../../lib/instance/networkProblem.ts';
import { proposalForm } from '../../lib/instance/proposalForm.ts';
import { smtpTlsRequired } from '../../lib/instance/smtpTlsRequired.ts';
import type {
  NetworkAcknowledgement,
  NetworkData,
  NetworkDraft,
  NetworkForm,
  NetworkFormKey,
  NetworkOutcome,
} from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { SetupField } from '../setup/SetupField.tsx';
import { Button } from '../ui/button.tsx';

function NetworkSelect({
  name,
  value,
  error,
  invalid,
  disabled,
  onChange,
  children,
}: {
  name: NetworkFormKey;
  value: string;
  error: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const field = NETWORK_FIELDS[name];
  return (
    <div className="field-stack">
      <label htmlFor={`network-${name}`} className="field-label">
        {field.label}
      </label>
      <select
        id={`network-${name}`}
        value={value}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={invalid ? `network-${name}-help` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={cn(SELECT_CLASS, 'w-full text-ink')}
      >
        {children}
      </select>
      {invalid ? (
        <p id={`network-${name}-help`} className="field-help text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function NetworkApprovalForm({
  data,
  onDone,
  onCancel,
}: {
  data: NetworkData;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const active = data.workspaces.filter((workspace) => workspace.active);
  const [draft, setDraft] = useState<NetworkDraft>({
    workspaceId: active[0]?.id ?? '',
    label: '',
    scheme: 'http',
    host: '',
    port: '',
    address: '',
    cidr: '',
    smtpTls: 'starttls',
  });
  const [password, setPassword] = useState('');
  const [state, dispatch] = useReducer(networkApprovalReducer, {
    outcome: null,
    confirmation: null,
    pending: false,
  });
  const [, startTransition] = useTransition();
  const alertRef = useRef<HTMLDivElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { outcome, confirmation, pending } = state;
  const revisionOf = (id: string) =>
    data.workspaces.find((workspace) => workspace.id === id)?.revision ?? 0;
  const draftAvailable = active.some(
    (workspace) => workspace.id === draft.workspaceId,
  );
  const current: NetworkDraft = {
    ...draft,
    workspaceId: draftAvailable ? draft.workspaceId : '',
  };
  const selectedId = confirmation?.proposal.workspaceId ?? current.workspaceId;
  const selectedRevision = revisionOf(selectedId);
  const seen = useRef({ id: selectedId, revision: selectedRevision });
  const shown: NetworkDraft =
    confirmation === null ? current : proposalForm(confirmation.proposal);
  const invalid = outcome?.status === 'invalid' ? outcome.keys : [];
  const tlsRequired = smtpTlsRequired(
    shown.scheme,
    shown.port,
    data.smtpStandardPorts,
  );
  const workspaceName = (id: string) =>
    data.workspaces.find((workspace) => workspace.id === id)?.name ?? '';

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (pending) return;
    const before = seen.current;
    seen.current = { id: selectedId, revision: selectedRevision };
    if (before.id !== selectedId || before.revision === selectedRevision)
      return;
    dispatch({ type: 'refreshed' });
    setPassword('');
  }, [pending, selectedId, selectedRevision]);

  useEffect(() => {
    if (outcome === null || outcome.status === 'confirm') return;
    if (outcome.status === 'invalid' && outcome.keys.length > 0) {
      document.getElementById(`network-${outcome.keys[0] ?? ''}`)?.focus();
      return;
    }
    if (outcome.status === 'password') passwordRef.current?.focus();
    else alertRef.current?.focus();
  }, [outcome]);

  const submit = (
    form: NetworkForm,
    acknowledgement: NetworkAcknowledgement,
  ) => {
    if (pending) return;
    dispatch({ type: 'submit' });
    startTransition(async () => {
      const result = await approveNetworkExceptionAction(
        form,
        password,
        acknowledgement,
      ).catch((): NetworkOutcome => ({ status: 'failed' }));
      dispatch({ type: 'result', outcome: result });
      if (result.status !== 'ok') return;
      setPassword('');
      onDone(NETWORK_COPY.approved);
      router.refresh();
    });
  };
  const change = (key: keyof NetworkDraft) => (value: string) => {
    dispatch({ type: 'back' });
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const problem = networkProblem(outcome, NETWORK_PROBLEMS.conflict);
  const confirmCopy =
    confirmation === null
      ? null
      : confirmationText(
          confirmation,
          workspaceName(confirmation.proposal.workspaceId),
        );
  const frozen = confirmation !== null || pending;
  const text = (key: 'label' | 'host' | 'port' | 'address' | 'cidr') => (
    <SetupField
      id={`network-${key}`}
      label={NETWORK_FIELDS[key].label}
      help={
        invalid.includes(key) ? fieldError(key, data) : NETWORK_FIELDS[key].help
      }
      inputMode={key === 'port' ? 'numeric' : undefined}
      value={shown[key]}
      disabled={frozen}
      aria-invalid={invalid.includes(key)}
      onChange={(event) => {
        change(key)(event.target.value);
      }}
    />
  );

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (confirmation !== null) {
          submit(proposalForm(confirmation.proposal), {
            proposal: confirmation.proposal,
            risks: confirmation.risks,
          });
          return;
        }
        submit(
          {
            ...current,
            smtpTls: tlsRequired ? current.smtpTls : '',
            revision: revisionOf(current.workspaceId),
          },
          null,
        );
      }}
      className="settings-section network-form"
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="settings-heading outline-none"
      >
        {NETWORK_COPY.formTitle}
      </h2>
      <p className="settings-lead">{NETWORK_COPY.formLead}</p>
      {problem === null ? null : (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          className="network-alert"
        >
          <Icon name="warning" className="shrink-0 text-danger" />
          <div className="min-w-0 grow">
            <b className="text-danger">{NETWORK_COPY.notApproved}</b>
            <p className="mt-1 text-muted-foreground">{problem}</p>
          </div>
          {outcome?.status === 'conflict' || outcome?.status === 'missing' ? (
            <Button
              type="button"
              variant="outline"
              className="network-action"
              onClick={() => {
                dispatch({ type: 'back' });
                router.refresh();
              }}
            >
              {NETWORK_COPY.reload}
            </Button>
          ) : null}
        </div>
      )}
      <fieldset disabled={frozen} className="instance-fieldset network-frozen">
        <div className="settings-grid items-start">
          <NetworkSelect
            name="workspaceId"
            value={shown.workspaceId}
            error={fieldError('workspaceId', data)}
            invalid={invalid.includes('workspaceId')}
            disabled={frozen}
            onChange={change('workspaceId')}
          >
            {shown.workspaceId === '' ? (
              <option value="" disabled>
                {NETWORK_COPY.chooseWorkspace}
              </option>
            ) : null}
            {active.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </NetworkSelect>
          {text('label')}
          <NetworkSelect
            name="scheme"
            value={shown.scheme}
            error={fieldError('scheme', data)}
            invalid={invalid.includes('scheme')}
            disabled={frozen}
            onChange={change('scheme')}
          >
            {data.schemes.map((scheme) => (
              <option key={scheme} value={scheme}>
                {scheme}
              </option>
            ))}
          </NetworkSelect>
          {text('host')}
          {text('port')}
          {text('address')}
          {tlsRequired ? (
            <NetworkSelect
              name="smtpTls"
              value={shown.smtpTls}
              error={fieldError('smtpTls', data)}
              invalid={invalid.includes('smtpTls')}
              disabled={frozen}
              onChange={change('smtpTls')}
            >
              {data.smtpTlsModes.map((mode) => (
                <option key={mode} value={mode}>
                  {NETWORK_SMTP_TLS_LABELS[mode]}
                </option>
              ))}
            </NetworkSelect>
          ) : null}
        </div>
        {tlsRequired ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {NETWORK_COPY.smtpHintBefore} {formatOrList(data.smtpStandardPorts)}{' '}
            {NETWORK_COPY.smtpHintAfter}
          </p>
        ) : null}
        <details
          className="settings-details mt-6"
          open={shown.cidr !== '' || invalid.includes('cidr')}
        >
          <summary className="settings-summary">{NETWORK_COPY.range}</summary>
          <div className="settings-grid items-start">{text('cidr')}</div>
        </details>
      </fieldset>
      {confirmation === null ? null : (
        <div role="alert" className="scope-note mt-6">
          <Icon name="shield-check" className="shrink-0 text-brand" />
          <p className="min-w-0">
            <b>{confirmCopy?.title}</b> {confirmCopy?.body}
          </p>
        </div>
      )}
      <div className="mt-6 sm:max-w-sm">
        <SetupField
          ref={passwordRef}
          id="network-password"
          label={NETWORK_COPY.password}
          help={
            outcome?.status === 'password'
              ? `${NETWORK_PROBLEMS.password} ${NETWORK_COPY.passwordWait}`
              : NETWORK_COPY.approvePassword
          }
          type="password"
          autoComplete="current-password"
          aria-invalid={outcome?.status === 'password'}
          disabled={pending}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </div>
      <div className="mt-[25px] flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={pending}
          className="network-action px-[17px]"
        >
          {pending ? NETWORK_COPY.submitting : NETWORK_COPY.submit}
        </Button>
        {confirmation === null ? (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            className="network-action"
            onClick={onCancel}
          >
            {NETWORK_COPY.cancel}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            className="network-action"
            onClick={() => {
              dispatch({ type: 'back' });
            }}
          >
            {NETWORK_COPY.back}
          </Button>
        )}
      </div>
    </form>
  );
}
