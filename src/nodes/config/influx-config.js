const ConnectionManager = require('../../core/ConnectionManager');
const CredentialManager = require('../../security/CredentialManager');

module.exports = function(RED) {
    function InfluxConfigNode(n) {
        RED.nodes.createNode(this, n);
        
        // Simpan semua config di node agar bisa diakses node lain
        this.version = parseInt(n.version, 10);
        this.url     = n.url;
        this.org     = n.org;
        this.bucket  = n.bucket;

        this.tlsEnabled            = n.tlsEnabled === true;
        this.tlsRejectUnauthorized = n.tlsRejectUnauthorized !== false;
        this.tlsCa                 = n.tlsCa   || '';
        this.tlsCert               = n.tlsCert || '';
        this.tlsKey                = n.tlsKey  || '';

        this.credentialManager = new CredentialManager(this);
        this.connectionManager = new ConnectionManager();

        const creds = this.credentials || {};

        // Objek config lengkap yang akan dikirim ke driver
        const driverConfig = {
            version:  this.version,
            url:      this.url,
            org:      this.org,
            bucket:   this.bucket,
            auth: {
                token:    creds.token    || '',
                username: creds.username || '',
                password: creds.password || '',
            },
            tls: {
                enabled:            this.tlsEnabled,
                rejectUnauthorized: this.tlsRejectUnauthorized,
                ca:                 this.tlsCa,
                cert:               this.tlsCert,
                key:                this.tlsKey
            }
        };

        this.connect = async () => {
            await this.connectionManager.connect(driverConfig);
        };

        // Auto-connect saat node deploy
        this.connect().catch(err => this.error("InfluxDB connection failed: " + err.message));

        this.on('close', async (done) => {
            await this.connectionManager.disconnect();
            done();
        });
    }

    RED.nodes.registerType("influx-config", InfluxConfigNode, {
        credentials: {
            token:    { type: "password" },
            username: { type: "text" },
            password: { type: "password" }
        }
    });
};
