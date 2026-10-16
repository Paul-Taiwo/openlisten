import type {
  OperatorLimitChoices,
  OperatorLimitKey,
  OperatorValueKey,
  OperatorValues,
} from '@openlisten/core';

import {
  INSTANCE_ADVANCED_GROUPS,
  INSTANCE_LIMIT_FIELDS,
  INSTANCE_PRICE_GROUPS,
  JEV_MODELS_SEPARATOR,
} from '../constants.ts';
import type {
  InstanceChangeInvalid,
  InstanceChangeParts,
  InstanceForm,
} from '../types.ts';

const PRICE_KEYS: readonly OperatorValueKey[] = INSTANCE_PRICE_GROUPS.flatMap(
  ({ fields }) => fields.map(({ key }) => key),
);
const ADVANCED_KEYS: readonly OperatorValueKey[] =
  INSTANCE_ADVANCED_GROUPS.flatMap(({ fields }) =>
    fields.map(({ key }) => key),
  );
const LIMIT_KEYS: readonly Exclude<OperatorLimitKey, 'JEV_MODELS'>[] =
  INSTANCE_LIMIT_FIELDS.map(({ key }) => key);

const EMPTY: InstanceChangeParts = {
  set: {},
  clear: [],
  limits: {},
  clearLimits: [],
  email: null,
};

export function instanceChange(
  form: InstanceForm,
  installed: readonly string[],
): InstanceChangeParts | InstanceChangeInvalid {
  if (form.section === 'prices' || form.section === 'advanced') {
    const allowed = form.section === 'prices' ? PRICE_KEYS : ADVANCED_KEYS;
    const entries = Object.entries(form.values);
    const unknown = entries.filter(
      ([key]) => !allowed.some((name) => name === key),
    );
    if (unknown.length > 0) return { invalid: unknown.map(([key]) => key) };
    const set: OperatorValues = {};
    const clear: OperatorValueKey[] = [];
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
    const limits: OperatorLimitChoices = {};
    const clearLimits: OperatorLimitKey[] = [];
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
