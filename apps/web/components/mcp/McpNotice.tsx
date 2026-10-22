import { Icon } from '../Icon.tsx';

export function McpNotice({
  title,
  body,
  error = false,
}: {
  title: string;
  body: string;
  error?: boolean;
}) {
  return (
    <div
      className="mcp-notice"
      tabIndex={error ? -1 : undefined}
      role={error ? 'alert' : 'status'}
    >
      <Icon
        name={error ? 'warning' : 'key'}
        className={error ? 'text-danger' : 'text-brand'}
      />
      <div>
        <b>{title}</b>
        <p>{body}</p>
      </div>
    </div>
  );
}
