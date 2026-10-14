import { cn } from 'cn';

export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'flex items-center gap-2 text-lg leading-normal font-semibold',
        className,
      )}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 28 28"
        fill="none"
        className="size-[18px] text-brand"
      >
        <path
          d="M4 9v10M9 5v18M14 9v10M19 3v22M24 10v8"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
      Openlisten
    </span>
  );
}
