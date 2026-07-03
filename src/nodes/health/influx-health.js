module.exports = function(RED) {
    function InfluxHealthNode(config) {
        RED.nodes.createNode(this, config);
        this.server = RED.nodes.getNode(config.server);
        
        if (this.server) {
            this.on('input', async (msg, send, done) => {
                try {
                    const status = await this.server.connectionManager.health();
                    msg.payload = status;
                    send(msg);
                    done();
                } catch (error) {
                    msg.payload = {
                        healthy: false,
                        status: 'critical',
                        latency: 0,
                        version: 'unknown',
                        uptime: 0,
                        lastWrite: null,
                        lastError: error.message,
                        queue: { pending: 0, failed: 0 }
                    };
                    msg.error = {
                        code: 'INF-NET-001',
                        message: error.message || 'Health check operation failed'
                    };
                    send(msg);
                    done(error);
                }
            });
        } else {
            this.error("Server (Connection) belum dikonfigurasi. Buka properti node dan pilih Connection.");
        }
    }
    RED.nodes.registerType("influx-health", InfluxHealthNode);
};
