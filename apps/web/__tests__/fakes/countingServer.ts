import { createServer } from 'node:http';

export async function countingServer() {
  const hits = { count: 0 };
  const server = createServer();
  server.on('connection', (socket) => {
    hits.count += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  return {
    port: address.port,
    hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
