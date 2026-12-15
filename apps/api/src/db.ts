import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import { PGlite } from '@electric-sql/pglite';
import { Pool, PoolClient } from 'pg';
import { config } from './config';
import {schema} from './schema';

const migrations = [{version:49, sql:schema}] as const;

export interface SqlClient {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

class Database implements SqlClient {
  private embedded?: PGlite;
  private pool?: Pool;
  private runtimeLock?:DatabaseSync;

  async init() {
    if (config.databaseUrl) {
      this.pool = new Pool({ connectionString: config.databaseUrl });
    } else {
      fs.mkdirSync(config.dataDir, { recursive: true });
      const lock=new DatabaseSync(path.join(config.dataDir,'workspace-runtime.sqlite'));
      try{
        lock.exec('PRAGMA busy_timeout=200; BEGIN EXCLUSIVE');
        this.runtimeLock=lock;
      }catch(error){
        lock.close();
        if((error as {code?:string}).code==='ERR_SQLITE_ERROR')throw new Error('此数据目录已有工作台运行，请先停止原服务');
        throw error;
      }
      this.embedded = new PGlite(path.join(config.dataDir, 'postgres'));
    }
    const run = async (query: (sql:string) => Promise<{rows:any[]}>, execute: (sql:string)=>Promise<unknown>) => {
      await execute('CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
      await execute('LOCK TABLE schema_migrations IN EXCLUSIVE MODE');
      const {rows}=await query('SELECT version FROM schema_migrations ORDER BY version');
      if(rows.some(({version},i)=>migrations[i]?.version!==version))
        throw new Error('数据库结构与当前开发版不匹配。请使用新的数据目录，原目录不会被覆盖。');
      for(const {version,sql} of migrations.slice(rows.length)){
        await execute(sql);
        await execute('INSERT INTO schema_migrations(version) VALUES('+version+')');
      }
    };
    try{
      if(this.embedded)await this.embedded.transaction(tx=>run(sql=>tx.query(sql),sql=>tx.exec(sql)));
      else await this.transaction(tx=>run(sql=>tx.query(sql),sql=>tx.query(sql)));
    }catch(error){await this.close();throw error;}
  }

  async query<T = any>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    if (this.pool) return this.pool.query(sql, params) as unknown as Promise<{ rows: T[] }>;
    if (!this.embedded) throw new Error('Database not initialized');
    return this.embedded.query<T>(sql, params);
  }

  async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
    if (this.pool) {
      const client: PoolClient = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const value = await fn(client as SqlClient);
        await client.query('COMMIT');
        return value;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    }
    if (!this.embedded) throw new Error('Database not initialized');
    return this.embedded.transaction(async tx => fn(tx as SqlClient));
  }

  async close() {
    if (this.pool) await this.pool.end();
    try{if(this.embedded)await this.embedded.close();}
    finally{this.runtimeLock?.close();this.runtimeLock=undefined;}
  }
}

export const db = new Database();

export async function one<T = any>(sql: string, params: unknown[] = [], tx: SqlClient = db): Promise<T | null> {
  const result = await tx.query<T>(sql, params);
  return result.rows[0] || null;
}

export async function many<T = any>(sql: string, params: unknown[] = [], tx: SqlClient = db): Promise<T[]> {
  return (await tx.query<T>(sql, params)).rows;
}

export function inTransaction<T>(tx:SqlClient|undefined,run:(tx:SqlClient)=>Promise<T>):Promise<T>{return tx?run(tx):db.transaction(run);}
