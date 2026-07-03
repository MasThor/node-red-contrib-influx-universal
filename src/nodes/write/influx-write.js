const WriteService = require('../../core/WriteService');
const ValidationService = require('../../validator/ValidationService');

module.exports = function(RED) {
    function InfluxWriteNode(config) {
        RED.nodes.createNode(this, config);
        this.server          = RED.nodes.getNode(config.server);
        this.measurement     = config.measurement;
        this.database        = config.database;
        this.retentionPolicy = config.retentionPolicy;
        this.precision       = config.precision || 'ms';
        this.partialWrites   = config.partialWrites === true;
        this.noSync          = config.noSync === true;
        this.validationMode  = config.validationMode || 'strict';

        if (this.server) {
            this.writeService      = new WriteService(this.server.connectionManager);
            this.validationService = new ValidationService();

            this.on('input', async (msg, send, done) => {
                try {
                    const opts = msg.options || {};
                    
                    // Resolving overrides dari root msg atau msg.options
                    const targetMeasurement = opts.measurement || msg.measurement || this.measurement;
                    const targetDatabase    = opts.database || msg.database || opts.bucket || msg.bucket || this.database;
                    const targetRp          = opts.retentionPolicy || msg.retentionPolicy || this.retentionPolicy;
                    const targetPrecision   = opts.precision || msg.precision || this.precision;
                    const mode              = opts.validationMode || msg.validationMode || this.validationMode;

                    const writeOptions = {
                        measurement:     targetMeasurement,
                        database:        targetDatabase,
                        bucket:          targetDatabase, // Di v2 database maps to bucket
                        retentionPolicy: targetRp,
                        precision:       targetPrecision,
                        partialWrites:   this.partialWrites,
                        noSync:          this.noSync
                    };

                    let rawPayload = msg.payload;
                    if (typeof rawPayload === 'object' && rawPayload !== null && targetMeasurement) {
                        if (Array.isArray(rawPayload)) {
                            rawPayload = rawPayload.map(p => {
                                if (p && typeof p === 'object' && !p.measurement) {
                                    return Object.assign({}, p, { measurement: targetMeasurement });
                                }
                                return p;
                            });
                        } else {
                            if (!rawPayload.measurement) {
                                rawPayload = Object.assign({}, rawPayload, { measurement: targetMeasurement });
                            }
                        }
                    }

                    // Validasi dan normalisasi payload
                    let points = this.validationService.validateAndNormalize(rawPayload, mode);

                    const result = await this.writeService.write(points, writeOptions);
                    
                    msg.result = result;
                    send([msg, null]); // Port 1: Success
                    done();
                } catch (error) {
                    // Bungkus error ke format InfluxError terstruktur
                    const influxError = {
                        code:        error.code || 'INF-UNK-001',
                        message:     error.message || 'Unknown write error',
                        retryable:   error.retryable === true,
                        retriesLeft: error.retriesLeft !== undefined ? error.retriesLeft : 0,
                        details:     error.details || {}
                    };

                    // Masukkan original payload ke detail jika belum ada
                    if (!influxError.details.originalPayload) {
                        influxError.details.originalPayload = msg.payload;
                    }

                    msg.error = influxError;
                    send([null, msg]); // Port 2: Error
                    done(error);
                }
            });
        } else {
            this.error("Server (Connection) belum dikonfigurasi. Buka properti node dan pilih Connection.");
        }
    }
    RED.nodes.registerType("influx-write", InfluxWriteNode);
};
