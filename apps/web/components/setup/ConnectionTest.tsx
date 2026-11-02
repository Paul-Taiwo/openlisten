import { CHECK_RESULTS } from '../../lib/constants.ts';
import type {
  ConnectionCheckKind,
  ConnectionsFormState,
} from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';

export function ConnectionTest({
  form,
  kind,
}: {
  form: ConnectionsFormState;
  kind: ConnectionCheckKind;
}) {
  const outcome = form.checks[kind];
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={form.locked || outcome === 'pending'}
        onClick={() => {
          form.runCheck(kind);
        }}
        className="h-8 max-sm:h-11 dark:border-line dark:bg-surface dark:hover:bg-accent"
      >
        Test connection
      </Button>
      <span aria-live="polite" className="text-xs text-muted-foreground">
        {outcome === undefined ? null : CHECK_RESULTS[outcome]}
      </span>
    </>
  );
}
