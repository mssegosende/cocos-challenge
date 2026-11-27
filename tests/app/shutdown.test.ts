import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { closeGracefully } from '../../src/shutdown';

let httpServer: Server;
let baseUrl: string;
let slowRequestArrived: Promise<void>;

function startServer(slowResponseMs: number | null): Promise<void> {
  let markArrived: () => void;
  slowRequestArrived = new Promise((resolve) => {
    markArrived = resolve;
  });
  httpServer = createServer((request, response) => {
    if (request.url === '/slow') {
      markArrived();
      // null: never answers, like a request stuck on the database.
      if (slowResponseMs !== null) {
        setTimeout(() => response.end('done'), slowResponseMs);
      }
      return;
    }
    response.end('ok');
  });
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
      resolve();
    });
  });
}

afterEach(() => {
  httpServer.closeAllConnections();
  httpServer.close();
});

describe('graceful shutdown', () => {
  it('lets the request in flight finish, refuses new ones and closes the database once', async () => {
    await startServer(300);
    const inFlight = fetch(`${baseUrl}/slow`);
    await slowRequestArrived;
    const closeDatabase = jest.fn(() => Promise.resolve());

    const shutdown = closeGracefully(httpServer, closeDatabase, 2000);

    await expect(fetch(`${baseUrl}/`)).rejects.toThrow();
    const response = await inFlight;
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('done');
    await expect(shutdown).resolves.toBe('clean');
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it('cuts a request that never ends once the timeout passes, and still closes the database', async () => {
    await startServer(null);
    const stuck = fetch(`${baseUrl}/slow`).catch((error: unknown) => error);
    await slowRequestArrived;
    const closeDatabase = jest.fn(() => Promise.resolve());

    const outcome = await closeGracefully(httpServer, closeDatabase, 200);

    expect(outcome).toBe('timed-out');
    // fetch's TypeError comes from another realm than Jest's, so instanceof Error doesn't hold.
    expect(String(await stuck)).toContain('fetch failed');
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });
});
