import { QueryParams, QueryResult, InfluxError } from '../types';
import { ConnectionManager } from './ConnectionManager';
import { LRUCache } from '../cache/LRUCache';
import { MetricsCollector } from '../telemetry/MetricsCollector';

export class QueryService {
  private connectionManager: ConnectionManager;
  private cache?: LRUCache<string, QueryResult>;
  private nodeId: string;
  private metrics = MetricsCollector.getInstance();

  constructor(
    nodeId: string,
    connectionManager: ConnectionManager,
    cacheConfig?: { enabled: boolean; ttlSeconds?: number; maxSize?: number }
  ) {
    this.nodeId = nodeId;
    this.connectionManager = connectionManager;

    if (cacheConfig?.enabled) {
      this.cache = new LRUCache<string, QueryResult>(
        cacheConfig.maxSize ?? 100,
        cacheConfig.ttlSeconds ?? 30
      );
    }
  }

  public async query(params: QueryParams): Promise<QueryResult> {
    const cacheKey = `${params.language}:${params.statement}:${JSON.stringify(params.params)}:${params.database}`;

    if (this.cache && params.options?.useCache !== false) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        this.metrics.recordCache(this.nodeId, 'query', true);
        return {
          ...cached,
          meta: {
            ...cached.meta,
            fromCache: true,
          },
        };
      }
      this.metrics.recordCache(this.nodeId, 'query', false);
    }

    const start = Date.now();
    try {
      const result = await this.connectionManager.getDriver().query(params);
      const duration = Date.now() - start;
      
      result.meta.duration = duration;
      this.metrics.recordQuery(this.nodeId, 'success', duration);

      if (this.cache && params.options?.useCache !== false) {
        this.cache.set(cacheKey, result);
      }

      return result;
    } catch (err: any) {
      this.metrics.recordQuery(this.nodeId, 'failure', 0);
      throw err;
    }
  }

  public clearCache(): void {
    if (this.cache) {
      this.cache.clear();
    }
  }
}
