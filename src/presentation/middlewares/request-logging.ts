import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Logger, LogFields } from '../../shared/logger';

export const REQUEST_ID_HEADER = 'X-Request-Id';

// Bounded length and characters: a client's id ends up in every log line, so it can't carry anything else.
export const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;
const HEALTH_ROUTE = '/api/health';

export function requestIdOf(response: Response): string {
  return (response.locals as { requestId: string }).requestId;
}

// Node joins repeated headers with ", ": count them in rawHeaders, as with the Idempotency-Key.
function readRequestId(request: Request): string {
  const values: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index].toLowerCase() === 'x-request-id') {
      values.push(request.rawHeaders[index + 1]);
    }
  }
  return values.length === 1 && VALID_REQUEST_ID.test(values[0]) ? values[0] : randomUUID();
}

// The route pattern, not the URL: no ids and no query string. Express assigns request.route when a route matches,
// and only at that moment is baseUrl the router's mount path: it resets it before the error handler or the end.
function recordRoutePattern(request: Request): () => string | null {
  let pattern: string | null = null;
  let route: unknown;
  Object.defineProperty(request, 'route', {
    configurable: true,
    get: () => route,
    set: (value: { path?: unknown } | undefined) => {
      route = value;
      if (typeof value?.path === 'string') {
        // router.get('/') under /api/health is "/api/health", not "/api/health/".
        pattern = value.path === '/' ? request.baseUrl || '/' : `${request.baseUrl}${value.path}`;
      }
    },
  });
  return () => pattern;
}

export function createRequestLogging(logger: Logger) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const startedAt = process.hrtime.bigint();
    const requestId = readRequestId(request);
    (response.locals as { requestId: string }).requestId = requestId;
    response.setHeader(REQUEST_ID_HEADER, requestId);
    const routePattern = recordRoutePattern(request);

    response.on('close', () => {
      const route = routePattern();
      const aborted = !response.writableFinished;
      // Until the headers go out, statusCode is only Express's default 200, not an answer: a request cut before that
      // has no status. Once they're sent, the status is real even if the body was cut.
      const status = aborted && !response.headersSent ? null : response.statusCode;
      // Docker's healthcheck calls it every 10 s: only a failing or cut health is worth a line.
      if (route === HEALTH_ROUTE && status === 200 && !aborted) {
        return;
      }
      const fields: LogFields = {
        requestId,
        method: request.method,
        route,
        status,
        durationMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 100_000) / 10,
      };
      if (aborted) {
        fields.aborted = true;
      }
      logger.info('request', fields);
    });
    next();
  };
}
