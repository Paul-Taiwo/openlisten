import { Button } from '../ui/button.tsx';

export function SettingsSaveRow({
  pending,
  message,
  failed,
  keys = false,
}: {
  pending: boolean;
  message: string | null;
  failed: boolean;
  keys?: boolean;
}) {
  return (
    <div className="mt-[25px] flex flex-wrap items-center justify-between gap-4">
      <span
        aria-live="polite"
        className={
          failed ? 'text-xs text-danger' : 'text-xs text-muted-foreground'
        }
      >
        {message ?? (keys ? 'Keys are encrypted in your instance.' : null)}
      </span>
      <Button
        type="submit"
        disabled={pending}
        className="ml-auto h-8 px-[17px] max-sm:h-11"
      >
        {pending ? 'Saving…' : 'Save changes'}
      </Button>
    </div>
  );
}
