import pg from 'pg';

/**
 * Saves the whole Nutriz store as one JSON row in Postgres, so data survives
 * restarts on hosts whose disk is wiped (Render free plan). Turned on by DATABASE_URL.
 */

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
type ErrorLogger = (...args: unknown[]) => void;

const STATE_ROW_ID = 1;

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS fittrack_state (
  id integer PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`;

const SELECT_SQL = 'SELECT data FROM fittrack_state WHERE id = $1';

const UPSERT_SQL = `INSERT INTO fittrack_state (id, data, updated_at)
VALUES ($2, $1::jsonb, now())
ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;

export interface StatePersistence {
  load(): Promise<unknown | null>;
  /** Queues the latest state. Saves made while a write runs collapse into one write. */
  save(stateJson: string): void;
  /** Resolves once every queued save has been attempted. */
  flush(): Promise<void>;
}

export function createStatePersistence(
  query: QueryFn,
  logError: ErrorLogger = (...args) => console.error(...args)
): StatePersistence {
  let tableReady: Promise<void> | null = null;
  let pending: string | null = null;
  let running: Promise<void> | null = null;

  const ensureTable = (): Promise<void> => {
    if (!tableReady) {
      tableReady = query(CREATE_TABLE_SQL).then(() => undefined);
      tableReady.catch(() => {
        tableReady = null;
      });
    }
    return tableReady;
  };

  const drain = async (): Promise<void> => {
    while (pending !== null) {
      const next = pending;
      pending = null;
      try {
        await ensureTable();
        await query(UPSERT_SQL, [next, STATE_ROW_ID]);
      } catch (err) {
        logError('Failed to save Nutriz state to Postgres:', err);
      }
    }
  };

  return {
    async load() {
      await ensureTable();
      const result = await query(SELECT_SQL, [STATE_ROW_ID]);
      return result.rows.length > 0 ? result.rows[0].data : null;
    },
    save(stateJson) {
      pending = stateJson;
      if (!running) {
        running = drain().finally(() => {
          running = null;
        });
      }
    },
    async flush() {
      while (running) {
        await running;
      }
    },
  };
}

export function createPgQuery(connectionString: string): QueryFn {
  // pg warns that sslmode=require/prefer/verify-ca now mean verify-full; say verify-full outright.
  const normalized = connectionString.replace(/sslmode=(require|prefer|verify-ca)/, 'sslmode=verify-full');
  const pool = new pg.Pool({ connectionString: normalized, max: 3 });
  pool.on('error', (err) => console.error('Postgres pool error:', err));
  return async (sql, params) => {
    const result = await pool.query(sql, params);
    return { rows: result.rows as Array<Record<string, unknown>> };
  };
}
