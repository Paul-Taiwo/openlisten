import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { BRAND_ICON_NAMES, UI_ICON_NAMES } from '../lib/constants.ts';
import { iconCollectionSchema } from '../lib/schemas.ts';

const require = createRequire(import.meta.url);

function pick(packageName: string, names: readonly string[]) {
  const collection = iconCollectionSchema.parse(
    JSON.parse(readFileSync(require.resolve(packageName), 'utf8')),
  );
  return {
    width: collection.width,
    height: collection.height,
    icons: Object.fromEntries(
      names.map((name) => {
        const icon = collection.icons[name];
        if (icon === undefined) {
          throw new Error(`${packageName} has no icon named ${name}`);
        }
        return [name, icon.body];
      }),
    ),
  };
}

writeFileSync(
  new URL('../lib/icons/iconData.json', import.meta.url),
  `${JSON.stringify(
    {
      ui: pick('@iconify-json/ph/icons.json', UI_ICON_NAMES),
      brand: pick('@iconify-json/simple-icons/icons.json', BRAND_ICON_NAMES),
    },
    null,
    2,
  )}\n`,
);
