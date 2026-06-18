import { NodeAPI, Node, NodeDef } from 'node-red';
import { InfluxConfigNodeInstance } from '../config/config';
import { HealthStatus } from '../../types';

interface HealthNodeDef extends NodeDef {
  connection: string;
  mode: 'polling' | 'input';
  interval: number; // seconds
}

export default function (RED: NodeAPI) {
  function InfluxHealthNode(this: Node, n: HealthNodeDef) {
    RED.nodes.createNode(this, n);

    const configNode = RED.nodes.getNode(n.connection) as InfluxConfigNodeInstance;
    if (!configNode) {
      this.status({ fill: 'red', shape: 'ring', text: 'no connection config' });
      this.error('Missing InfluxDB connection configuration');
      return;
    }

    const node = this;
    node.status({ fill: 'yellow', shape: 'dot', text: 'connecting' });

    let intervalTimer: NodeJS.Timeout | null = null;

    const sendHealthStatus = async (msg: any = {}) => {
      try {
        const healthStatus = await configNode.connectionManager.health();
        
        if (healthStatus.healthy) {
          node.status({ fill: 'green', shape: 'dot', text: 'healthy' });
        } else {
          node.status({ fill: 'red', shape: 'dot', text: `${healthStatus.status}` });
        }

        msg.payload = healthStatus;
        node.send(msg);
      } catch (err: any) {
        node.status({ fill: 'red', shape: 'dot', text: 'error' });
        node.error(`Health status lookup failed: ${err.message}`);
        
        msg.payload = {
          healthy: false,
          status: 'offline',
          latency: 0,
          version: 'unknown',
          uptime: 0,
          lastWrite: null,
          lastError: err.message,
          queue: { pending: 0, failed: 0 },
          connection: { pool: 0, maxPool: 1 },
        };
        node.send(msg);
      }
    };

    node.status({ fill: 'green', shape: 'dot', text: 'ready' });

    if (n.mode === 'polling') {
      const sec = n.interval || 30;
      intervalTimer = setInterval(() => {
        sendHealthStatus();
      }, sec * 1000);
      // Run immediately on deploy
      setTimeout(() => sendHealthStatus(), 1000);
    }

    node.on('input', (msg: any, send: any, done: any) => {
      if (n.mode === 'input') {
        sendHealthStatus(msg).then(() => done()).catch((err) => done(err));
      } else {
        // Output current cached/polled state
        done();
      }
    });

    node.on('close', (done: () => void) => {
      if (intervalTimer) {
        clearInterval(intervalTimer);
        intervalTimer = null;
      }
      done();
    });
  }

  RED.nodes.registerType('influx-health', InfluxHealthNode);
}
