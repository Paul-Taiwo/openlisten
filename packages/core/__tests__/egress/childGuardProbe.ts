import net from 'node:net';

process.stdout.write(
  JSON.stringify({
    installed:
      Reflect.get(globalThis, Symbol.for('openlisten.egressGuard')) === true,
    connect: net.Socket.prototype.connect.name,
  }),
);
