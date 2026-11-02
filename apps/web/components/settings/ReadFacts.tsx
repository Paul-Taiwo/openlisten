export function ReadFacts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="mt-3 grid gap-3.5">
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt className="text-xs text-muted-foreground">{term}</dt>
          <dd className="mt-[3px] break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
