import { cn } from 'cn';

import iconData from '../lib/icons/iconData.json';
import type { BrandIconName, UiIconName } from '../lib/types.ts';

type IconProps =
  | { set?: 'ui'; name: UiIconName; className?: string }
  | { set: 'brand'; name: BrandIconName; className?: string };

export function Icon(props: IconProps) {
  const collection = props.set === 'brand' ? iconData.brand : iconData.ui;
  const body =
    props.set === 'brand'
      ? iconData.brand.icons[props.name]
      : iconData.ui.icons[props.name];
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${String(collection.width)} ${String(collection.height)}`}
      className={cn('size-4 shrink-0', props.className)}
      dangerouslySetInnerHTML={{ __html: body }}
    />
  );
}
