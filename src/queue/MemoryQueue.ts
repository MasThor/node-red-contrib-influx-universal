import { InfluxPoint, InfluxError } from '../types';

interface QueueEntry {
  point: InfluxPoint;
  timestamp: number; // Time enqueued
}

export class MemoryQueue {
  private queue: QueueEntry[] = [];
  private maxSize: number;
  private entryTtl: number;
  private overflowStrategy: 'reject' | 'drop-oldest';
  private droppedCount: number = 0;

  constructor(config?: {
    maxSize?: number;
    entryTtl?: number;
    overflowStrategy?: 'reject' | 'drop-oldest';
  }) {
    this.maxSize = config?.maxSize ?? 10000;
    this.entryTtl = config?.entryTtl ?? 60000;
    this.overflowStrategy = config?.overflowStrategy ?? 'reject';
  }

  public enqueue(points: InfluxPoint[]): void {
    this.cleanExpired();

    const incomingCount = points.length;
    const currentSize = this.queue.length;

    if (currentSize + incomingCount > this.maxSize) {
      if (this.overflowStrategy === 'reject') {
        const err: InfluxError = {
          code: 'INF-RL-001',
          message: `Queue limit exceeded. Cannot enqueue ${incomingCount} points. Max: ${this.maxSize}, current pending: ${currentSize}`,
          retryable: true,
          severity: 'WARN',
          details: {},
        };
        throw err;
      } else {
        // drop-oldest
        const excess = currentSize + incomingCount - this.maxSize;
        this.queue.splice(0, excess);
        this.droppedCount += excess;
      }
    }

    const now = Date.now();
    for (const point of points) {
      this.queue.push({
        point,
        timestamp: now,
      });
    }
  }

  public dequeue(count: number): InfluxPoint[] {
    this.cleanExpired();
    const batch = this.queue.splice(0, count);
    return batch.map((entry) => entry.point);
  }

  public peek(count: number): InfluxPoint[] {
    this.cleanExpired();
    return this.queue.slice(0, count).map((entry) => entry.point);
  }

  public size(): number {
    this.cleanExpired();
    return this.queue.length;
  }

  public clear(): void {
    this.queue = [];
  }

  public getDroppedCount(): number {
    return this.droppedCount;
  }

  public getMetrics(): { pending: number; failed: number } {
    this.cleanExpired();
    return {
      pending: this.queue.length,
      failed: this.droppedCount,
    };
  }

  private cleanExpired(): void {
    const now = Date.now();
    const initialLength = this.queue.length;
    this.queue = this.queue.filter((entry) => now - entry.timestamp <= this.entryTtl);
    const expiredCount = initialLength - this.queue.length;
    this.droppedCount += expiredCount;
  }
}
