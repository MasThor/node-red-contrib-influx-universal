const DiscoveryService = require('../../core/DiscoveryService');

module.exports = function(RED) {
    function InfluxDiscoveryNode(config) {
        RED.nodes.createNode(this, config);
        this.server = RED.nodes.getNode(config.server);
        this.discoverType = config.discoverType || 'buckets';
        this.measurement  = config.measurement || '';
        
        if (this.server) {
            this.discoveryService = new DiscoveryService(this.server.connectionManager);
            
            this.on('input', async (msg, send, done) => {
                const start = Date.now();
                try {
                    const dscOpts = msg.discover || {};
                    const type = dscOpts.type || msg.discoverType || this.discoverType;
                    // Di v1/v3 database diset sebagai bucket, di v2 bucket diset sebagai bucket
                    const bucket = dscOpts.bucket || msg.bucket || this.server.bucket || this.server.org;
                    const measurement = dscOpts.measurement || msg.measurement || this.measurement;

                    let items = [];

                    if (type === 'buckets' || type === 'databases') {
                        items = await this.discoveryService.discoverBuckets();
                    } else if (type === 'measurements' || type === 'tables') {
                        items = await this.discoveryService.discoverMeasurements(bucket);
                    } else if (type === 'tagKeys') {
                        items = await this.discoveryService.discoverTagKeys(bucket, measurement);
                    } else if (type === 'fieldKeys') {
                        items = await this.discoveryService.discoverFieldKeys(bucket, measurement);
                    } else {
                        throw new Error(`Unsupported discovery type: ${type}`);
                    }

                    msg.payload = {
                        type: type,
                        items: items,
                        fromCache: false,
                        duration: Date.now() - start
                    };

                    send(msg);
                    done();
                } catch (error) {
                    msg.error = {
                        code: 'INF-SRV-002',
                        message: error.message || 'Discovery operation failed',
                        details: { discoverType: this.discoverType }
                    };
                    send(msg);
                    done(error);
                }
            });
        } else {
            this.error("Server (Connection) belum dikonfigurasi. Buka properti node dan pilih Connection.");
        }
    }
    RED.nodes.registerType("influx-discovery", InfluxDiscoveryNode);
};
