import Decimal from 'decimal.js';
import type { LedgerOrder } from '../../src/domain/balance';
import type { InstrumentInfo, LatestPrice } from '../../src/domain/portfolio';

// Ids, orders and prices from db/database.sql.
export const ARS = 66;
export const BMA = 31;
export const LOMA = 45;
export const METR = 54;
export const PAMP = 47;

// The 11 orders of user 1, every status included.
export const userOneOrders: LedgerOrder[] = [
  { instrumentId: ARS, side: 'CASH_IN', size: 1000000, price: new Decimal('1'), status: 'FILLED' },
  { instrumentId: PAMP, side: 'BUY', size: 50, price: new Decimal('930'), status: 'FILLED' },
  { instrumentId: PAMP, side: 'BUY', size: 50, price: new Decimal('920'), status: 'CANCELLED' },
  { instrumentId: PAMP, side: 'SELL', size: 10, price: new Decimal('940'), status: 'FILLED' },
  { instrumentId: LOMA, side: 'BUY', size: 50, price: new Decimal('710'), status: 'NEW' },
  { instrumentId: PAMP, side: 'SELL', size: 100, price: new Decimal('950'), status: 'REJECTED' },
  { instrumentId: BMA, side: 'BUY', size: 60, price: new Decimal('1500'), status: 'NEW' },
  { instrumentId: ARS, side: 'CASH_OUT', size: 100000, price: new Decimal('1'), status: 'FILLED' },
  { instrumentId: BMA, side: 'BUY', size: 20, price: new Decimal('1540'), status: 'FILLED' },
  { instrumentId: METR, side: 'BUY', size: 500, price: new Decimal('250'), status: 'FILLED' },
  { instrumentId: BMA, side: 'SELL', size: 30, price: new Decimal('1530'), status: 'FILLED' },
];

export const userOneInstruments: InstrumentInfo[] = [
  { id: BMA, ticker: 'BMA', name: 'Banco Macro S.A.' },
  { id: METR, ticker: 'METR', name: 'MetroGAS S.A.' },
  { id: PAMP, ticker: 'PAMP', name: 'Pampa Holding S.A.' },
];

// Latest day in the seed (2023-07-14).
export const userOneLatestPrices: LatestPrice[] = [
  { instrumentId: BMA, close: new Decimal('1502.80'), previousClose: new Decimal('1520.25') },
  { instrumentId: METR, close: new Decimal('229.50'), previousClose: new Decimal('232.00') },
  { instrumentId: PAMP, close: new Decimal('925.85'), previousClose: new Decimal('921.80') },
];
