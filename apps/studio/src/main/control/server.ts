import { createServer, type Server } from 'node:net';
import { rmSync } from 'node:fs';
import type { ControlResponse } from '@studio/events';

export interface ControlSocket {
  dispose(): void;
}

/** One JSON request per line in, one JSON response per line out, answered in the order received. The socket is owner-only: the umask is set while it is bound. */
export function startControlSocket(socketPath: string, handle: (line: string) => Promise<ControlResponse>): ControlSocket {
  rmSync(socketPath, { force: true });
  const server: Server = createServer((socket) => {
    let buffered = '';
    let queue: Promise<void> = Promise.resolve();
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffered += chunk;
      let newline = buffered.indexOf('\n');
      while (newline !== -1) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        queue = queue.then(() => handle(line)).then((response) => {
          socket.write(`${JSON.stringify(response)}\n`);
        });
        newline = buffered.indexOf('\n');
      }
    });
    socket.on('error', () => socket.destroy());
  });
  const previous = process.umask(0o177);
  try {
    server.listen(socketPath);
  } finally {
    process.umask(previous);
  }
  return {
    dispose: () => {
      server.close();
      rmSync(socketPath, { force: true });
    },
  };
}
