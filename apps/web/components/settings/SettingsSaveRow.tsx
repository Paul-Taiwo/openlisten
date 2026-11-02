import { Button } from '../ui/button.tsx';

export function SettingsSaveRow({
  pending,
  keys = false,
}: {
  pending: boolean;
  keys?: boolean;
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
        {pending ? 'Saving…' : 'Save changes'}
      </Button>
    </div>
  );
}
