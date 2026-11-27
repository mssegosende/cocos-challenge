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
