// @vitest-environment node
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* Skutočný klient pg proti minimálnemu serveru protokolu PostgreSQL, ktorý vie spojenia
   ukončiť rovnako ako databáza pri vypnutí (57P01). Nezachytená chyba spojenia by zhodila proces. */
const message = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5); head.write(type); head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const authenticated = Buffer.concat([message('R', Buffer.from([0, 0, 0, 0])), message('Z', Buffer.from('I'))]);
const completed = Buffer.concat([message('C', Buffer.from('SELECT 0\0')), message('Z', Buffer.from('I'))]);
const shutdown = message('E', Buffer.from('SFATAL\0C57P01\0Mterminating connection\0\0'));

describe('prerušené spojenie s databázou', () => {
  let server: Server; let sockets: Socket[]; let uncaught: Error[]; let close: (() => Promise<void>) | undefined;
  let previous: NodeJS.UncaughtExceptionListener[];
  const terminate = async () => {
    for (const socket of sockets.splice(0)) socket.end(shutdown);
    await new Promise(resolve => setTimeout(resolve, 100));
  };
  const open = async () => {
    vi.resetModules();
    const { getPool, dbFromPool } = await import('../../../server/db/pool');
    const pool = getPool(`postgres://test:heslo-z-url@127.0.0.1:${(server.address() as AddressInfo).port}/test`);
    close = () => pool.end();
    return dbFromPool(pool);
  };

  beforeEach(async () => {
    sockets = []; uncaught = [];
    server = createServer(socket => {
      let started = false;
      sockets.push(socket);
      socket.on('error', () => {});
      socket.on('data', data => {
        if (!started) { started = true; socket.write(authenticated); }
        else if (data[0] === 0x51) socket.write(completed); // 'Q' = jednoduchý dotaz
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    previous = process.listeners('uncaughtException');
    process.removeAllListeners('uncaughtException');
    process.on('uncaughtException', error => { uncaught.push(error); });
  });
  afterEach(async () => {
    process.removeAllListeners('uncaughtException');
    for (const listener of previous) process.on('uncaughtException', listener);
    await close?.();
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    vi.restoreAllMocks();
  });

  it('nečinné spojenie nezhodí proces, ďalší dotaz sa pripojí znova a log neobsahuje údaje', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = await open();
    await db.query('SELECT 1');
    await terminate();
    expect(uncaught).toEqual([]);
    expect(log.mock.calls).toEqual([['[db] spojenie s databázou sa prerušilo:', '57P01']]);
    await expect(db.query('SELECT 1')).resolves.toMatchObject({ rows: [] });
  });

  it('spojenie držané transakciou nezhodí proces a transakcia zlyhá', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = await open();
    await expect(db.transaction!(async tx => {
      await tx.query('SELECT 1');
      await terminate();
      await tx.query('SELECT 1');
    })).rejects.toThrow();
    expect(uncaught).toEqual([]);
    await expect(db.transaction!(async tx => tx.query('SELECT 1'))).resolves.toMatchObject({ rows: [] });
  });
});
