import { NodeAPI, Node, NodeDef } from 'node-red';
import { ConnectionConfig, InfluxDriver } from '../../types';
import { ConnectionManager } from '../../core/ConnectionManager';
import { createDriver } from '../../drivers';
import { MigrationService } from '../../migration/MigrationService';

interface ConfigNodeCredentials {
  token?: string;
  username?: string;
  password?: string;
}

export interface InfluxConfigNodeInstance extends Node {
  connectionManager: ConnectionManager;
  config: ConnectionConfig;
}

export default function (RED: NodeAPI) {
  function InfluxConfigNode(
    this: InfluxConfigNodeInstance,
    n: NodeDef & {
      version: string;
      url: string;
      authType: string;
      org?: string;
      bucket?: string;
      database?: string;
      tlsEnabled: boolean;
      rejectUnauthorized: boolean;
      ca?: string;
      cert?: string;
      key?: string;
      timeout?: string;
      keepAlive: boolean;
    }
  ) {
    RED.nodes.createNode(this, n);

    // Retrieve credentials
    const credentials = RED.nodes.getCredentials(this.id) as ConfigNodeCredentials || {};

    this.config = {
      version: parseInt(n.version, 10) as 1 | 2 | 3,
      url: n.url,
      auth: {
        type: n.authType as 'token' | 'basic' | 'none',
        token: credentials.token,
        username: credentials.username,
        password: credentials.password,
        org: n.org,
        bucket: n.bucket,
        database: n.database,
      },
      tls: {
        enabled: n.tlsEnabled,
        rejectUnauthorized: n.rejectUnauthorized,
        ca: n.ca,
        cert: n.cert,
        key: n.key,
      },
      timeout: parseInt(n.timeout || '5000', 10),
      keepAlive: n.keepAlive !== false,
    };

    this.connectionManager = new ConnectionManager(this.id, this.config);

    // Initial connection attempt
    this.connectionManager.connect().catch((err) => {
      this.error(`Initial connection failure: ${err.message}`);
    });

    this.on('close', async (done: () => void) => {
      try {
        await this.connectionManager.disconnect();
        done();
      } catch (err) {
        done();
      }
    });
  }

  RED.nodes.registerType('influx-config', InfluxConfigNode as any, {
    credentials: {
      token: { type: 'password' },
      username: { type: 'text' },
      password: { type: 'password' },
    },
  });

  // Admin route: Test Connection
  RED.httpAdmin.post('/node-red-contrib-influx-universal/test-connection', async (req, res) => {
    try {
      const body = req.body;
      const config: ConnectionConfig = {
        version: parseInt(body.version, 10) as 1 | 2 | 3,
        url: body.url,
        auth: {
          type: body.authType,
          token: body.token,
          username: body.username,
          password: body.password,
          org: body.org,
          bucket: body.bucket,
          database: body.database,
        },
        tls: {
          enabled: body.tlsEnabled === 'true' || body.tlsEnabled === true,
          rejectUnauthorized: body.rejectUnauthorized !== false && body.rejectUnauthorized !== 'false',
          ca: body.ca,
          cert: body.cert,
          key: body.key,
        },
        timeout: parseInt(body.timeout || '5000', 10),
        keepAlive: body.keepAlive !== false,
      };

      const tempDriver = createDriver(config);
      const start = Date.now();
      await tempDriver.connect(config);
      const latency = Date.now() - start;
      await tempDriver.close();

      res.json({ success: true, latency });
    } catch (err: any) {
      res.json({ success: false, message: err.message || 'Unknown connection error' });
    }
  });

  // Admin route: Discovery proxy (enables drop-down population in the editor UI)
  RED.httpAdmin.post('/node-red-contrib-influx-universal/discover-schema', async (req, res) => {
    try {
      const body = req.body;
      const configNodeId = body.configNodeId;
      const type = body.type as 'buckets' | 'measurements' | 'tagKeys' | 'fieldKeys';
      const bucket = body.bucket;
      const measurement = body.measurement;

      let config: ConnectionConfig;

      if (configNodeId) {
        const configNode = RED.nodes.getNode(configNodeId) as InfluxConfigNodeInstance;
        if (!configNode) {
          throw new Error('Config node not found');
        }
        config = configNode.config;
      } else {
        // Fallback to body config if config node is not yet deployed
        config = {
          version: parseInt(body.version, 10) as 1 | 2 | 3,
          url: body.url,
          auth: {
            type: body.authType,
            token: body.token,
            username: body.username,
            password: body.password,
            org: body.org,
            bucket: body.bucket,
            database: body.database,
          },
          tls: {
            enabled: body.tlsEnabled === 'true' || body.tlsEnabled === true,
            rejectUnauthorized: body.rejectUnauthorized !== false && body.rejectUnauthorized !== 'false',
          },
          timeout: 5000,
          keepAlive: true,
        };
      }

      const tempDriver = createDriver(config);
      await tempDriver.connect(config);
      const result = await tempDriver.discover({ type, bucket, measurement });
      await tempDriver.close();

      res.json({ success: true, result });
    } catch (err: any) {
      res.json({ success: false, message: err.message || 'Discovery failed' });
    }
  });

  // Admin route: Migrate Config
  RED.httpAdmin.post('/node-red-contrib-influx-universal/migrate', (req, res) => {
    try {
      const body = req.body;
      const config = MigrationService.importFromLegacy(body);
      res.json({ success: true, config });
    } catch (err: any) {
      res.json({ success: false, message: err.message || 'Migration failed' });
    }
  });
}
