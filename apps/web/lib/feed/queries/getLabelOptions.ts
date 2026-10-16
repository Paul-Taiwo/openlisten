import 'server-only';

import { CORE_LABELS } from '@openlisten/core';

import { serverPacks } from '../../server/serverPacks.ts';
import type { LabelOption } from '../../types.ts';
import { labelName } from '../labelName.ts';

export async function getLabelOptions(
  packCodes: string[],
): Promise<LabelOption[]> {
  const packs = await serverPacks();
  return [
    ...CORE_LABELS.map((id) => ({ id, parent: id, name: labelName(id) })),
    ...packs
      .filter((pack) => packCodes.includes(pack.id))
      .flatMap((pack) =>
        pack.labels.map((label) => ({
          id: label.id,
          parent: label.parent,
          name: labelName(label.id),
        })),
      ),
  ];
}
