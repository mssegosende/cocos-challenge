export class NotFoundError extends Error {
  constructor(readonly resource: 'User' | 'Instrument' | 'Order') {
    super(`${resource} not found`);
    this.name = 'NotFoundError';
  }
}

export class OrderNotCancellableError extends Error {
  constructor() {
    super('Only NEW orders can be cancelled');
    this.name = 'OrderNotCancellableError';
  }
}

export class IdempotencyKeyReusedError extends Error {
  constructor() {
    super('Idempotency-Key was already used with a different request');
    this.name = 'IdempotencyKeyReusedError';
  }
}

export class IdempotencyUnavailableError extends Error {
  constructor() {
    super('Placing orders is unavailable: the idempotency_keys table is missing');
    this.name = 'IdempotencyUnavailableError';
  }
}

// Another transaction stored the same key first. Only reachable if the user lock is bypassed.
export class IdempotencyKeyRaceError extends Error {
  constructor() {
    super('Another request stored this Idempotency-Key first');
    this.name = 'IdempotencyKeyRaceError';
  }
}

export class OrderStoreBusyError extends Error {
  constructor() {
    super('Orders are busy, try again');
    this.name = 'OrderStoreBusyError';
  }
}

// Invalid requests that only the database can reveal (BUY on ARS, too many shares): 400, nothing stored.
export class InvalidOrderError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'InvalidOrderError';
  }
}
