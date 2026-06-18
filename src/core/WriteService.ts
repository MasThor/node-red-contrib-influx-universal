import { InfluxPoint, WriteResult, InfluxError } from '../types';
import { ConnectionManager } from './ConnectionManager';
import { MemoryQueue } from '../queue/MemoryQueue';
import { MetricsCollector } from '../telemetry/MetricsCollector';

export interface WriteServiceConfig {
  batchSize: number;
  flushInterval: number;
  maxRetries: number;
  retryDelay: number;
  concurrency: number;
  queueMaxSize: number;
  queueTtl: number;
  queueOverflowStrategy: 'reject' | 'drop-oldest';
}

export class WriteService {
  private connectionManager: ConnectionManager;
  private queue: MemoryQueue;
  private config: WriteServiceConfig;
  private nodeId: string;
  private metrics = MetricsCollector.getInstance();
  private flushTimer: NodeJS.Timeout | null = null;
  private activeWrites = 0;
  private lastFlushSuccess = true;
  private onErrorCallback?: (err: InfluxError) => void;
  private onSuccessCallback?: (res: WriteResult & { points: InfluxPoint[] }) => void;

  constructor(
    nodeId: string,
    connectionManager: ConnectionManager,
    config: Partial<WriteServiceConfig>,
    onSuccess?: (res: WriteResult & { points: InfluxPoint[] }) => void,
    onError?: (err: InfluxError) => void
  ) {
    this.nodeId = nodeId;
    this.connectionManager = connectionManager;
    this.onSuccessCallback = onSuccess;
    this.onErrorCallback = onError;

    this.config = {
      batchSize: config.batchSize ?? 1000,
      flushInterval: config.flushInterval ?? 1000,
      maxRetries: config.maxRetries ?? 5,
      retryDelay: config.retryDelay ?? 1000,
      concurrency: config.concurrency ?? 2,
      queueMaxSize: config.queueMaxSize ?? 10000,
      queueTtl: config.queueTtl ?? 60000,
      queueOverflowStrategy: config.queueOverflowStrategy ?? 'reject',
    };

    this.queue = new MemoryQueue({
      maxSize: this.config.queueMaxSize,
      entryTtl: this.config.queueTtl,
      overflowStrategy: this.config.queueOverflowStrategy,
    });

    this.startFlushTimer();
  }

  public async write(points: InfluxPoint[]): Promise<void> {
    try {
      this.queue.enqueue(points);
      this.metrics.recordQueueSize(this.nodeId, this.queue.size());

      if (this.queue.size() >= this.config.batchSize) {
        this.triggerFlush();
      }
    } catch (err: any) {
      this.metrics.recordQueueDropped(this.nodeId, points.length);
      throw err;
    }
  }

  public triggerFlush(): void {
    if (this.activeWrites >= this.config.concurrency) {
      return;
    }
    this.flush().catch((err) => {
      if (this.onErrorCallback) {
        this.onErrorCallback(err);
      }
    });
  }

  public async flush(): Promise<void> {
    if (this.queue.size() === 0 || this.activeWrites >= this.config.concurrency) {
      return;
    }

    this.activeWrites++;
    const pointsToFlush = this.queue.dequeue(this.config.batchSize);
    this.metrics.recordQueueSize(this.nodeId, this.queue.size());

    try {
      const result = await this.connectionManager.getDriver().write(pointsToFlush);
      this.activeWrites--;
      this.lastFlushSuccess = true;
      this.metrics.recordWrite(this.nodeId, 'success', result.duration);

      if (this.onSuccessCallback) {
        this.onSuccessCallback({ ...result, points: pointsToFlush });
      }

      // Check if we need to flush more
      if (this.queue.size() > 0) {
        this.triggerFlush();
      }
    } catch (err: any) {
      this.activeWrites--;
      this.lastFlushSuccess = false;
      this.metrics.recordWrite(this.nodeId, 'failure', 0);

      // Handle retries
      if (err.retryable) {
        await this.handleRetry(pointsToFlush, err, 1);
      } else {
        if (this.onErrorCallback) {
          const influxErr: InfluxError = {
            code: err.code || 'INF-SRV-002',
            message: err.message || 'Write failed',
            retryable: false,
            severity: 'ERROR',
            details: {
              ...err.details,
              originalPayload: pointsToFlush,
              retriesLeft: 0,
            },
          };
          this.onErrorCallback(influxErr);
        }
      }
    }
  }

  public shutdown(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private startFlushTimer(): void {
    this.flushTimer = setInterval(() => {
      this.triggerFlush();
    }, this.config.flushInterval);
  }

  private async handleRetry(points: InfluxPoint[], originalError: InfluxError, attempt: number): Promise<void> {
    const retriesLeft = this.config.maxRetries - attempt;

    if (retriesLeft <= 0) {
      this.metrics.recordQueueDropped(this.nodeId, points.length);
      if (this.onErrorCallback) {
        const influxErr: InfluxError = {
          ...originalError,
          retriesLeft: 0,
          details: {
            ...originalError.details,
            originalPayload: points,
            retriesLeft: 0,
          },
        };
        this.onErrorCallback(influxErr);
      }
      return;
    }

    this.metrics.recordRetry(this.nodeId, originalError.code);
    const delay = this.config.retryDelay * Math.pow(2, attempt - 1);

    setTimeout(async () => {
      try {
        const result = await this.connectionManager.getDriver().write(points);
        this.metrics.recordWrite(this.nodeId, 'success', result.duration);
        if (this.onSuccessCallback) {
          this.onSuccessCallback({ ...result, points });
        }
      } catch (err: any) {
        if (err.retryable) {
          await this.handleRetry(points, err, attempt + 1);
        } else {
          this.metrics.recordQueueDropped(this.nodeId, points.length);
          if (this.onErrorCallback) {
            const influxErr: InfluxError = {
              ...err,
              details: {
                ...err.details,
                originalPayload: points,
                retriesLeft: 0,
              },
            };
            this.onErrorCallback(influxErr);
          }
        }
      }
    }, delay);
  }
}
