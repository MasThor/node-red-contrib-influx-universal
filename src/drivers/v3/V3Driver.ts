import { InfluxDBClient } from '@influxdata/influxdb3-client';
import axios from 'axios';
import * as https from 'https';
import {
  InfluxDriver,
  ConnectionConfig,
  InfluxPoint,
  WriteResult,
  QueryParams,
  QueryResult,
  DeleteParams,
  DiscoveryResult,
  HealthStatus,
  InfluxError,
} from '../../types';

export class V3Driver implements InfluxDriver {
  private client!: InfluxDBClient;
  private config!: ConnectionConfig;
  private startTime = Date.now();
  private lastWriteTime: string | null = null;
  private lastErrorMsg: string | null = null;

  public async connect(config: ConnectionConfig): Promise<void> {
    this.config = config;

    const db = config.auth.bucket || config.auth.database;
    if (!db) {
      throw this.createError('INF-CFG-002', 'Database / Bucket name is required for v3 connection', 'ERROR');
    }

    this.client = new InfluxDBClient({
      host: config.url,
      token: config.auth.token,
      database: db,
    });

    // Verify connection using a simple query or ping
    await this.verifyConnection();
  }

  public async write(
    points: InfluxPoint[],
    options?: { bucket?: string; database?: string }
  ): Promise<WriteResult> {
    const db = options?.bucket || options?.database || this.config.auth.bucket || this.config.auth.database;
    if (!db) {
      throw this.createError('INF-CFG-002', 'Database name is required for v3 write', 'ERROR');
    }

    const start = Date.now();
    const payload = this.toLineProtocol(points);

    try {
      // If client is bound to default db, we can use client.write
      // If we override the db per-write, we can initialize a temp client or pass options if write supports it
      let targetClient = this.client;
      if (options?.bucket || options?.database) {
        targetClient = new InfluxDBClient({
          host: this.config.url,
          token: this.config.auth.token,
          database: db,
        });
      }

      await targetClient.write(payload);

      this.lastWriteTime = new Date().toISOString();
      return {
        success: true,
        written: points.length,
        duration: Date.now() - start,
        batched: points.length > 1,
      };
    } catch (err: any) {
      this.lastErrorMsg = err.message;
      throw this.mapError(err, 'write');
    }
  }

  public async query(params: QueryParams): Promise<QueryResult> {
    const start = Date.now();

    try {
      // In v3, only SQL is natively supported for queries in Flight SQL
      if (params.language !== 'sql') {
        throw this.createError('INF-SRV-002', 'InfluxDB v3 only supports "sql" language queries via Flight SQL', 'ERROR');
      }

      const rows: Array<Record<string, unknown>> = [];
      const iterator = await this.client.query(params.statement);

      // InfluxDB v3 client query method returns an AsyncIterable containing the rows
      for await (const row of iterator) {
        rows.push(row as Record<string, unknown>);
      }

      return {
        rows,
        meta: {
          rowCount: rows.length,
          duration: Date.now() - start,
          fromCache: false,
        },
      };
    } catch (err: any) {
      this.lastErrorMsg = err.message;
      throw this.mapError(err, 'query');
    }
  }

  public async delete(params: DeleteParams): Promise<void> {
    const db = params.bucket || params.database || this.config.auth.bucket || this.config.auth.database;
    if (!db) {
      throw this.createError('INF-CFG-002', 'Database name is required for delete', 'ERROR');
    }

    try {
      // Delete using direct HTTP v3 delete endpoint or query if supported
      const axiosAgent = new https.Agent({
        rejectUnauthorized: this.config.tls.enabled ? this.config.tls.rejectUnauthorized : true,
      });

      await axios.post(
        `${this.config.url}/api/v3/delete`,
        {
          start: params.start,
          stop: params.stop,
          predicate: params.predicate,
        },
        {
          params: { database: db },
          headers: {
            Authorization: `Token ${this.config.auth.token}`,
          },
          httpsAgent: this.config.tls.enabled ? axiosAgent : undefined,
        }
      );
    } catch (err: any) {
      throw this.mapError(err, 'delete');
    }
  }

  public async discover(params: {
    type: 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys';
    bucket?: string;
    measurement?: string;
  }): Promise<DiscoveryResult> {
    switch (params.type) {
      case 'buckets': {
        // v3 doesn't have an easy public SQL SHOW DATABASES in some environments,
        // but we can return the configured database or query information_schema.schemata
        const db = this.config.auth.bucket || this.config.auth.database || '';
        return { buckets: [db], databases: [db] };
      }
      case 'measurements': {
        const res = await this.query({
          language: 'sql',
          statement: 'SHOW TABLES',
        });
        const measurements = res.rows.map((r: any) => String(r.table_name || r.name));
        return { measurements };
      }
      case 'tagKeys': {
        if (!params.measurement) {
          throw this.createError('INF-CFG-002', 'Measurement name is required for tagKeys discovery', 'ERROR');
        }
        // Query information_schema to find columns that represent tags
        const res = await this.query({
          language: 'sql',
          statement: `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = '${params.measurement}'`,
        });
        // In v3, tags are columns with string/dictionary types. We return them as tagKeys.
        const tagKeys = res.rows
          .filter((r: any) => String(r.data_type).toLowerCase().includes('dictionary') || String(r.data_type).toLowerCase().includes('utf8'))
          .map((r: any) => String(r.column_name));
        return { tagKeys };
      }
      case 'fieldKeys': {
        if (!params.measurement) {
          throw this.createError('INF-CFG-002', 'Measurement name is required for fieldKeys discovery', 'ERROR');
        }
        // Query information_schema to find field columns
        const res = await this.query({
          language: 'sql',
          statement: `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = '${params.measurement}'`,
        });
        const fieldKeys = res.rows
          .filter((r: any) => !String(r.data_type).toLowerCase().includes('dictionary') && r.column_name !== 'time')
          .map((r: any) => ({
            name: String(r.column_name),
            type: this.mapSqlTypeToFieldType(r.data_type),
          }));
        return { fieldKeys };
      }
      default:
        throw new Error(`Unsupported discovery type: ${params.type}`);
    }
  }

