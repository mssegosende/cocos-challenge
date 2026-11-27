import type { Server } from 'node:http';

export type ShutdownOutcome = 'clean' | 'timed-out';

const IDLE_SWEEP_MS = 100;

// In this order no request is cut mid-way and no query runs on a closed pool.
// timeoutMs stays below Docker's 10 s stop grace period, so the cut is ours, not a SIGKILL.
export async function closeGracefully(
  httpServer: Server,
  closeDatabase: () => Promise<void>,
  timeoutMs: number,
): Promise<ShutdownOutcome> {
  const closed = new Promise<ShutdownOutcome>((resolve) => {
    httpServer.close(() => resolve('clean'));
  });
  // close() only drops the connections idle at that moment: a keep-alive one that finishes its request
  // later would hold the server open until the timeout.
  const idleSweep = setInterval(() => httpServer.closeIdleConnections(), IDLE_SWEEP_MS);
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<ShutdownOutcome>((resolve) => {
    timer = setTimeout(() => resolve('timed-out'), timeoutMs);
  });

  const outcome = await Promise.race([closed, timedOut]);
  clearInterval(idleSweep);
  clearTimeout(timer);
  if (outcome === 'timed-out') {
    httpServer.closeAllConnections();
  }
  await closeDatabase();
  return outcome;
}
