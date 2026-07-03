const { InfluxDBClient, Point } = require('@influxdata/influxdb3-client');

class InfluxDriverV3 {
    constructor() {
        this.url = null;
        this.database = null;
        this.token = '';
        this.client = null;
        this.agent = null; // Diset oleh ConnectionManager
    }

    async connect(config) {
        this.url      = config.url;
        this.database = config.bucket || config.org;
        this.token    = config.auth ? config.auth.token : '';
        
        if (!this.url || !this.token) {
            throw this._translateError(new Error("URL dan Token wajib diisi untuk InfluxDB v3"));
        }

        const clientOpts = {
            host: this.url,
            token: this.token
        };

        // Pass agent option if supported or configure on connection options
        if (this.agent) {
            clientOpts.transportOptions = {
                agent: this.agent
            };
        }

        this.client = new InfluxDBClient(clientOpts);

        // Tes ping koneksi pertama kali
        await this.health();
    }

    _toPoint(p) {
        const point = new Point(p.measurement);
        if (p.tags) {
            for (const [k, v] of Object.entries(p.tags)) {
                point.setTag(k, String(v));
            }
        }
        if (p.fields) {
            for (const [k, v] of Object.entries(p.fields)) {
                if (typeof v === 'number') {
                    point.setFloatField(k, v);
                } else if (typeof v === 'boolean') {
                    point.setBooleanField(k, v);
                } else {
                    point.setStringField(k, String(v));
                }
            }
        }
        if (p.timestamp) {
            point.setTimestamp(p.timestamp);
        }
        return point;
    }

    async write(points, overrideOptions = {}) {
        if (!Array.isArray(points)) points = [points];
        
        const targetDatabase = overrideOptions.bucket || overrideOptions.database || this.database;
        if (!targetDatabase) {
            throw this._translateError(new Error("Database (bucket) is required for write operation"));
        }

        const pointObjs = points.map(p => this._toPoint(p));
        
        try {
            await this.client.write(pointObjs, targetDatabase);
            return { success: true, written: points.length, duration: 0, batched: points.length > 1 };
        } catch (error) {
            throw this._translateError(error);
        }
    }

    async query(params) {
        const sql = params.sql || params.query;
        if (!sql) throw this._translateError(new Error("Query is missing"));

        const targetDatabase = params.bucket || params.database || this.database;

        try {
            const queryOptions = {};
            if (params.language === 'influxql') {
                queryOptions.type = 'influxql';
            }
            const reader = await this.client.query(sql, targetDatabase, queryOptions);
            const data = [];
            for await (const chunk of reader) {
                if (Array.isArray(chunk)) {
                    data.push(...chunk);
                } else {
                    data.push(chunk);
                }
            }
            return { data };
        } catch (error) {
            throw this._translateError(error);
        }
    }

    async health() {
        try {
            const endpoint = new URL('/ping', this.url);
            if (this.agent) {
                const res = await this._pingHealth();
                return res;
            }
            const response = await fetch(endpoint.toString(), { method: 'GET' });
            if (response.ok) {
                return { healthy: true, status: 'healthy', version: '3.x', latency: 0 };
            }
            return { healthy: false, status: 'unhealthy', error: `HTTP Status: ${response.status}` };
        } catch (error) {
            return { healthy: false, status: 'error', error: error.message };
        }
    }

    async discover(params = {}) {
        const type = params.type || 'buckets';
        const targetDatabase = params.bucket || params.database || this.database;

        let sql = 'SHOW DATABASES';
        if (type === 'measurements' || type === 'tables') {
            sql = 'SHOW TABLES';
        }

        try {
            const reader = await this.client.query(sql, { database: targetDatabase });
            const items = [];
            for await (const chunk of reader) {
                const rows = Array.isArray(chunk) ? chunk : [chunk];
                rows.forEach(row => {
                    const val = row.name || row.database_name || row.table_name || row.TableName;
                    if (val) items.push(val);
                });
            }
            if (type === 'buckets') {
                return { buckets: items, items };
            }
            return { items };
        } catch (e) {
            return { buckets: [], items: [] };
        }
    }

    async close() {
        // InfluxDB client V3 manages internal HTTP transport, no manual close state required
    }

    /**
     * Ping health helper using node request to support custom TLS certificate agent
     * @private
     */
    _pingHealth() {
        return new Promise((resolve) => {
            const http = require('http');
            const https = require('https');
            const endpoint = new URL('/ping', this.url);
            const lib = endpoint.protocol === 'https:' ? https : http;

            const req = lib.request(endpoint.toString(), {
                method: 'GET',
                agent: this.agent,
                timeout: 3000
            }, (res) => {
                if (res.statusCode < 400) {
                    resolve({ healthy: true, status: 'healthy', version: '3.x', latency: 0 });
                } else {
                    resolve({ healthy: false, status: 'unhealthy', error: `HTTP Status: ${res.statusCode}` });
                }
            });

            req.on('error', (err) => {
                resolve({ healthy: false, status: 'error', error: err.message });
            });

            req.on('timeout', () => {
                req.destroy();
                resolve({ healthy: false, status: 'timeout', error: 'Connection timeout' });
            });

            req.end();
        });
    }

    /**
     * Translate error ke standard InfluxDB V3 error format
     * @private
     */
    _translateError(error) {
        const isNetworkError = error.code && ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'ECONNRESET'].includes(error.code);
        const isTimeout = error.code === 'ETIMEDOUT';

        let code = 'INF-UNK-001';
        let message = error.message || 'Unknown error';
        let retryable = false;
        let severity = 'ERROR';
        let httpStatus = error.statusCode || undefined;

        if (isTimeout) {
            code = 'INF-NET-002';
            message = 'Connection timeout';
            retryable = true;
        } else if (isNetworkError) {
            code = 'INF-NET-001';
            message = `Network error: ${error.code} (${message})`;
            retryable = true;
        } else if (httpStatus) {
            if (httpStatus === 401 || httpStatus === 403) {
                code = 'INF-AUTH-001';
                message = `Authentication failed: ${message}`;
                retryable = false;
            } else if (httpStatus >= 500) {
                code = 'INF-SRV-001';
                message = `InfluxDB server error [${httpStatus}]: ${message}`;
                retryable = true;
            } else if (httpStatus >= 400) {
                code = 'INF-SRV-002';
                message = `InfluxDB client error [${httpStatus}]: ${message}`;
                retryable = false;
            }
        } else if (message.includes('ECONNREFUSED')) {
            code = 'INF-NET-001';
            retryable = true;
        }

        const influxErr = new Error(message);
        influxErr.code = code;
        influxErr.retryable = retryable;
        influxErr.severity = severity;
        influxErr.details = {
            originalError: error.message,
            httpStatus,
            influxResponse: error.body || undefined
        };
        return influxErr;
    }
}

module.exports = InfluxDriverV3;
