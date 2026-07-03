const http = require('http');
const https = require('https');
const fs = require('fs');
const InfluxDriverV1 = require('../drivers/v1/InfluxDriverV1');
const InfluxDriverV2 = require('../drivers/v2/InfluxDriverV2');
const InfluxDriverV3 = require('../drivers/v3/InfluxDriverV3');

/**
 * @typedef {Object} ConnectionConfig
 * @property {1|2|3} version
 * @property {string} url
 * @property {Object} auth
 * @property {"token"|"basic"|"none"} auth.type
 * @property {string} [auth.token]
 * @property {string} [auth.username]
 * @property {string} [auth.password]
 * @property {string} [auth.org]
 * @property {Object} tls
 * @property {boolean} tls.enabled
 * @property {boolean} tls.rejectUnauthorized
 * @property {string} [tls.ca]
 * @property {string} [tls.cert]
 * @property {string} [tls.key]
 * @property {number} timeout
 */

class ConnectionManager {
    constructor() {
        this.driver = null;
        this.status = 'offline';
        this.config = null;
        this.agent = null;
        this.lastError = null;
        this.uptimeStart = null;
        this.lastWriteTime = null;
    }

    /**
     * @param {ConnectionConfig} config 
     */
    async connect(config) {
        this.config = config;
        this.lastError = null;
        this.uptimeStart = Date.now();
        this.lastWriteTime = null;
        
        // Buat HTTPS agent jika TLS diaktifkan
        this.agent = this._createHttpsAgent(config.tls);

        if (config.version === 1) {
            this.driver = new InfluxDriverV1();
        } else if (config.version === 2) {
            this.driver = new InfluxDriverV2();
        } else if (config.version === 3) {
            this.driver = new InfluxDriverV3();
        } else {
            this.status = 'critical';
            throw new Error(`Unsupported InfluxDB version: ${config.version}`);
        }

        // Simpan agent pada driver agar bisa digunakan untuk call
        this.driver.agent = this.agent;

        try {
            await this.driver.connect(config);
            this.status = 'healthy';
        } catch (err) {
            this.status = 'critical';
            this.lastError = err.message;
            throw err;
        }
    }

    async disconnect() {
        this.status = 'offline';
        if (this.driver) {
            try {
                await this.driver.close();
            } catch (err) {
                // Ignore close error
            }
            this.driver = null;
        }
        this.agent = null;
    }

    async health() {
        if (!this.driver) {
            return {
                healthy: false,
                status: 'offline',
                latency: 0,
                version: 'unknown',
                uptime: 0,
                lastWrite: null,
                lastError: this.lastError || 'Not connected',
                queue: { pending: 0, failed: 0 }
            };
        }
        try {
            const healthStatus = await this.driver.health();
            this.status = healthStatus.healthy ? 'healthy' : 'critical';
            if (!healthStatus.healthy) {
                this.lastError = healthStatus.error || 'Driver health check failed';
            }

            const uptimeSec = this.uptimeStart ? Math.round((Date.now() - this.uptimeStart) / 1000) : 0;
            
            return {
                healthy: healthStatus.healthy,
                status: this.status,
                latency: healthStatus.latency || 0,
                version: healthStatus.version || 'unknown',
                uptime: uptimeSec,
                lastWrite: this.lastWriteTime,
                lastError: this.lastError || null,
                queue: { pending: 0, failed: 0 }
            };
        } catch (error) {
            this.status = 'critical';
            this.lastError = error.message;
            return {
                healthy: false,
                status: 'critical',
                latency: 0,
                version: 'unknown',
                uptime: 0,
                lastWrite: this.lastWriteTime,
                lastError: error.message,
                queue: { pending: 0, failed: 0 }
            };
        }
    }

    getDriver() {
        if (!this.driver) {
            throw new Error("ConnectionManager not connected. Driver is null.");
        }
        return this.driver;
    }

