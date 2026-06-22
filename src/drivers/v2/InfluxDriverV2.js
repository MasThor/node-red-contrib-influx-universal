const { InfluxDB, Point } = require('@influxdata/influxdb-client');

class InfluxDriverV2 {
    constructor() {
        this.url = null;
        this.org = null;
        this.bucket = null;
        this.token = '';
        this.client = null;
        this.agent = null; // Diset oleh ConnectionManager
    }

    async connect(config) {
        this.url    = config.url;
        this.org    = config.org;
        this.bucket = config.bucket || config.org;
        this.token  = config.auth ? config.auth.token : '';
        
        if (!this.url || !this.org || !this.token) {
            throw this._translateError(new Error("URL, Organization, dan Token wajib diisi untuk InfluxDB v2"));
        }

        const clientOptions = {
            url: this.url,
            token: this.token
        };

        if (this.agent) {
            clientOptions.transportOptions = {
                agent: this.agent
            };
        }

        this.client = new InfluxDB(clientOptions);

        // Tes ping koneksi pertama kali
        await this.health();
    }

    _toPoint(p) {
        const point = new Point(p.measurement);
        if (p.tags) {
            for (const [k, v] of Object.entries(p.tags)) {
                point.tag(k, String(v));
            }
        }
        if (p.fields) {
            for (const [k, v] of Object.entries(p.fields)) {
                if (typeof v === 'number') {
                    point.floatField(k, v);
                } else if (typeof v === 'boolean') {
                    point.booleanField(k, v);
                } else {
                    point.stringField(k, String(v));
                }
            }
        }
        if (p.timestamp) {
            point.timestamp(p.timestamp);
        }
        return point;
    }

    async write(points, overrideOptions = {}) {
        if (!Array.isArray(points)) points = [points];
        
        const targetBucket = overrideOptions.bucket || overrideOptions.database || this.bucket;
        if (!targetBucket) {
            throw this._translateError(new Error("Bucket is required for write operation"));
        }

        const precision = overrideOptions.precision || 'ns';
        const writeApi = this.client.getWriteApi(this.org, targetBucket, precision);
        
        const pointObjs = points.map(p => this._toPoint(p));
        writeApi.writePoints(pointObjs);
        
        try {
            await writeApi.close();
            return { success: true, written: points.length, duration: 0, batched: points.length > 1 };
        } catch (error) {
            throw this._translateError(error);
        }
    }

    async query(params) {
        const sql = params.sql || params.query;
        if (!sql) throw this._translateError(new Error("Query is missing"));

        const queryApi = this.client.getQueryApi(this.org);
        
        return new Promise((resolve, reject) => {
            const data = [];
            queryApi.queryRows(sql, {
                next(row, tableMeta) {
                    data.push(tableMeta.toObject(row));
                },
                error: (error) => {
                    reject(this._translateError(error));
                },
                complete() {
                    resolve({ data });
                }
            });
        });
    }

    async health() {
        try {
            const endpoint = new URL('/health', this.url);
            
            // fetch options with custom agent if configured
            const fetchOpts = { method: 'GET' };
            if (this.agent) {
                // native fetch doesn't support Agent directly in standard Node.js
                // We use standard http/https call to ping /health endpoint if TLS agent is set
                const res = await this._pingHealth();
                return res;
            }

            const response = await fetch(endpoint.toString(), fetchOpts);
            if (response.ok) {
                const json = await response.json();
                return { healthy: json.status === 'pass', status: json.status, version: json.version || '2.x', latency: 0 };
            }
            return { healthy: false, status: 'unhealthy', error: `HTTP Status: ${response.status}` };
        } catch (error) {
            return { healthy: false, status: 'error', error: error.message };
        }
    }

    async discover(params = {}) {
        const type = params.type || 'buckets';
        const bucket = params.bucket || this.bucket;
        const measurement = params.measurement;

        if (!bucket && type !== 'buckets') {
            return { buckets: [], items: [] };
        }

        let fluxQuery = '';
        if (type === 'buckets') {
            fluxQuery = `buckets() |> keep(columns: ["name"]) |> yield(name: "buckets")`;
        } else if (type === 'measurements') {
            fluxQuery = `import "influxdata/influxdb/schema"\nschema.measurements(bucket: "${bucket}")`;
        } else if (type === 'tagKeys') {
            if (!measurement) throw this._translateError(new Error("Measurement name required to discover tag keys"));
            fluxQuery = `import "influxdata/influxdb/schema"\nschema.measurementTagKeys(bucket: "${bucket}", measurement: "${measurement}")`;
        } else if (type === 'fieldKeys') {
            if (!measurement) throw this._translateError(new Error("Measurement name required to discover field keys"));
            fluxQuery = `import "influxdata/influxdb/schema"\nschema.measurementFieldKeys(bucket: "${bucket}", measurement: "${measurement}")`;
        }

        try {
            const queryApi = this.client.getQueryApi(this.org);
            
            return new Promise((resolve) => {
                const items = [];
                queryApi.queryRows(fluxQuery, {
                    next(row, tableMeta) {
                        const o = tableMeta.toObject(row);
                        const val = o._value || o.name || o.tagKey || o.fieldKey;
                        if (val) {
                            if (type === 'fieldKeys') {
                                items.push({ name: val, type: o.type || 'unknown' });
                            } else {
                                items.push(val);
                            }
                        }
                    },
                    error() {
                        resolve({ buckets: [], items: [] });
                    },
                    complete() {
                        if (type === 'buckets') {
                            resolve({ buckets: items, items });
                        }
                        resolve({ items });
                    }
                });
            });
        } catch (e) {
            return { buckets: [], items: [] };
        }
    }

    async close() {
        // InfluxDB client V2 manages HTTP connection pool automatically, no close state needed
    }

    /**
     * Ping health helper using node request to support custom TLS certificate agent
     * @private
     */
    _pingHealth() {
        return new Promise((resolve, reject) => {
            const http = require('http');
            const https = require('https');
            const endpoint = new URL('/health', this.url);
            const lib = endpoint.protocol === 'https:' ? https : http;

            const req = lib.request(endpoint.toString(), {
                method: 'GET',
                agent: this.agent,
                timeout: 3000
            }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    const body = Buffer.concat(chunks).toString();
                    if (res.statusCode < 400) {
                        try {
                            const json = JSON.parse(body);
                            resolve({ healthy: json.status === 'pass', status: json.status, version: json.version || '2.x', latency: 0 });
                        } catch (e) {
                            resolve({ healthy: true, status: 'pass', version: '2.x', latency: 0 });
                        }
                    } else {
                        resolve({ healthy: false, status: 'unhealthy', error: `HTTP Status: ${res.statusCode}` });
                    }
                });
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
     * Translate error ke standard InfluxDB V2 error format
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

module.exports = InfluxDriverV2;
