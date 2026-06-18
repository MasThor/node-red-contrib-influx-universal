import { ConnectionConfig, InfluxDriver, HealthStatus } from '../types';
import { createDriver } from '../drivers';
import { MetricsCollector } from '../telemetry/MetricsCollector';

export class ConnectionManager {
  private config: ConnectionConfig;
  private driver?: InfluxDriver;
  private status: 'disconnected' | 'connecting' | 'connected' | 'error' = 'disconnected';
  private reconnectTimer: NodeJS.Timeout | null = null;
  private metrics = MetricsCollector.getInstance();
  private nodeId: string;
  private connectPromise: Promise<void> | null = null;

  constructor(nodeId: string, config: ConnectionConfig) {
    this.nodeId = nodeId;
    this.config = config;
  }

  public async connect(attempt = 1): Promise<void> {
    if (this.status === 'connected') {
      return;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.status = 'connecting';
    this.metrics.recordActiveConnections(this.nodeId, 0);

    this.connectPromise = (async () => {
      try {
        if (!this.driver) {
          this.driver = createDriver(this.config);
        }

        await this.driver.connect(this.config);
        this.status = 'connected';
        this.metrics.recordActiveConnections(this.nodeId, 1);
        this.connectPromise = null;
      } catch (err: any) {
        this.status = 'error';
        this.connectPromise = null;
        this.metrics.recordRetry(this.nodeId, err.code || 'INF-NET-001');

        const maxAttempts = this.config.timeout ? 5 : 5; // default 5 attempts
        if (attempt <= maxAttempts) {
          const delay = this.calculateDelay(attempt);
          this.reconnectTimer = setTimeout(() => {
            this.connect(attempt + 1);
          }, delay);
        } else {
          throw err;
        }
      }
    })();

    return this.connectPromise;
  }

  public async disconnect(): Promise<void> {
    this.status = 'disconnected';
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.driver) {
      await this.driver.close();
    }
    this.metrics.recordActiveConnections(this.nodeId, 0);
  }

  public getDriver(): InfluxDriver {
    if (!this.driver || this.status !== 'connected') {
      throw new Error('Driver is not connected. Call connect() first.');
    }
    return this.driver;
  }

  public getStatus(): 'disconnected' | 'connecting' | 'connected' | 'error' {
    return this.status;
  }

  public async health(): Promise<HealthStatus> {
    if (!this.driver) {
      return {
        healthy: false,
        status: 'offline',
        latency: 0,
        version: 'unknown',
        uptime: 0,
        lastWrite: null,
        lastError: 'No driver initialized',
        queue: { pending: 0, failed: 0 },
        connection: { pool: 0, maxPool: 1 },
      };
    }
    const h = await this.driver.health();
    h.status = this.status === 'connected' ? h.status : 'offline';
    return h;
  }

  private calculateDelay(attempt: number): number {
    const baseDelay = 1000 * Math.pow(2, attempt - 1); // 1s, 2s, 4s, 8s
    const maxDelay = 30000;
    const delay = Math.min(baseDelay, maxDelay);
    const jitter = (Math.random() * 0.4 - 0.2) * delay; // +- 20%
    return delay + jitter;
  }
}
