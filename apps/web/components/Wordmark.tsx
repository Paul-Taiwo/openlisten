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
        viewBox="0 0 128 128"
        fill="none"
        className="size-7"
      >
        <path
          d="M94 34C77 17 48 16 29 33C10 50 10 78 29 95C48 112 77 111 94 94"
          stroke="currentColor"
          strokeWidth="11"
          strokeLinecap="round"
        />
        <rect x="45" y="53" width="10" height="22" rx="5" fill="currentColor" />
        <rect x="64" y="41" width="10" height="46" rx="5" fill="currentColor" />
        <rect x="83" y="53" width="10" height="22" rx="5" fill="currentColor" />
      </svg>
      Openlisten
    </span>
  );
}
