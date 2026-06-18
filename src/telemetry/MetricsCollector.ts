export class MetricsCollector {
  private static instance: MetricsCollector;
  
  // Storage structure: Map<nodeId, Metrics>
  private writeCounts = new Map<string, Map<string, number>>(); // status -> count
  private writeDurations = new Map<string, number[]>();
  private queryCounts = new Map<string, Map<string, number>>(); // status -> count
  private queryDurations = new Map<string, number[]>();
  private queueSizes = new Map<string, number>();
  private queueDropped = new Map<string, number>();
  private activeConnections = new Map<string, number>();
  private retryCounts = new Map<string, Map<string, number>>(); // errorCode -> count
  private cacheHits = new Map<string, Map<string, number>>(); // cacheType -> count
  private cacheMisses = new Map<string, Map<string, number>>(); // cacheType -> count

  private constructor() {}

  public static getInstance(): MetricsCollector {
    if (!MetricsCollector.instance) {
      MetricsCollector.instance = new MetricsCollector();
    }
    return MetricsCollector.instance;
  }

  public recordWrite(nodeId: string, status: string, durationMs: number): void {
    // Record Count
    if (!this.writeCounts.has(nodeId)) {
      this.writeCounts.set(nodeId, new Map());
    }
    const nodeCounts = this.writeCounts.get(nodeId)!;
    nodeCounts.set(status, (nodeCounts.get(status) ?? 0) + 1);

    // Record Duration
    if (!this.writeDurations.has(nodeId)) {
      this.writeDurations.set(nodeId, []);
    }
    this.writeDurations.get(nodeId)!.push(durationMs);
  }

  public recordQuery(nodeId: string, status: string, durationMs: number): void {
    // Record Count
    if (!this.queryCounts.has(nodeId)) {
      this.queryCounts.set(nodeId, new Map());
    }
    const nodeCounts = this.queryCounts.get(nodeId)!;
    nodeCounts.set(status, (nodeCounts.get(status) ?? 0) + 1);

    // Record Duration
    if (!this.queryDurations.has(nodeId)) {
      this.queryDurations.set(nodeId, []);
    }
    this.queryDurations.get(nodeId)!.push(durationMs);
  }

  public recordQueueSize(nodeId: string, size: number): void {
    this.queueSizes.set(nodeId, size);
  }

  public recordQueueDropped(nodeId: string, count: number): void {
    this.queueDropped.set(nodeId, (this.queueDropped.get(nodeId) ?? 0) + count);
  }

  public recordRetry(nodeId: string, errorCode: string): void {
    if (!this.retryCounts.has(nodeId)) {
      this.retryCounts.set(nodeId, new Map());
    }
    const nodeRetries = this.retryCounts.get(nodeId)!;
    nodeRetries.set(errorCode, (nodeRetries.get(errorCode) ?? 0) + 1);
  }

  public recordCache(nodeId: string, cacheType: string, hit: boolean): void {
    const targetMap = hit ? this.cacheHits : this.cacheMisses;
    if (!targetMap.has(nodeId)) {
      targetMap.set(nodeId, new Map());
    }
    const subMap = targetMap.get(nodeId)!;
    subMap.set(cacheType, (subMap.get(cacheType) ?? 0) + 1);
  }

  public recordActiveConnections(nodeId: string, count: number): void {
    this.activeConnections.set(nodeId, count);
  }

  public getMetrics(nodeId: string) {
    const durations = this.writeDurations.get(nodeId) ?? [];
    const queryDurs = this.queryDurations.get(nodeId) ?? [];
    
    return {
      writeTotal: Array.from(this.writeCounts.get(nodeId)?.entries() ?? []).reduce((acc, [, val]) => acc + val, 0),
      writeSuccess: this.writeCounts.get(nodeId)?.get('success') ?? 0,
      writeFailure: this.writeCounts.get(nodeId)?.get('failure') ?? 0,
      writeDurationsPercentiles: this.calculatePercentiles(durations),
      queryTotal: Array.from(this.queryCounts.get(nodeId)?.entries() ?? []).reduce((acc, [, val]) => acc + val, 0),
      querySuccess: this.queryCounts.get(nodeId)?.get('success') ?? 0,
      queryFailure: this.queryCounts.get(nodeId)?.get('failure') ?? 0,
      queryDurationsPercentiles: this.calculatePercentiles(queryDurs),
      queueSize: this.queueSizes.get(nodeId) ?? 0,
      queueDropped: this.queueDropped.get(nodeId) ?? 0,
      activeConnections: this.activeConnections.get(nodeId) ?? 0,
      retries: Object.fromEntries(this.retryCounts.get(nodeId)?.entries() ?? []),
      cacheHits: Object.fromEntries(this.cacheHits.get(nodeId)?.entries() ?? []),
      cacheMisses: Object.fromEntries(this.cacheMisses.get(nodeId)?.entries() ?? []),
    };
  }

  public clear(nodeId: string): void {
    this.writeCounts.delete(nodeId);
    this.writeDurations.delete(nodeId);
    this.queryCounts.delete(nodeId);
    this.queryDurations.delete(nodeId);
    this.queueSizes.delete(nodeId);
    this.queueDropped.delete(nodeId);
    this.activeConnections.delete(nodeId);
    this.retryCounts.delete(nodeId);
    this.cacheHits.delete(nodeId);
    this.cacheMisses.delete(nodeId);
  }

  public toPrometheusFormat(): string {
    let output = '';

    // Write counts
    output += '# HELP influx_write_total Total InfluxDB writes\n# TYPE influx_write_total counter\n';
    for (const [nodeId, map] of this.writeCounts.entries()) {
      for (const [status, count] of map.entries()) {
        output += `influx_write_total{node_id="${nodeId}",status="${status}"} ${count}\n`;
      }
    }

    // Query counts
    output += '# HELP influx_query_total Total InfluxDB queries\n# TYPE influx_query_total counter\n';
    for (const [nodeId, map] of this.queryCounts.entries()) {
      for (const [status, count] of map.entries()) {
        output += `influx_query_total{node_id="${nodeId}",status="${status}"} ${count}\n`;
      }
    }

    // Queue sizes
    output += '# HELP influx_queue_size Current pending points in memory queue\n# TYPE influx_queue_size gauge\n';
    for (const [nodeId, size] of this.queueSizes.entries()) {
      output += `influx_queue_size{node_id="${nodeId}"} ${size}\n`;
    }

    // Queue dropped
    output += '# HELP influx_queue_dropped_total Total points dropped or rejected due to size/expiry\n# TYPE influx_queue_dropped_total counter\n';
    for (const [nodeId, count] of this.queueDropped.entries()) {
      output += `influx_queue_dropped_total{node_id="${nodeId}"} ${count}\n`;
    }

    // Active connection pool
    output += '# HELP influx_connection_pool_active Active connection count\n# TYPE influx_connection_pool_active gauge\n';
    for (const [nodeId, count] of this.activeConnections.entries()) {
      output += `influx_connection_pool_active{node_id="${nodeId}"} ${count}\n`;
    }

    return output;
  }

  private calculatePercentiles(values: number[]): { p50: number; p95: number; p99: number } {
    if (values.length === 0) {
      return { p50: 0, p95: 0, p99: 0 };
    }
    const sorted = [...values].sort((a, b) => a - b);
    return {
      p50: sorted[Math.floor(sorted.length * 0.50)],
      p95: sorted[Math.floor(sorted.length * 0.95)] ?? sorted[sorted.length - 1],
      p99: sorted[Math.floor(sorted.length * 0.99)] ?? sorted[sorted.length - 1],
    };
  }
}
