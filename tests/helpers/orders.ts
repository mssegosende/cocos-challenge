import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';

export function newIdempotencyKey(): string {
  return randomUUID();
}

// A fresh key per request, so two tests never replay each other's order.
export function postOrder(server: Express, body: object, idempotencyKey: string = newIdempotencyKey()) {
  return request(server).post('/api/v1/orders').set('Idempotency-Key', idempotencyKey).send(body);
}
