export function singleFlight<T>(run: () => Promise<T>): () => Promise<T> {
  let active: Promise<T> | null = null;
  return () => {
    active ??= run().finally(() => {
      active = null;
    });
    return active;
  };
}
