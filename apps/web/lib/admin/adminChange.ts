import type {
  AdminLimitChoices,
  AdminLimitKey,
  AdminValueKey,
  AdminValues,
} from '@openlisten/core';

import {
  ADMIN_ADVANCED_GROUPS,
  ADMIN_LIMIT_FIELDS,
  ADMIN_PRICE_GROUPS,
  JEV_MODELS_SEPARATOR,
  PLAN_LIMIT_FIELDS,
} from '../constants.ts';
import type {
  AdminChangeInvalid,
  AdminChangeParts,
  AdminForm,
} from '../types.ts';

const PRICE_KEYS: readonly AdminValueKey[] = ADMIN_PRICE_GROUPS.flatMap(
  ({ fields }) => fields.map(({ key }) => key),
);
const ADVANCED_KEYS: readonly AdminValueKey[] = ADMIN_ADVANCED_GROUPS.flatMap(
  ({ fields }) => fields.map(({ key }) => key),
);
const PLAN_KEYS = PLAN_LIMIT_FIELDS.map(({ key }) => key);
const LIMIT_KEYS: readonly Exclude<AdminLimitKey, 'JEV_MODELS'>[] =
  ADMIN_LIMIT_FIELDS.map(({ key }) => key);

const EMPTY: AdminChangeParts = {
  set: {},
  clear: [],
  limits: {},
  clearLimits: [],
  email: null,
  plans: null,
  signup: null,
};

export function adminChange(
  form: AdminForm,
  installed: readonly string[],
): AdminChangeParts | AdminChangeInvalid {
  if (form.section === 'prices' || form.section === 'advanced') {
    const allowed = form.section === 'prices' ? PRICE_KEYS : ADVANCED_KEYS;
    const entries = Object.entries(form.values);
    const unknown = entries.filter(
      ([key]) => !allowed.some((name) => name === key),
    );
    if (unknown.length > 0) return { invalid: unknown.map(([key]) => key) };
    const set: AdminValues = {};
    const clear: AdminValueKey[] = [];
    for (const name of allowed) {
      const value = form.values[name];
      if (value === undefined) continue;
      if (value === '') clear.push(name);
      else set[name] = value;
    }
    return { ...EMPTY, set, clear };
  }
  if (form.section === 'limits') {
    const unknown = Object.keys(form.limits).filter(
      (key) => !LIMIT_KEYS.some((name) => name === key),
    );
    if (unknown.length > 0) return { invalid: unknown };
    const limits: AdminLimitChoices = {};
    const clearLimits: AdminLimitKey[] = [];
    const invalid: string[] = [];
    for (const name of LIMIT_KEYS) {
      const value = form.limits[name];
      if (value === undefined) continue;
      if (value === '') clearLimits.push(name);
      else if (Number.isFinite(Number(value))) limits[name] = Number(value);
      else invalid.push(name);
    }
    if (form.jevModels === '') clearLimits.push('JEV_MODELS');
    else if (form.jevModels !== null)
      limits.JEV_MODELS = form.jevModels
        .split(JEV_MODELS_SEPARATOR)
        .filter((model) => model !== '');
    return invalid.length > 0 ? { invalid } : { ...EMPTY, limits, clearLimits };
  }
  if (form.section === 'plans') {
    const unknown = Object.keys(form.free).filter(
      (key) => !PLAN_KEYS.some((name) => name === key),
    );
    if (unknown.length > 0) return { invalid: unknown };
    const free = Object.fromEntries(
      PLAN_KEYS.flatMap((key) => {
        const value = form.free[key];
        return value === undefined || value === ''
          ? []
          : [[key, Number(value)]];
      }),
    );
    return {
      ...EMPTY,
      plans: { free },
      signup: {
        open: form.signupOpen,
        ...(form.maxWorkspaces === ''
          ? {}
          : { maxWorkspaces: Number(form.maxWorkspaces) }),
      },
    };
  }
  if (form.section === 'packs') {
    const unknown = form.available.filter((code) => !installed.includes(code));
    if (unknown.length > 0) return { invalid: ['REGION_PACKS'] };
    return { ...EMPTY, set: { REGION_PACKS: form.available.join(',') } };
  }
  if (form.email === null)
    return { ...EMPTY, email: { settings: null, password: null } };
  const port = Number(form.email.port);
  if (!Number.isInteger(port)) return { invalid: ['port'] };
  return {
    ...EMPTY,
    email: {
      settings: {
        host: form.email.host,
        port,
        from: form.email.from,
        ...(form.email.user === '' ? {} : { user: form.email.user }),
      },
      password:
        form.password === null || form.password === '' ? null : form.password,
    },
  };
}
