import type { Client, InStatement, InValue, ResultSet } from "@libsql/client";

// Adaptador con la interfaz de Cloudflare D1 sobre un cliente libSQL (Turso o un
// archivo SQLite local). El código existente y el driver D1 de Drizzle lo usan
// sin cambios: prepare/bind/first/all/run/raw, batch atómico y meta.changes.

function toPlainRows(result: ResultSet): Record<string, unknown>[] {
  return result.rows.map((row) => {
    const plain: Record<string, unknown> = {};
    result.columns.forEach((column, index) => { plain[column] = row[index]; });
    return plain;
  });
}

function toD1Result(result: ResultSet, started: number): D1Result<Record<string, unknown>> {
  return {
    results: toPlainRows(result),
    success: true,
    meta: {
      changes: result.rowsAffected,
      last_row_id: result.lastInsertRowid === undefined ? 0 : Number(result.lastInsertRowid),
      duration: Date.now() - started,
      rows_read: result.rows.length,
      rows_written: result.rowsAffected,
      changed_db: result.rowsAffected > 0,
      size_after: 0,
    },
  };
}

function toArgs(values: unknown[]): InValue[] {
  return values.map((value) => {
    if (value === undefined) throw new TypeError("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
    return value as InValue;
  });
}

class LibsqlPreparedStatement implements D1PreparedStatement {
  constructor(private client: Client, readonly sql: string, readonly args: InValue[] = []) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new LibsqlPreparedStatement(this.client, this.sql, toArgs(values));
  }

  statement(): InStatement {
    return { sql: this.sql, args: this.args };
  }

  private async execute() {
    const started = Date.now();
    return toD1Result(await this.client.execute(this.statement()), started);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const row = (await this.execute()).results[0];
    if (!row) return null;
    if (colName === undefined) return row as T;
    if (!(colName in row)) throw new Error(`D1_COLUMN_NOTFOUND: Column not found (${colName})`);
    return row[colName] as T;
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return (await this.execute()) as D1Result<T>;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return (await this.execute()) as D1Result<T>;
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    const result = await this.client.execute(this.statement());
    const rows = result.rows.map((row) => result.columns.map((_, index) => row[index]));
    return (options?.columnNames ? [result.columns, ...rows] : rows) as T[];
  }
}

export function createD1FromLibsql(client: Client): D1Database {
  return {
    prepare(query: string) {
      return new LibsqlPreparedStatement(client, query);
    },
    // Igual que D1: todas las sentencias se aplican en una sola transacción.
    async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const started = Date.now();
      const results = await client.batch(statements.map((statement) => (statement as LibsqlPreparedStatement).statement()), "write");
      return results.map((result) => toD1Result(result, started) as D1Result<T>);
    },
    async exec(query: string) {
      const started = Date.now();
      await client.executeMultiple(query);
      return { count: query.split(";").filter((part) => part.trim()).length, duration: Date.now() - started };
    },
  };
}
