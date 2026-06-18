import { NodeAPI, Node, NodeDef } from 'node-red';
import { InfluxConfigNodeInstance } from '../config/config';
import { WriteService } from '../../core/WriteService';
import { ValidationService } from '../../validator/ValidationService';
import { InfluxPoint, InfluxError, WriteResult } from '../../types';

interface WriteNodeDef extends NodeDef {
  connection: string;
  bucket?: string;
  database?: string;
  validationMode: 'strict' | 'normalize' | 'permissive';
  maxPayloadSize: number;
  batchSize: number;
  flushInterval: number;
  maxRetries: number;
  retryDelay: number;
  concurrency: number;
  queueMaxSize: number;
  queueOverflowStrategy: 'reject' | 'drop-oldest';
}

export default function (RED: NodeAPI) {
  function InfluxWriteNode(this: Node, n: WriteNodeDef) {
    RED.nodes.createNode(this, n);

    const configNode = RED.nodes.getNode(n.connection) as InfluxConfigNodeInstance;
    if (!configNode) {
      this.status({ fill: 'red', shape: 'ring', text: 'no connection config' });
      this.error('Missing InfluxDB connection configuration');
      return;
    }

    const node = this;
    node.status({ fill: 'yellow', shape: 'dot', text: 'connecting' });

    // Track active messages to route success/error correctly
    // Since write service batches points, we map msg instances to batches
    interface InFlightMessage {
      msg: any;
      send: (msg: any | any[]) => void;
      done: (err?: any) => void;
      pointCount: number;
    }
    let messageQueue: InFlightMessage[] = [];

    const onSuccess = (result: WriteResult & { points: InfluxPoint[] }) => {
      node.status({ fill: 'green', shape: 'dot', text: 'write success' });

      // Match pending messages up to the count of points written
      let pointsToMatch = result.written;
      const matchedMsgs: InFlightMessage[] = [];

      while (pointsToMatch > 0 && messageQueue.length > 0) {
        const nextMsg = messageQueue[0];
        if (nextMsg.pointCount <= pointsToMatch) {
          matchedMsgs.push(messageQueue.shift()!);
          pointsToMatch -= nextMsg.pointCount;
        } else {
          // Splitting a message points (rare, but handle safely)
          nextMsg.pointCount -= pointsToMatch;
          pointsToMatch = 0;
        }
      }

      for (const item of matchedMsgs) {
        item.msg.result = {
          success: true,
          written: item.pointCount,
          duration: result.duration,
          batched: result.batched,
        };
        item.send([item.msg, null]);
        item.done();
      }
    };

    const onError = (err: InfluxError) => {
      node.status({ fill: 'red', shape: 'dot', text: `write error: ${err.code}` });
      node.error(`InfluxDB Write Error [${err.code}]: ${err.message}`);

      // Fail all matching in-flight messages
      const failedMsgs = [...messageQueue];
      messageQueue = [];

      for (const item of failedMsgs) {
        item.msg.error = {
          code: err.code,
          message: err.message,
          retryable: err.retryable,
          retriesLeft: err.details?.retriesLeft ?? 0,
          details: {
            ...err.details,
            originalPayload: item.msg.payload,
          },
        };
        item.send([null, item.msg]);
        item.done();
      }
    };

    const writeService = new WriteService(
      node.id,
      configNode.connectionManager,
      {
        batchSize: n.batchSize,
        flushInterval: n.flushInterval,
        maxRetries: n.maxRetries,
        retryDelay: n.retryDelay,
        concurrency: n.concurrency,
        queueMaxSize: n.queueMaxSize,
        queueOverflowStrategy: n.queueOverflowStrategy,
      },
      onSuccess,
      onError
    );

    node.status({ fill: 'green', shape: 'dot', text: 'ready' });

    node.on('input', async (msg: any, send: any, done: any) => {
      try {
        const payload = msg.payload;

        // 1. Validation & Normalization
        let points = ValidationService.normalize(payload, n.validationMode, n.maxPayloadSize);

        // 2. Apply message-level overrides & merges
        points = points.map((p) => {
          const mergedTags = { ...p.tags, ...msg.tags };
          const mergedFields = { ...p.fields, ...msg.fields };
          const timestamp = msg.timestamp !== undefined ? msg.timestamp : p.timestamp;
          return {
            measurement: p.measurement,
            fields: mergedFields,
            tags: Object.keys(mergedTags).length > 0 ? mergedTags : undefined,
            timestamp,
          };
        });

        if (points.length === 0) {
          done();
          return;
        }

        // Keep message context for async callbacks
        messageQueue.push({
          msg,
          send,
          done,
          pointCount: points.length,
        });

        // 3. Queue points
        const bucketOverride = msg.options?.bucket || msg.options?.database;
        await writeService.write(points);
      } catch (err: any) {
        node.status({ fill: 'red', shape: 'dot', text: 'validation error' });
        node.error(`Payload Validation Failed: ${err.message}`);

        msg.error = {
          code: err.code || 'INF-VAL-002',
          message: err.message,
          retryable: false,
          details: {
            originalPayload: msg.payload,
          },
        };
        send([null, msg]);
        done();
      }
    });

    node.on('close', (done: () => void) => {
      writeService.shutdown();
      done();
    });
  }

  RED.nodes.registerType('influx-write', InfluxWriteNode);
}
