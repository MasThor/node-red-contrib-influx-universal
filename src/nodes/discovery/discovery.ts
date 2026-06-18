import { NodeAPI, Node, NodeDef } from 'node-red';
import { InfluxConfigNodeInstance } from '../config/config';
import { DiscoveryService } from '../../core/DiscoveryService';
import { InfluxError } from '../../types';

interface DiscoveryNodeDef extends NodeDef {
  connection: string;
  discoverType: 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys';
  bucket?: string;
  measurement?: string;
  cacheTtl: number;
}

export default function (RED: NodeAPI) {
  function InfluxDiscoveryNode(this: Node, n: DiscoveryNodeDef) {
    RED.nodes.createNode(this, n);

    const configNode = RED.nodes.getNode(n.connection) as InfluxConfigNodeInstance;
    if (!configNode) {
      this.status({ fill: 'red', shape: 'ring', text: 'no connection config' });
      this.error('Missing InfluxDB connection configuration');
      return;
    }

    const node = this;
    node.status({ fill: 'yellow', shape: 'dot', text: 'connecting' });

    const discoveryService = new DiscoveryService(node.id, configNode.connectionManager, {
      discoveryTtlSeconds: n.cacheTtl || 300,
      metadataTtlSeconds: 60,
    });

    node.status({ fill: 'green', shape: 'dot', text: 'ready' });

    node.on('input', async (msg: any, send: any, done: any) => {
      try {
        node.status({ fill: 'blue', shape: 'dot', text: 'discovering' });

        const dMsg = msg.discover || {};
        const type = dMsg.type || n.discoverType || 'buckets';
        const bucket = dMsg.bucket || n.bucket || configNode.config.auth.bucket || configNode.config.auth.database;
        const measurement = dMsg.measurement || n.measurement;

        const start = Date.now();
        const result = await discoveryService.discover({ type, bucket, measurement });
        const duration = Date.now() - start;

        node.status({ fill: 'green', shape: 'dot', text: 'discovery success' });

        let items: any[] = [];
        if (type === 'buckets') {
          items = result.buckets || result.databases || [];
        } else if (type === 'measurements') {
          items = result.measurements || [];
        } else if (type === 'tagKeys') {
          items = result.tagKeys || [];
        } else if (type === 'fieldKeys') {
          items = result.fieldKeys || [];
        }

        msg.payload = {
          type,
          items,
          fromCache: false, // will be handled or checked inside service
          duration,
        };

        send([msg, null]);
        done();
      } catch (err: any) {
        node.status({ fill: 'red', shape: 'dot', text: 'discovery failed' });
        node.error(`InfluxDB Discovery Failed: ${err.message}`);

        const influxErr: InfluxError = {
          code: err.code || 'INF-SRV-002',
          message: err.message || 'Discovery operation failed',
          retryable: false,
          severity: 'ERROR',
          details: {
            ...err.details,
          },
        };

        msg.error = influxErr;
        send([null, msg]);
        done();
      }
    });

    node.on('close', (done: () => void) => {
      discoveryService.clearCache();
      done();
    });
  }

  RED.nodes.registerType('influx-discovery', InfluxDiscoveryNode);
}
