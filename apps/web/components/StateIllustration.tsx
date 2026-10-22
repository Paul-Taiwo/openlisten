import Image from 'next/image';

import caughtUp from '../public/illustrations/caught-up.png';
import connectSource from '../public/illustrations/connect-source.png';
import firstListen from '../public/illustrations/first-listen.png';
import noResults from '../public/illustrations/no-results.png';

const illustrations = {
  'first-listen': firstListen,
  'no-results': noResults,
  'caught-up': caughtUp,
  'connect-source': connectSource,
};

export function StateIllustration({
  name,
  centered = false,
}: {
  name: keyof typeof illustrations;
  centered?: boolean;
}) {
  return (
    <Image
      src={illustrations[name]}
      alt=""
      width={160}
      height={160}
      sizes="160px"
      className={`mb-[18px] size-40 object-contain ${centered ? 'mx-auto' : ''}`}
    />
  );
}
