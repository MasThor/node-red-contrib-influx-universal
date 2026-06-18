import axios, { AxiosInstance } from 'axios';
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

export class V1Driver implements InfluxDriver {
  private client!: AxiosInstance;
  private config!: ConnectionConfig;
  private startTime = Date.now();
  private lastWriteTime: string | null = null;
  private lastErrorMsg: string | null = null;

  public async connect(config: ConnectionConfig): Promise<void> {
    this.config = config;

    const httpsAgent = new https.Agent({
      rejectUnauthorized: config.tls.enabled ? config.tls.rejectUnauthorized : true,
      ca: config.tls.ca,
      cert: config.tls.cert,
      key: config.tls.key,
      keepAlive: config.keepAlive,
    });

    const headers: Record<string, string> = {};
    if (config.auth.type === 'basic' && config.auth.username && config.auth.password) {
      const authBase64 = Buffer.from(`${config.auth.username}:${config.auth.password}`).toString('base64');
      headers['Authorization'] = `Basic ${authBase64}`;
    }

    this.client = axios.create({
      baseURL: config.url,
      timeout: config.timeout,
      headers,
      httpsAgent,
    });

    // Verify connection using ping
    await this.ping();
  }

  public async write(
    points: InfluxPoint[],
    options?: { bucket?: string; database?: string }
  ): Promise<WriteResult> {
    const db = options?.database || this.config.auth.database;
    if (!db) {
      throw this.createError('INF-CFG-002', 'Database name is required for v1 write', 'ERROR');
    }

    const start = Date.now();
    const payload = this.toLineProtocol(points);

    try {
      await this.client.post('/write', payload, {
        params: {
          db,
          precision: 'ns',
        },
      });

      this.lastWriteTime = new Date().toISOString();
      return {
        success: true,
        written: points.length,
        duration: Date.now() - start,
        batched: points.length > 1,
      };
    } catch (err: any) {
      this.lastErrorMsg = err.message;
      throw this.mapAxiosError(err, 'write');
    }
  }

