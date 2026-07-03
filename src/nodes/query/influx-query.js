const QueryService = require('../../core/QueryService');

module.exports = function(RED) {
    function InfluxQueryNode(config) {
        RED.nodes.createNode(this, config);
        this.server   = RED.nodes.getNode(config.server);
        this.query    = config.query;
        this.database = config.database;
        this.limit    = config.limit ? parseInt(config.limit, 10) : null;
        this.language = config.language || '';

        if (this.server) {
            this.queryService = new QueryService(this.server.connectionManager);

            this.on('input', async (msg, send, done) => {
                try {
                    let statement = '';
                    let language = this.language || '';
                    let database = this.database;
                    let timeout = 30000;
                    let queryParams = undefined;
                    let method = msg.method || (msg.options && msg.options.method) || 'GET';
                    let headers = msg.headers || (msg.options && msg.options.headers) || {};
                    let body = msg.body || (msg.options && msg.options.body) || undefined;

                    // Parse inputs dari msg.query
                    if (msg.query && typeof msg.query === 'object') {
                        statement = msg.query.statement || msg.query.endpoint || '';
                        language = msg.query.language || language;
                        database = msg.query.database || database;
                        queryParams = msg.query.params;
                        method = msg.query.method || method;
                        headers = msg.query.headers || headers;
                        body = msg.query.body || body;
                        if (msg.query.options) {
                            timeout = msg.query.options.timeout || timeout;
                        }
                    } else if (typeof msg.query === 'string') {
                        statement = msg.query;
                    } else if (msg.payload && typeof msg.payload === 'string') {
                        statement = msg.payload; // Fallback jika msg.query kosong
                    } else {
                        statement = this.query;
                    }

                    // Deteksi bahasa query dari tipe koneksi jika tidak diset
                    if (!language && this.server) {
                        language = this.server.version === 1 ? 'influxql' : (this.server.version === 3 ? 'sql' : 'flux');
                    }

                    if ((method === 'POST' || method === 'PUT') && body === undefined) {
                        if (msg.payload && typeof msg.payload === 'object') {
                            body = msg.payload;
                        }
                    }

                    if (!statement) {
                        throw new Error("Query statement or API endpoint is empty. Configure query field or pass msg.query.");
                    }

                    const params = {
                        sql:      statement,
                        query:    statement,
                        database: database,
                        bucket:   database, // Map database ke bucket untuk v2
                        language: language,
                        limit:    this.limit,
                        timeout:  timeout,
                        params:   queryParams,
                        method:   method,
                        headers:  headers,
                        body:     body
                    };

                    const result = await this.queryService.query(params);
                    
                    msg.payload = result.data;
                    msg.queryMeta = result.queryMeta;
                    if (result.headers) {
                        msg.headers = result.headers;
                    }
                    if (result.status) {
                        msg.statusCode = result.status;
                    }

                    send([msg, null]); // Port 1: Success
                    done();
                } catch (error) {
                    const influxError = {
                        code:      error.code || 'INF-SRV-002',
                        message:   error.message || 'Unknown query error',
                        retryable: error.retryable === true,
                        details:   error.details || { query: msg.query }
                    };

                    msg.error = influxError;
                    send([null, msg]); // Port 2: Error
                    done(error);
                }
            });
        } else {
            this.error("Server (Connection) belum dikonfigurasi. Buka properti node dan pilih Connection.");
        }
    }
    RED.nodes.registerType("influx-query", InfluxQueryNode);
};
