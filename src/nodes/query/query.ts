import { NodeAPI, Node, NodeDef } from 'node-red';
import { InfluxConfigNodeInstance } from '../config/config';
import { QueryService } from '../../core/QueryService';
import { QueryParams, InfluxError } from '../../types';

interface QueryNodeDef extends NodeDef {
  connection: string;
  language: 'flux' | 'influxql' | 'sql';
  query: string;
  database?: string;
  cacheEnabled: boolean;
  cacheTtl: number;
}

export default function (RED: NodeAPI) {
  function InfluxQueryNode(this: Node, n: QueryNodeDef) {
    RED.nodes.createNode(this, n);

    const configNode = RED.nodes.getNode(n.connection) as InfluxConfigNodeInstance;
    if (!configNode) {
      this.status({ fill: 'red', shape: 'ring', text: 'no connection config' });
      this.error('Missing InfluxDB connection configuration');
      return;
    }

    const node = this;
    node.status({ fill: 'yellow', shape: 'dot', text: 'connecting' });

    const queryService = new QueryService(node.id, configNode.connectionManager, {
      enabled: n.cacheEnabled,
      ttlSeconds: n.cacheTtl,
    });

    node.status({ fill: 'green', shape: 'dot', text: 'ready' });

    node.on('input', async (msg: any, send: any, done: any) => {
      try {
        node.status({ fill: 'blue', shape: 'dot', text: 'querying' });

        // Merge node config defaults with msg.query options
        const qMsg = msg.query || {};
        const language = qMsg.language || n.language || 'flux';
        const statement = qMsg.statement || qMsg.query || n.query;
        const database = qMsg.database || n.database || configNode.config.auth.database;
        const params = qMsg.params || {};
        const options = qMsg.options || {};

        if (!statement) {
          throw {
            code: 'INF-CFG-002',
            message: 'Query statement is required but missing',
            retryable: false,
          };
        }

        const queryParams: QueryParams = {
          language,
          statement,
          params,
          database,
          options,
        };

        const result = await queryService.query(queryParams);

        node.status({ fill: 'green', shape: 'dot', text: 'query success' });

        msg.payload = result.rows;
        msg.queryMeta = {
          rowCount: result.meta.rowCount,
          duration: result.meta.duration,
          fromCache: result.meta.fromCache,
        };

        send([msg, null]);
        done();
      } catch (err: any) {
        node.status({ fill: 'red', shape: 'dot', text: 'query failed' });
        node.error(`InfluxDB Query Failed: ${err.message}`);

        const influxErr: InfluxError = {
          code: err.code || 'INF-SRV-002',
          message: err.message || 'Query execution failed',
          retryable: err.retryable ?? false,
          severity: 'ERROR',
          details: {
            ...err.details,
            query: err.details?.query || msg.query?.statement || n.query,
          },
        };

        msg.error = influxErr;
        send([null, msg]);
        done();
      }
    });

    node.on('close', (done: () => void) => {
      queryService.clearCache();
      done();
    });
  }

  RED.nodes.registerType('influx-query', InfluxQueryNode);
}
