class DiscoveryService {
    /**
     * @param {import('./ConnectionManager')} connectionManager 
     */
    constructor(connectionManager) {
        this.connectionManager = connectionManager;
    }

    /**
     * Discover buckets / databases
     */
    async discoverBuckets() {
        const driver = this.connectionManager.getDriver();
        const res = await driver.discover({ type: 'buckets' });
        return res.buckets || [];
    }

    /**
     * Discover measurements
     * @param {string} [bucket]
     */
    async discoverMeasurements(bucket) {
        const driver = this.connectionManager.getDriver();
        const res = await driver.discover({ type: 'measurements', bucket });
        return res.items || [];
    }

    /**
     * Discover tag keys
     * @param {string} [bucket]
     * @param {string} measurement
     */
    async discoverTagKeys(bucket, measurement) {
        const driver = this.connectionManager.getDriver();
        const res = await driver.discover({ type: 'tagKeys', bucket, measurement });
        return res.items || [];
    }

    /**
     * Discover field keys
     * @param {string} [bucket]
     * @param {string} measurement
     */
    async discoverFieldKeys(bucket, measurement) {
        const driver = this.connectionManager.getDriver();
        const res = await driver.discover({ type: 'fieldKeys', bucket, measurement });
        return res.items || [];
    }
}

module.exports = DiscoveryService;
