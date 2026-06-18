export interface ConnectionConfig {
  version: 1 | 2 | 3;
  url: string;
  auth: {
    type: 'token' | 'basic' | 'none';
    token?: string;
    username?: string;
    password?: string;
    org?: string;
    bucket?: string;
    database?: string;
  };
  tls: {
    enabled: boolean;
    rejectUnauthorized: boolean;
    ca?: string;
    cert?: string;
    key?: string;
  };
  timeout: number;
  keepAlive: boolean;
}

export interface InfluxPoint {
  measurement: string;
  fields: Record<string, number | string | boolean>;
  tags?: Record<string, string>;
  timestamp?: number | string; // Epoch ns or ISO8601 string
}

export interface WriteResult {
  success: boolean;
  written: number;
  duration: number; // ms
  batched: boolean;
}

export interface HealthStatus {
  healthy: boolean;
  status: 'healthy' | 'degraded' | 'critical' | 'offline';
  latency: number; // ms
  version: string;
  uptime: number; // seconds
  lastWrite: string | null; // ISO8601
  lastError: string | null;
  queue: { pending: number; failed: number };
  connection: { pool: number; maxPool: number };
}

export interface InfluxError {
  code: string; // "INF-{CATEGORY}-{NNN}"
  message: string;
  retryable: boolean;
  severity: 'INFO' | 'WARN' | 'ERROR' | 'FATAL';
  details: {
    originalPayload?: unknown;
    influxResponse?: string;
    httpStatus?: number;
    retriesLeft?: number;
    query?: string;
  };
}

export interface QueryParams {
  language: 'flux' | 'influxql' | 'sql';
  statement: string;
  params?: Record<string, unknown>;
  database?: string;
  options?: {
    timeout?: number;
    useCache?: boolean;
  };
}

export interface QueryResult {
  rows: Array<Record<string, unknown>>;
  meta: {
    rowCount: number;
    duration: number;
    fromCache: boolean;
  };
}

export interface DeleteParams {
  bucket?: string;
  database?: string;
  start: string; // ISO8601
  stop: string; // ISO8601
  predicate?: string;
}

export interface FieldKey {
  name: string;
  type: 'float' | 'integer' | 'string' | 'boolean';
}

export interface DiscoveryResult {
  buckets?: string[];
  databases?: string[];
  measurements?: string[];
  tagKeys?: string[];
  fieldKeys?: FieldKey[];
}

export interface InfluxDriver {
  connect(config: ConnectionConfig): Promise<void>;
  write(points: InfluxPoint[], options?: { bucket?: string; database?: string }): Promise<WriteResult>;
  query(params: QueryParams): Promise<QueryResult>;
  delete(params: DeleteParams): Promise<void>;
  discover(params: { type: 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys'; bucket?: string; measurement?: string }): Promise<DiscoveryResult>;
  health(): Promise<HealthStatus>;
  close(): Promise<void>;
}
