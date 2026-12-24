import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

// Capture the pool DbService constructs so the test can drive its events
// the way a dying database would.
const pools: EventEmitter[] = [];
vi.mock('pg', () => ({
  default: {
    Pool: class extends EventEmitter {
      constructor() {
        super();
        pools.push(this);
      }
      async end(): Promise<void> {}
    },
  },
}));

import { DbService } from './db.service.js';

describe('DbService pool error handling', () => {
  it('survives a checked-out client socket error instead of crashing', () => {
    const service = new DbService({
      DATABASE_URL: 'postgresql://app_backend:secret@127.0.0.1:5432/etarkari',
      DB_POOL_MAX: 5,
      DB_STATEMENT_TIMEOUT_MS: 0,
      DB_IDLE_TX_TIMEOUT_MS: 0,
      DB_SSL: false,
    } as never);
    const pool = pools[pools.length - 1]!;
    const client = new EventEmitter();
    pool.emit('connect', client);
    // Without a client 'error' listener this emit throws (unhandled
    // 'error' event), which is how an abrupt DB loss killed the API.
    expect(() =>
      client.emit('error', new Error('Connection terminated unexpectedly')),
    ).not.toThrow();
    expect(() => pool.emit('error', new Error('idle client dropped'))).not.toThrow();
    return service.onApplicationShutdown();
  });
});
