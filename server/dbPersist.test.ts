import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStatePersistence, type QueryFn } from './dbPersist.ts';

interface Call {
  sql: string;
  params: unknown[];
}

function fakeDb(initialRow: unknown = null) {
  const calls: Call[] = [];
  let row: unknown = initialRow;
  let release: (() => void) | null = null;
  let holdNextWrite = false;

  const query: QueryFn = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/^\s*SELECT/i.test(sql)) {
      return { rows: row === null ? [] : [{ data: row }] };
    }
    if (/INSERT INTO fittrack_state/i.test(sql)) {
      if (holdNextWrite) {
        holdNextWrite = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      row = JSON.parse(String(params[0]));
    }
    return { rows: [] };
  };

  return {
    query,
    calls,
    getRow: () => row,
    holdNextWrite: () => {
      holdNextWrite = true;
    },
    releaseWrite: () => release?.(),
  };
}

const writes = (calls: Call[]) => calls.filter((c) => /INSERT INTO fittrack_state/i.test(c.sql));

test('load returns null when the table has no saved state', async () => {
  const db = fakeDb();
  const persist = createStatePersistence(db.query);
  assert.equal(await persist.load(), null);
  assert.ok(db.calls.some((c) => /CREATE TABLE IF NOT EXISTS fittrack_state/i.test(c.sql)));
});

test('load returns the saved state object', async () => {
  const db = fakeDb({ doctors: [{ id: 'DR-1' }] });
  const persist = createStatePersistence(db.query);
  assert.deepEqual(await persist.load(), { doctors: [{ id: 'DR-1' }] });
});

test('save writes the JSON into the single state row', async () => {
  const db = fakeDb();
  const persist = createStatePersistence(db.query);
  persist.save(JSON.stringify({ patients: [{ id: 'PT-001' }] }));
  await persist.flush();
  assert.deepEqual(db.getRow(), { patients: [{ id: 'PT-001' }] });
});

test('saves made during a slow write collapse into one write of the latest state', async () => {
  const db = fakeDb();
  const persist = createStatePersistence(db.query);
  db.holdNextWrite();

  persist.save(JSON.stringify({ v: 1 }));
  await new Promise((r) => setImmediate(r));
  persist.save(JSON.stringify({ v: 2 }));
  persist.save(JSON.stringify({ v: 3 }));
  db.releaseWrite();
  await persist.flush();

  assert.equal(writes(db.calls).length, 2);
  assert.deepEqual(db.getRow(), { v: 3 });
});

test('a failed write is logged and the next save still goes through', async () => {
  let fail = true;
  const db = fakeDb();
  const query: QueryFn = async (sql, params) => {
    if (fail && /INSERT INTO fittrack_state/i.test(sql)) {
      fail = false;
      throw new Error('connection reset');
    }
    return db.query(sql, params);
  };
  const errors: unknown[] = [];
  const persist = createStatePersistence(query, (...args) => errors.push(args));

  persist.save(JSON.stringify({ v: 1 }));
  await persist.flush();
  assert.equal(errors.length, 1);

  persist.save(JSON.stringify({ v: 2 }));
  await persist.flush();
  assert.deepEqual(db.getRow(), { v: 2 });
});
