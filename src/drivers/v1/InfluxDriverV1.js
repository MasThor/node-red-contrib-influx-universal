const http = require('http');
const https = require('https');

/**
 * Driver untuk InfluxDB v1 menggunakan native HTTP/HTTPS modules.
 * Mendukung custom TLS agent dan structured error translation.
 */
class InfluxDriverV1 {
    constructor() {
        this.url = null;
        this.database = null;
        this.username = '';
        this.password = '';
        this.headers = {};
        this.agent = null; // Diset oleh ConnectionManager
    }

    async connect(config) {
        this.url      = config.url;
        this.database = config.org; // Di v1, 'org' diset sebagai nama database default
        this.username = config.auth ? config.auth.username : '';
        this.password = config.auth ? config.auth.password : '';
        
        if (!this.url || !this.database) {
            throw this._translateError(new Error("URL dan Database (Organization) wajib diisi untuk InfluxDB v1"));
        }

        this.headers = {
            'Content-Type': 'text/plain'
        };
        
        if (this.username && this.password) {
            const auth = Buffer.from(this.username + ':' + this.password).toString('base64');
            this.headers['Authorization'] = 'Basic ' + auth;
        }

        // Tes ping koneksi pertama kali
        await this.health();
    }

    /**
     * Konversi object payload ke Line Protocol
     * Format: measurement,tag=value field=value timestamp
     */
    _toLineProtocol(points) {
        return points.map(p => {
            let line = p.measurement;
            if (p.tags && Object.keys(p.tags).length > 0) {
                const tags = Object.entries(p.tags)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(',');
                line += `,${tags}`;
            }
            if (p.fields && Object.keys(p.fields).length > 0) {
                const fields = Object.entries(p.fields)
                    .map(([k, v]) => {
                        if (typeof v === 'string') return `${k}="${v}"`;
                        return `${k}=${v}`;
                    })
                    .join(',');
                line += ` ${fields}`;
            }
            if (p.timestamp) {
                line += ` ${p.timestamp}`;
            }
            return line;
        }).join('\n');
    }

    async write(points, overrideOptions = {}) {
        if (!Array.isArray(points)) points = [points];
        
        const targetDatabase = overrideOptions.database || this.database;
        const rp = overrideOptions.retentionPolicy;
        const precision = overrideOptions.precision || 'ms';

        let path = `/write?db=${encodeURIComponent(targetDatabase)}&precision=${precision}`;
        if (rp) {
            path += `&rp=${encodeURIComponent(rp)}`;
        }

        const endpoint = new URL(path, this.url);
        const payload = this._toLineProtocol(points);

        try {
            const res = await this._request(endpoint.toString(), {
                method: 'POST',
                headers: this.headers
            }, payload);

            if (res.status >= 400) {
                throw this._translateError(new Error(res.body || 'Write error'), {
                    httpStatus: res.status,
                    body: res.body
                });
            }

            return { success: true, written: points.length, duration: 0, batched: points.length > 1 };
        } catch (error) {
            throw this._translateError(error);
        }
    }

    async query(params) {
        const sql = params.sql || params.query;
        if (!sql) throw this._translateError(new Error("Query sql/query is missing"));

        const targetDatabase = params.database || this.database;
        const endpoint = new URL(`/query?db=${encodeURIComponent(targetDatabase)}&q=${encodeURIComponent(sql)}`, this.url);
        
        try {
            const res = await this._request(endpoint.toString(), {
                method: 'GET',
                headers: this.headers
            });

            if (res.status >= 400) {
                throw this._translateError(new Error(res.body || 'Query error'), {
                    httpStatus: res.status,
                    body: res.body
                });
            }

            const json = JSON.parse(res.body);
            let data = [];
            if (json.results && json.results.length > 0) {
                json.results.forEach(resObj => {
                    if (resObj.series) {
                        resObj.series.forEach(series => {
                            const columns = series.columns;
                            series.values.forEach(row => {
                                let obj = { measurement: series.name };
                                if (series.tags) {
                                    Object.assign(obj, series.tags);
                                }
                                columns.forEach((col, idx) => {
                                    obj[col] = row[idx];
                                });
                                data.push(obj);
                            });
                        });
                    }
                });
            }
            
            return { data: data };
        } catch (error) {
            throw this._translateError(error);
        }
    }

