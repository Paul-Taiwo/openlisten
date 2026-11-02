export function slackConfigurationUrl(value: string): string | null {
  const url = URL.parse(value);
  if (
    url?.protocol !== 'https:' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    !/^[a-z0-9][a-z0-9-]*\.slack\.com$/.test(url.hostname) ||
    !/^\/services\/[A-Za-z0-9]+$/.test(url.pathname)
  )
    return null;
  return url.toString();
}