    getStatus() {
        return this.status;
    }

    /**
     * Jalankan custom request ke endpoint API custom
     * @param {string} endpoint - Path/URL custom (misal: "/api/v3/query" atau "{configurl}/api/v3/...")
     * @param {Object} [options]
     * @param {string} [options.method] - GET, POST, PUT, DELETE, dll.
     * @param {Object} [options.headers] - Headers tambahan
     * @param {*} [options.body] - Body payload (string atau object)
     */
    async customRequest(endpoint, options = {}) {
        if (!this.config) {
            throw new Error("ConnectionManager not connected");
        }

        let urlStr = endpoint;
        const configUrl = this.config.url.endsWith('/') ? this.config.url.slice(0, -1) : this.config.url;
        
        if (urlStr.includes('{configurl}')) {
            urlStr = urlStr.replace(/{configurl}/g, configUrl);
        } else if (urlStr.startsWith('/')) {
            urlStr = configUrl + urlStr;
        }

        const parsedUrl = new URL(urlStr);
        const isHttps = parsedUrl.protocol === 'https:';
        const lib = isHttps ? https : http;

        const headers = Object.assign({}, options.headers || {});
        
        if (this.config.version === 1) {
            const creds = this.config.auth || {};
            if (creds.username && creds.password) {
                const auth = Buffer.from(creds.username + ':' + creds.password).toString('base64');
                headers['Authorization'] = 'Basic ' + auth;
            }
        } else {
            const token = this.config.auth ? this.config.auth.token : '';
            if (token) {
                headers['Authorization'] = 'Token ' + token;
            }
        }

        const method = options.method || 'GET';
        let bodyData = options.body;
        
        if (bodyData && typeof bodyData === 'object') {
            bodyData = JSON.stringify(bodyData);
            if (!headers['Content-Type']) {
                headers['Content-Type'] = 'application/json';
            }
        }

        const reqOpts = {
            method: method,
            headers: headers,
            timeout: options.timeout || 30000
        };

        if (this.agent) {
            reqOpts.agent = this.agent;
        }

        return new Promise((resolve, reject) => {
            const req = lib.request(urlStr, reqOpts, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const resBody = Buffer.concat(chunks).toString();
                    let data = resBody;
                    
                    const contentType = res.headers['content-type'] || '';
                    if (contentType.includes('application/json')) {
                        try {
                            data = JSON.parse(resBody);
                        } catch (e) {
                            // ignore
                        }
                    }

                    resolve({
                        status: res.statusCode,
                        statusText: res.statusMessage,
                        headers: res.headers,
                        data: data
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

            if (bodyData) {
                req.write(bodyData);
            }
            req.end();
        });
    }

    /**
     * Helper untuk membuat HTTPS agent dengan custom certificate
     * @private
     */
    _createHttpsAgent(tlsConfig) {
        if (!tlsConfig || !tlsConfig.enabled) {
            return null;
        }

        const agentOptions = {
            rejectUnauthorized: tlsConfig.rejectUnauthorized !== false
        };

        if (tlsConfig.ca) {
            try {
                agentOptions.ca = fs.readFileSync(tlsConfig.ca);
            } catch (e) {
                console.error(`[Influx Config] Gagal membaca CA certificate di ${tlsConfig.ca}:`, e.message);
            }
        }
        if (tlsConfig.cert) {
            try {
                agentOptions.cert = fs.readFileSync(tlsConfig.cert);
            } catch (e) {
                console.error(`[Influx Config] Gagal membaca client certificate di ${tlsConfig.cert}:`, e.message);
            }
        }
        if (tlsConfig.key) {
            try {
                agentOptions.key = fs.readFileSync(tlsConfig.key);
            } catch (e) {
                console.error(`[Influx Config] Gagal membaca client private key di ${tlsConfig.key}:`, e.message);
            }
        }

        return new https.Agent(agentOptions);
    }
}

module.exports = ConnectionManager;
