import { OPERATOR_MAXIMA, OPERATOR_MINIMA } from '../constants.ts';
import type { Config, OperatorLimits } from '../types.ts';

export function limitViolations(
  values: Partial<Config>,
  limits: OperatorLimits,
): string[] {
  const above = OPERATOR_MAXIMA.filter(([key, limit]) => {
    const value = values[key];
    return value !== undefined && value > limits[limit];
  });
  const below = OPERATOR_MINIMA.filter(([key, limit]) => {
    const value = values[key];
    return value !== undefined && value < limits[limit];
  });
  const model =
    values.JEV_MODEL !== undefined &&
    !limits.JEV_MODELS.includes(values.JEV_MODEL)
      ? ['JEV_MODEL']
      : [];
  return [...[...above, ...below].map(([key]): string => key), ...model];
}