    async health() {
        const endpoint = new URL('/ping', this.url);
        try {
            const res = await this._request(endpoint.toString(), {
                method: 'GET',
                headers: this.headers,
                timeout: 3000
            });
            const version = res.headers['x-influxdb-version'] || '1.x';
            if (res.status < 400) {
                return { healthy: true, status: 'healthy', version: version, latency: 0 };
            }
            return { healthy: false, status: 'unhealthy', error: `HTTP Status ${res.status}` };
        } catch (error) {
            return { healthy: false, status: 'error', error: error.message };
        }
    }

    async discover(params = {}) {
        const type = params.type || 'buckets'; // 'buckets' maps to databases list
        const targetDatabase = params.bucket || params.database || this.database;
        const measurement = params.measurement;

        let sql = 'SHOW DATABASES';
        if (type === 'measurements') {
            sql = 'SHOW MEASUREMENTS';
        } else if (type === 'tagKeys') {
            if (!measurement) throw this._translateError(new Error("Measurement name required to discover tag keys"));
            sql = `SHOW TAG KEYS FROM "${measurement}"`;
        } else if (type === 'fieldKeys') {
            if (!measurement) throw this._translateError(new Error("Measurement name required to discover field keys"));
            sql = `SHOW FIELD KEYS FROM "${measurement}"`;
        }

        try {
            const endpoint = new URL(`/query?db=${encodeURIComponent(targetDatabase)}&q=${encodeURIComponent(sql)}`, this.url);
            const res = await this._request(endpoint.toString(), {
                method: 'GET',
                headers: this.headers
            });

            if (res.status >= 400) {
                return { buckets: [], items: [] };
            }

            const json = JSON.parse(res.body);
            let items = [];

            if (json.results && json.results[0] && json.results[0].series && json.results[0].series[0]) {
                const series = json.results[0].series[0];
                if (type === 'buckets' || type === 'databases') {
                    items = series.values.map(val => val[0]);
                } else if (type === 'measurements') {
                    items = series.values.map(val => val[0]);
                } else if (type === 'tagKeys') {
                    items = series.values.map(val => val[0]);
                } else if (type === 'fieldKeys') {
                    // fieldKeys returns: [[fieldName, fieldType]]
                    items = series.values.map(val => ({
                        name: val[0],
                        type: val[1]
                    }));
                }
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
        // HTTP client helper uses transient connections, no open socket pool to close manually.
    }

    /**
     * HTTP Request helper menggunakan modul https/http native
     * @private
     */
    _request(urlStr, options, body) {
        return new Promise((resolve, reject) => {
            const parsedUrl = new URL(urlStr);
            const isHttps = parsedUrl.protocol === 'https:';
            const lib = isHttps ? https : http;

            const reqOpts = {
                method: options.method || 'GET',
                headers: options.headers || {},
                timeout: options.timeout || 5000
            };

            if (this.agent) {
                reqOpts.agent = this.agent;
            }

            const req = lib.request(urlStr, reqOpts, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const resBody = Buffer.concat(chunks).toString();
                    resolve({
                        status: res.statusCode,
                        statusText: res.statusMessage,
                        headers: res.headers,
                        body: resBody
                    });
                });
            });

            req.on('error', (err) => {
                reject(err);
            });

            req.on('timeout', () => {
                req.destroy();
                const err = new Error("Connection timeout");
                err.code = 'ETIMEDOUT';
                reject(err);
            });

            if (body) {
                req.write(body);
            }
            req.end();
        });
    }

    /**
     * Translate error ke standard InfluxQL error format
     * @private
     */
    _translateError(error, context = {}) {
        const isNetworkError = error.code && ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', 'ECONNRESET'].includes(error.code);
        const isTimeout = error.code === 'ETIMEDOUT';

        let code = 'INF-UNK-001';
        let message = error.message || 'Unknown error';
        let retryable = false;
        let severity = 'ERROR';
        let httpStatus = context.httpStatus || undefined;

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
        }

        const influxErr = new Error(message);
        influxErr.code = code;
        influxErr.retryable = retryable;
        influxErr.severity = severity;
        influxErr.details = {
            originalError: error.message,
            httpStatus,
            influxResponse: context.body
        };
        return influxErr;
    }
}

module.exports = InfluxDriverV1;
