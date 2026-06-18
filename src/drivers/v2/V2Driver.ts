import { InfluxDB, Point, WriteApi, QueryApi } from '@influxdata/influxdb-client';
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

export class V2Driver implements InfluxDriver {
  private client!: InfluxDB;
  private config!: ConnectionConfig;
  private startTime = Date.now();
  private lastWriteTime: string | null = null;
  private lastErrorMsg: string | null = null;

  public async connect(config: ConnectionConfig): Promise<void> {
    this.config = config;

    const transportOptions: any = {
      timeout: config.timeout,
    };

    if (config.tls.enabled) {
      transportOptions.agent = new https.Agent({
        rejectUnauthorized: config.tls.rejectUnauthorized,
        ca: config.tls.ca,
        cert: config.tls.cert,
        key: config.tls.key,
        keepAlive: config.keepAlive,
      });
    }

    this.client = new InfluxDB({
      url: config.url,
      token: config.auth.token,
      transportOptions,
    });

    // Run health check to verify token and url
    await this.verifyConnection();
  }

  public async write(
    points: InfluxPoint[],
    options?: { bucket?: string; database?: string }
  ): Promise<WriteResult> {
    const org = this.config.auth.org;
    const bucket = options?.bucket || this.config.auth.bucket;

    if (!org) {
      throw this.createError('INF-CFG-002', 'Organization (org) is required for v2 write', 'ERROR');
    }
    if (!bucket) {
      throw this.createError('INF-CFG-002', 'Bucket is required for v2 write', 'ERROR');
    }

    const start = Date.now();
    const writeApi = this.client.getWriteApi(org, bucket, 'ns');

    try {
      const sdkPoints = points.map((p) => {
        const pt = new Point(p.measurement);
        if (p.tags) {
          for (const [k, v] of Object.entries(p.tags)) {
            pt.tag(k, v);
          }
        }
        for (const [k, v] of Object.entries(p.fields)) {
          if (typeof v === 'number') {
            if (Number.isInteger(v)) {
              pt.intField(k, v);
            } else {
              pt.floatField(k, v);
            }
          } else if (typeof v === 'boolean') {
            pt.booleanField(k, v);
          } else if (typeof v === 'string') {
            pt.stringField(k, v);
          }
        }
        if (p.timestamp !== undefined) {
          if (typeof p.timestamp === 'number') {
            pt.timestamp(String(p.timestamp));
          } else {
            pt.timestamp(p.timestamp);
          }
        }
        return pt;
      });

      writeApi.writePoints(sdkPoints);
      await writeApi.close();

      this.lastWriteTime = new Date().toISOString();
      return {
        success: true,
        written: points.length,
        duration: Date.now() - start,
        batched: points.length > 1,
      };
    } catch (err: any) {
      this.lastErrorMsg = err.message;
      try {
        await writeApi.close();
      } catch {}
      throw this.mapError(err, 'write');
    }
  }

