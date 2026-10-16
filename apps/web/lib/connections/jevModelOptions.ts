import type { ConnectionsData, SelectOption } from '../types.ts';

export function jevModelOptions(
  data: ConnectionsData,
  current: string | undefined,
): SelectOption[] {
  const supported = data.instance?.jevModels ?? [];
  const options = supported.map((model) => ({ value: model, label: model }));
  return current === undefined || supported.includes(current)
    ? options
    : [
        { value: current, label: `${current} (no longer available)` },
        ...options,
      ];
}