  public async query(params: QueryParams): Promise<QueryResult> {
    const db = params.database || this.config.auth.database;
    if (!db) {
      throw this.createError('INF-CFG-002', 'Database name is required for v1 query', 'ERROR');
    }

    const start = Date.now();

    try {
      const response = await this.client.get('/query', {
        params: {
          db,
          q: params.statement,
          params: params.params ? JSON.stringify(params.params) : undefined,
        },
      });

      // Format query results from InfluxQL response format
      // InfluxQL format: { results: [{ series: [{ name, columns, values }] }] }
      const rows: Array<Record<string, unknown>> = [];
      const results = response.data?.results ?? [];
      for (const res of results) {
        if (res.error) {
          throw this.createError('INF-SRV-002', res.error, 'ERROR');
        }
        const series = res.series ?? [];
        for (const s of series) {
          const name = s.name;
          const columns = s.columns ?? [];
          const values = s.values ?? [];
          for (const val of values) {
            const row: Record<string, unknown> = {};
            if (name) {
              row._measurement = name;
            }
            columns.forEach((col: string, idx: number) => {
              row[col] = val[idx];
            });
            rows.push(row);
          }
        }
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
      throw this.mapAxiosError(err, 'query');
    }
  }

  public async delete(params: DeleteParams): Promise<void> {
    const db = params.database || this.config.auth.database;
    if (!db) {
      throw this.createError('INF-CFG-002', 'Database name is required for v1 delete', 'ERROR');
    }

    // Build InfluxQL drop query or delete
    let query = `DELETE FROM "${params.predicate || '*'}" WHERE time >= '${params.start}' AND time <= '${params.stop}'`;
    if (!params.predicate) {
      query = `DELETE WHERE time >= '${params.start}' AND time <= '${params.stop}'`;
    }

    try {
      await this.client.get('/query', {
        params: {
          db,
          q: query,
        },
      });
    } catch (err: any) {
      throw this.mapAxiosError(err, 'delete');
    }
  }

  public async discover(params: {
    type: 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys';
    bucket?: string;
    measurement?: string;
  }): Promise<DiscoveryResult> {
    const db = params.bucket || this.config.auth.database;
    if (params.type !== 'buckets' && !db) {
      throw this.createError('INF-CFG-002', 'Database name is required for discovery', 'ERROR');
    }

    switch (params.type) {
      case 'buckets': {
        const res = await this.query({ language: 'influxql', statement: 'SHOW DATABASES', database: '_internal' });
        const databases = res.rows.map((r: any) => String(r.name));
        return { databases, buckets: databases };
      }
      case 'measurements': {
        const res = await this.query({ language: 'influxql', statement: 'SHOW MEASUREMENTS', database: db });
        const measurements = res.rows.map((r: any) => String(r.name));
        return { measurements };
      }
      case 'tagKeys': {
        if (!params.measurement) {
          throw this.createError('INF-CFG-002', 'Measurement name is required for tagKeys discovery', 'ERROR');
        }
        const res = await this.query({
          language: 'influxql',
          statement: `SHOW TAG KEYS FROM "${params.measurement}"`,
          database: db,
        });
        const tagKeys = res.rows.map((r: any) => String(r.tagKey));
        return { tagKeys };
      }
      case 'fieldKeys': {
        if (!params.measurement) {
          throw this.createError('INF-CFG-002', 'Measurement name is required for fieldKeys discovery', 'ERROR');
        }
        const res = await this.query({
          language: 'influxql',
          statement: `SHOW FIELD KEYS FROM "${params.measurement}"`,
          database: db,
        });
        const fieldKeys = res.rows.map((r: any) => ({
          name: String(r.fieldKey),
          type: this.mapFieldType(r.fieldType),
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
      await this.ping();
      const latency = Date.now() - start;

      return {
        healthy: true,
        status: 'healthy',
        latency,
        version: '1.x',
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
        version: '1.x',
        uptime: Math.floor((Date.now() - this.startTime) / 1000),
        lastWrite: this.lastWriteTime,
        lastError: err.message,
        queue: { pending: 0, failed: 0 },
        connection: { pool: 0, maxPool: 1 },
      };
    }
  }

  public async close(): Promise<void> {
    // Axios doesn't require explicit close
  }

  private async ping(): Promise<void> {
    try {
      await this.client.get('/ping');
    } catch (err: any) {
      throw this.mapAxiosError(err, 'ping');
    }
  }

  private mapFieldType(typeStr: string): 'float' | 'integer' | 'string' | 'boolean' {
    const t = String(typeStr).toLowerCase();
    if (t.includes('float')) return 'float';
    if (t.includes('integer')) return 'integer';
    if (t.includes('string')) return 'string';
    if (t.includes('boolean')) return 'boolean';
    return 'float';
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

  private mapAxiosError(err: any, context: string): InfluxError {
    const code = err.code ?? 'INF-UNK-001';
    let message = err.message ?? `Error during ${context}`;
    let httpStatus: number | undefined = undefined;
    let retryable = true;

    if (err.response) {
      httpStatus = err.response.status;
      message = err.response.data?.error ?? message;
      if (httpStatus === 401 || httpStatus === 403) {
        return this.createError('INF-AUTH-001', 'Authentication failed', 'ERROR', httpStatus);
      }
      if (httpStatus >= 400 && httpStatus < 500) {
        retryable = false;
        return this.createError('INF-SRV-002', `InfluxDB Client Error (${httpStatus}): ${message}`, 'ERROR', httpStatus);
      }
      if (httpStatus >= 500) {
        return this.createError('INF-SRV-001', `InfluxDB Server Error (${httpStatus}): ${message}`, 'ERROR', httpStatus);
      }
    }

    if (code === 'ECONNREFUSED') {
      return this.createError('INF-NET-001', `Connection refused to ${this.config.url}`, 'ERROR', undefined);
    }
    if (code === 'ETIMEOUT' || code === 'ECONNABORTED') {
      return this.createError('INF-NET-002', 'Connection timeout', 'ERROR', undefined);
    }

    return {
      code: 'INF-UNK-001',
      message,
      retryable,
      severity: 'ERROR',
      details: {
        httpStatus,
        influxResponse: typeof err.response?.data === 'string' ? err.response.data : JSON.stringify(err.response?.data),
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
