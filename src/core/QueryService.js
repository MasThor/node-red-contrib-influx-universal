class QueryService {
    /**
     * @param {import('./ConnectionManager')} connectionManager 
     */
    constructor(connectionManager) {
        this.connectionManager = connectionManager;
    }

    /**
     * Menjalankan query terhadap database
     * @param {Object} params
     * @param {string} params.sql
     * @param {string} [params.database]
     * @param {number} [params.timeout]
     */
    async query(params) {
        const driver = this.connectionManager.getDriver();
        const timeout = params.timeout || 30000;

        let timeoutId;
        const timeoutPromise = new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
                const err = new Error("Query execution timeout");
                err.code = 'INF-NET-002';
                err.retryable = true;
                reject(err);
            }, timeout);
        });

        const start = Date.now();
        try {
            let result;
            if (params.language === 'custom' || params.language === 'api') {
                const customRes = await Promise.race([
                    this.connectionManager.customRequest(params.query, params),
                    timeoutPromise
                ]);
                result = {
                    data: customRes.data,
                    status: customRes.status,
                    headers: customRes.headers
                };
            } else {
                const driver = this.connectionManager.getDriver();
                result = await Promise.race([
                    driver.query(params),
                    timeoutPromise
                ]);
            }
            
            // Tambahkan query metadata
            result.queryMeta = {
                rowCount: Array.isArray(result.data) ? result.data.length : 1,
                duration: Date.now() - start,
                fromCache: false
            };
            
            return result;
        } catch (error) {
            // Bungkus error jika belum berupa Error object standar driver
            if (!error.code) {
                error.code = 'INF-SRV-002'; // Client query error
            }
            throw error;
        } finally {
            clearTimeout(timeoutId);
        }
    }
}

module.exports = QueryService;
