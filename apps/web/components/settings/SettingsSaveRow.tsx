import { Button } from '../ui/button.tsx';

export function SettingsSaveRow({
  pending,
  keys = false,
  label = 'Save changes',
}: {
  pending: boolean;
  keys?: boolean;
  label?: string;
}) {
  return (
    <div className="mt-[25px] flex flex-wrap items-center justify-between gap-4">
      {keys ? (
        <span className="text-xs text-muted-foreground">
          Keys are stored encrypted.
        </span>
      ) : null}
      <Button
        type="submit"
        disabled={pending}
        className="ml-auto h-8 px-[17px] max-sm:h-11"
      >
        {pending ? 'Saving…' : label}
      </Button>
    </div>
  );
}
