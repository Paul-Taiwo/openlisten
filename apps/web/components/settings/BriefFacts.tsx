import { QUIET_DAY_FACTS } from '../../lib/constants.ts';
import type { MemberBrief } from '../../lib/types.ts';
import { ReadFacts } from './ReadFacts.tsx';

export function BriefFacts({ data }: { data: MemberBrief }) {
  return (
    <section className="max-w-[760px]">
      <h2 className="settings-heading">Daily brief</h2>
      <ReadFacts
        rows={[
          ['Schedule', data.useDefault ? 'The .env schedule' : 'Custom'],
          ['Send at', `${data.schedule.time} · ${data.schedule.timezone}`],
          ['Quiet days', QUIET_DAY_FACTS[data.schedule.quietDay]],
        ]}
      />
    </section>
  );
}
