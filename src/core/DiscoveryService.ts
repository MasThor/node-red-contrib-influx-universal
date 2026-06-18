import { DiscoveryResult } from '../types';
import { ConnectionManager } from './ConnectionManager';
import { LRUCache } from '../cache/LRUCache';
import { MetricsCollector } from '../telemetry/MetricsCollector';

export class DiscoveryService {
  private connectionManager: ConnectionManager;
  private cache: LRUCache<string, DiscoveryResult>;
  private nodeId: string;
  private metrics = MetricsCollector.getInstance();
  private discoveryTtlSeconds: number;
  private metadataTtlSeconds: number;

  constructor(
    nodeId: string,
    connectionManager: ConnectionManager,
    cacheConfig?: { discoveryTtlSeconds?: number; metadataTtlSeconds?: number; maxSize?: number }
  ) {
    this.nodeId = nodeId;
    this.connectionManager = connectionManager;
    this.discoveryTtlSeconds = cacheConfig?.discoveryTtlSeconds ?? 300;
    this.metadataTtlSeconds = cacheConfig?.metadataTtlSeconds ?? 60;

    this.cache = new LRUCache<string, DiscoveryResult>(
      cacheConfig?.maxSize ?? 100,
      this.discoveryTtlSeconds
    );
  }

  public async discover(params: {
    type: 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys';
    bucket?: string;
    measurement?: string;
  }): Promise<DiscoveryResult> {
    const cacheKey = `${params.type}:${params.bucket || ''}:${params.measurement || ''}`;
    
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.metrics.recordCache(this.nodeId, 'discovery', true);
      return cached;
    }
    
    this.metrics.recordCache(this.nodeId, 'discovery', false);
    
    try {
      const result = await this.connectionManager.getDriver().discover(params);
      
      const ttl = params.type === 'buckets' || params.type === 'measurements'
        ? this.discoveryTtlSeconds
        : this.metadataTtlSeconds;
      
      this.cache.set(cacheKey, result, ttl);
      
      return result;
    } catch (err: any) {
      throw err;
    }
  }

  public clearCache(): void {
    this.cache.clear();
  }
}