  public async health(): Promise<HealthStatus> {
    try {
      const start = Date.now();
      await this.verifyConnection();
      const latency = Date.now() - start;

      return {
        healthy: true,
        status: 'healthy',
        latency,
        version: '3.x',
        uptime: Math.floor((Date.now() - this.startTime) / 1000),
        lastWrite: this.lastWriteTime,
        lastError: this.lastErrorMsg,
        queue: { pending: 0, failed: 0 },
        connection: { pool: 1, maxPool: 1 },
      };
    } catch (err: any) {
      return {
        healthy: false,
        status: 'offline',
        latency: 0,
        version: '3.x',
        uptime: Math.floor((Date.now() - this.startTime) / 1000),
        lastWrite: this.lastWriteTime,
        lastError: err.message,
        queue: { pending: 0, failed: 0 },
        connection: { pool: 0, maxPool: 1 },
      };
    }
  }

  public async close(): Promise<void> {
    // No-op
  }

  private async verifyConnection(): Promise<void> {
    try {
      // Run a simple limits query
      const iterator = await this.client.query('SELECT 1');
      for await (const _ of iterator) {
        break;
      }
    } catch (err: any) {
      throw this.mapError(err, 'connection test');
    }
  }

  private mapSqlTypeToFieldType(sqlType: string): 'float' | 'integer' | 'string' | 'boolean' {
    const s = String(sqlType).toLowerCase();
    if (s.includes('double') || s.includes('float')) return 'float';
    if (s.includes('int') || s.includes('long')) return 'integer';
    if (s.includes('bool')) return 'boolean';
    return 'string';
  }

  private escapeString(val: string): string {
    return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  private escapeKey(val: string): string {
    return val.replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/=/g, '\\=').replace(/ /g, '\\ ');
  }

  private toLineProtocol(points: InfluxPoint[]): string {
    return points
      .map((p) => {
        const escapedMeasurement = this.escapeKey(p.measurement);
        const tagsStr = p.tags
          ? ',' +
            Object.entries(p.tags)
              .map(([k, v]) => `${this.escapeKey(k)}=${this.escapeKey(v)}`)
              .join(',')
          : '';

        const fieldsStr = Object.entries(p.fields)
          .map(([k, v]) => {
            const escKey = this.escapeKey(k);
            if (typeof v === 'string') {
              return `${escKey}="${this.escapeString(v)}"`;
            }
            if (typeof v === 'number') {
              return `${escKey}=${v}`;
            }
            if (typeof v === 'boolean') {
              return `${escKey}=${v ? 't' : 'f'}`;
            }
            return `${escKey}=${v}`;
          })
          .join(',');

        const tsStr = p.timestamp ? ' ' + p.timestamp : '';
        return `${escapedMeasurement}${tagsStr} ${fieldsStr}${tsStr}`;
      })
      .join('\n');
  }

  private mapError(err: any, context: string): InfluxError {
    let code = 'INF-UNK-001';
    let message = err.message ?? `Error during ${context}`;
    let httpStatus: number | undefined = undefined;
    let retryable = true;

    if (err.status) {
      httpStatus = err.status;
    }

    if (httpStatus) {
      if (httpStatus === 401 || httpStatus === 403) {
        return this.createError('INF-AUTH-001', 'Authentication failed', 'ERROR', httpStatus);
      }
      if (httpStatus >= 400 && httpStatus < 500) {
        retryable = false;
        return this.createError('INF-SRV-002', `InfluxDB v3 Client Error: ${message}`, 'ERROR', httpStatus);
      }
      if (httpStatus >= 500) {
        return this.createError('INF-SRV-001', `InfluxDB v3 Server Error: ${message}`, 'ERROR', httpStatus);
      }
    }

    if (err.code === 'ECONNREFUSED') {
      return this.createError('INF-NET-001', `Connection refused to ${this.config.url}`, 'ERROR');
    }
    if (err.code === 'ETIMEOUT' || err.code === 'ECONNABORTED') {
      return this.createError('INF-NET-002', 'Connection timeout', 'ERROR');
    }

    return {
      code,
      message,
      retryable,
      severity: 'ERROR',
      details: {
        httpStatus,
      },
    };
  }

  private createError(
    code: string,
    message: string,
    severity: 'INFO' | 'WARN' | 'ERROR' | 'FATAL',
    httpStatus?: number
  ): InfluxError {
    return {
      code,
      message,
      retryable: code !== 'INF-CFG-002' && code !== 'INF-AUTH-001' && code !== 'INF-SRV-002',
      severity,
      details: {
        httpStatus,
      },
    };
  }
}