  public async query(params: QueryParams): Promise<QueryResult> {
    const org = this.config.auth.org;
    if (!org) {
      throw this.createError('INF-CFG-002', 'Organization (org) is required for v2 query', 'ERROR');
    }

    const start = Date.now();
    const queryApi = this.client.getQueryApi(org);
    const rows: Array<Record<string, unknown>> = [];

    try {
      await new Promise<void>((resolve, reject) => {
        queryApi.queryRows(params.statement, {
          next(row, tableMeta) {
            rows.push(tableMeta.toObject(row));
          },
          error(err) {
            reject(err);
          },
          complete() {
            resolve();
          },
        });
      });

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
    const org = this.config.auth.org;
    const bucket = params.bucket || this.config.auth.bucket;

    if (!org || !bucket) {
      throw this.createError('INF-CFG-002', 'Org and Bucket are required for delete', 'ERROR');
    }

    try {
      // Use HTTP delete endpoint since SDK doesn't expose clean delete in all versions
      const axiosAgent = new https.Agent({
        rejectUnauthorized: this.config.tls.enabled ? this.config.tls.rejectUnauthorized : true,
      });

      await axios.post(
        `${this.config.url}/api/v2/delete`,
        {
          start: params.start,
          stop: params.stop,
          predicate: params.predicate,
        },
        {
          params: { org, bucket },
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
    const bucket = params.bucket || this.config.auth.bucket;
    if (params.type !== 'buckets' && !bucket) {
      throw this.createError('INF-CFG-002', 'Bucket name is required for discovery', 'ERROR');
    }

    switch (params.type) {
      case 'buckets': {
        const res = await this.query({
          language: 'flux',
          statement: 'buckets()',
        });
        const buckets = res.rows.map((r: any) => String(r.name));
        return { buckets };
      }
      case 'measurements': {
        const res = await this.query({
          language: 'flux',
          statement: `import "influxdata/influxdb/schema"
            schema.measurements(bucket: "${bucket}")`,
        });
        const measurements = res.rows.map((r: any) => String(r._value));
        return { measurements };
      }
      case 'tagKeys': {
        if (!params.measurement) {
          throw this.createError('INF-CFG-002', 'Measurement name is required for tagKeys discovery', 'ERROR');
        }
        const res = await this.query({
          language: 'flux',
          statement: `import "influxdata/influxdb/schema"
            schema.measurementTagKeys(bucket: "${bucket}", measurement: "${params.measurement}")`,
        });
        const tagKeys = res.rows.map((r: any) => String(r._value)).filter((t) => !t.startsWith('_'));
        return { tagKeys };
      }
      case 'fieldKeys': {
        if (!params.measurement) {
          throw this.createError('INF-CFG-002', 'Measurement name is required for fieldKeys discovery', 'ERROR');
        }
        const res = await this.query({
          language: 'flux',
          statement: `import "influxdata/influxdb/schema"
            schema.measurementFieldKeys(bucket: "${bucket}", measurement: "${params.measurement}")`,
        });
        const fieldKeys = res.rows.map((r: any) => ({
          name: String(r._value),
          type: 'float' as const, // default type representation for v2 discovery query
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
      const axiosAgent = new https.Agent({
        rejectUnauthorized: this.config.tls.enabled ? this.config.tls.rejectUnauthorized : true,
      });

      const response = await axios.get(`${this.config.url}/health`, {
        timeout: this.config.timeout,
        httpsAgent: this.config.tls.enabled ? axiosAgent : undefined,
      });

      const latency = Date.now() - start;
      const status = response.data?.status === 'pass' ? 'healthy' : 'degraded';

      return {
        healthy: response.data?.status === 'pass',
        status: status as any,
        latency,
        version: response.data?.version ?? '2.x',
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
        version: '2.x',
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
      // Query a tiny flux command to check if auth token is active
      const org = this.config.auth.org;
      if (org) {
        const queryApi = this.client.getQueryApi(org);
        await queryApi.queryRaw('buckets() |> limit(n:1)');
      }
    } catch (err: any) {
      throw this.mapError(err, 'connection test');
    }
  }

  private mapError(err: any, context: string): InfluxError {
    let code = 'INF-UNK-001';
    let message = err.message ?? `Error during ${context}`;
    let httpStatus: number | undefined = undefined;
    let retryable = true;

    // Check if error matches InfluxDB SDK format or Axios
    if (err.status) {
      httpStatus = err.status;
    } else if (err.response?.status) {
      httpStatus = err.response.status;
    }

    if (httpStatus) {
      if (httpStatus === 401 || httpStatus === 403) {
        return this.createError('INF-AUTH-001', 'Authentication failed: Invalid credentials or token', 'ERROR', httpStatus);
      }
      if (httpStatus >= 400 && httpStatus < 500) {
        retryable = false;
        return this.createError('INF-SRV-002', `InfluxDB Client Error: ${message}`, 'ERROR', httpStatus);
      }
      if (httpStatus >= 500) {
        return this.createError('INF-SRV-001', `InfluxDB Server Error: ${message}`, 'ERROR', httpStatus);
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
        influxResponse: err.body ?? JSON.stringify(err.response?.data),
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
