const MemoryQueue = require('../queue/MemoryQueue');

class WriteService {
    /**
     * @param {import('./ConnectionManager')} connectionManager 
     * @param {Object} [queueConfig]
     */
    constructor(connectionManager, queueConfig = {}) {
        this.connectionManager = connectionManager;
        const maxSize = queueConfig.maxSize || 10000;
        const overflow = queueConfig.overflow || 'reject';
        this.queue = new MemoryQueue({ maxSize, strategy: 'FIFO', overflow });
    }

    /**
     * Menulis data points ke InfluxDB.
     * @param {Array<Object>|Object|string} points 
     * @param {Object} [options]
     */
    async write(points, options = {}) {
        // Jika input berupa string Line Protocol
        if (typeof points === 'string') {
            const start = Date.now();
            const result = await this._writeWithRetry([points], options);
            result.duration = Date.now() - start;
            result.batched = false;
            return result;
        }

        const pts = Array.isArray(points) ? points : [points];
        for (const pt of pts) {
            this.queue.push(pt);
        }

        const batchSize = options.batchSize || 1; // Default: flush langsung jika size=1
        if (this.queue.size() >= batchSize) {
            return await this.flush(options);
        }

        return { success: true, written: 0, duration: 0, batched: true, pending: true };
    }

    /**
     * Flush antrean secara manual
     * @param {Object} [options]
     */
    async flush(options = {}) {
        if (this.queue.isEmpty()) {
            return { success: true, written: 0, duration: 0, batched: false };
        }

        const batch = this.queue.popAll();
        const start = Date.now();

        try {
            const result = await this._writeWithRetry(batch, options);
            result.duration = Date.now() - start;
            result.batched = batch.length > 1;
            return result;
        } catch (error) {
            // Jika penulisan gagal setelah retry, kembalikan data ke antrean atau throw
            throw error;
        }
    }

    /**
     * Eksekusi penulisan dengan mekanisme retry backoff + jitter
     * @private
     */
    async _writeWithRetry(batch, options, attempt = 1) {
        const driver = this.connectionManager.getDriver();
        try {
            const result = await driver.write(batch, options);
            this.connectionManager.lastWriteTime = new Date().toISOString();
            return result;
        } catch (error) {
            const maxRetries = options.maxRetries !== undefined ? options.maxRetries : 5;
            const retryDelay = options.retryDelay !== undefined ? options.retryDelay : 1000;

            if (error.retryable && attempt <= maxRetries) {
                // Hitung exponential backoff dengan jitter ±20%
                const baseDelay = retryDelay * Math.pow(2, attempt - 1);
                const jitter = (Math.random() * 0.4 - 0.2) * baseDelay;
                const delay = Math.max(100, Math.min(30000, baseDelay + jitter));

                console.warn(`[Influx WriteService] Write gagal. Mencoba kembali (${attempt}/${maxRetries}) dalam ${Math.round(delay)}ms. Error: ${error.message}`);
                
                await new Promise(resolve => setTimeout(resolve, delay));
                return await this._writeWithRetry(batch, options, attempt + 1);
            } else {
                // Set sisa retry ke error object agar tertangkap di Node-RED port 2
                error.retriesLeft = Math.max(0, maxRetries - attempt + 1);
                throw error;
            }
        }
    }
}

module.exports = WriteService;
