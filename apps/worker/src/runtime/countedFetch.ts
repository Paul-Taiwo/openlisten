export function countedFetch<Args extends unknown[]>(
  fetcher: (...args: Args) => Promise<Response>,
  onRequest: () => void,
): (...args: Args) => Promise<Response> {
  return (...args) => {
    onRequest();
    return fetcher(...args);
  };
}
