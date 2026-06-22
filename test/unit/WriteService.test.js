const WriteService = require('../../src/core/WriteService');

describe('WriteService', () => {
    let mockDriver;
    let mockConnectionManager;
    let service;

    beforeEach(() => {
        mockDriver = {
            write: jest.fn()
        };
        mockConnectionManager = {
            getDriver: () => mockDriver,
            lastWriteTime: null
        };
        service = new WriteService(mockConnectionManager);
    });

    describe('Batching and Queueing', () => {
        it('should flush immediately if batchSize is 1', async () => {
            mockDriver.write.mockResolvedValue({ success: true, written: 1 });

            const point = { measurement: 'temp', fields: { val: 25 } };
            const result = await service.write(point, { batchSize: 1 });

            expect(mockDriver.write).toHaveBeenCalledTimes(1);
            expect(result.success).toBe(true);
            expect(result.written).toBe(1);
            expect(result.pending).toBeUndefined();
        });

        it('should queue points and not flush if batchSize is not reached', async () => {
            const point = { measurement: 'temp', fields: { val: 25 } };
            const result = await service.write(point, { batchSize: 5 });

            expect(mockDriver.write).not.toHaveBeenCalled();
            expect(result.success).toBe(true);
            expect(result.written).toBe(0);
            expect(result.pending).toBe(true);
        });

        it('should flush manual queue execution', async () => {
            mockDriver.write.mockResolvedValue({ success: true, written: 2 });

            await service.write({ measurement: 't', fields: { v: 1 } }, { batchSize: 5 });
            await service.write({ measurement: 't', fields: { v: 2 } }, { batchSize: 5 });

            expect(mockDriver.write).not.toHaveBeenCalled();

            const result = await service.flush();
            expect(mockDriver.write).toHaveBeenCalledTimes(1);
            expect(result.success).toBe(true);
            expect(result.written).toBe(2);
        });
    });

    describe('Retry Logic', () => {
        it('should retry on retryable error and succeed eventually', async () => {
            // Mock driver to throw retryable error on first try, then succeed
            const retryableError = new Error('Connection refused');
            retryableError.retryable = true;

            mockDriver.write
                .mockRejectedValueOnce(retryableError)
                .mockResolvedValueOnce({ success: true, written: 1 });

            const point = { measurement: 'temp', fields: { val: 25 } };
            // Set delay very small for testing speed
            const result = await service.write(point, { batchSize: 1, maxRetries: 3, retryDelay: 1 });

            expect(mockDriver.write).toHaveBeenCalledTimes(2);
            expect(result.success).toBe(true);
            expect(mockConnectionManager.lastWriteTime).not.toBeNull();
        });

        it('should exhaust retry attempts and propagate the error', async () => {
            const retryableError = new Error('Timeout');
            retryableError.retryable = true;

            mockDriver.write.mockRejectedValue(retryableError);

            const point = { measurement: 'temp', fields: { val: 25 } };
            
            await expect(async () => {
                await service.write(point, { batchSize: 1, maxRetries: 2, retryDelay: 1 });
            }).rejects.toThrow('Timeout');

            expect(mockDriver.write).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
        });

        it('should fail fast and not retry on non-retryable errors', async () => {
            const authError = new Error('Unauthorized');
            authError.retryable = false;

            mockDriver.write.mockRejectedValue(authError);

            const point = { measurement: 'temp', fields: { val: 25 } };
            
            await expect(async () => {
                await service.write(point, { batchSize: 1, maxRetries: 3, retryDelay: 1 });
            }).rejects.toThrow('Unauthorized');

            expect(mockDriver.write).toHaveBeenCalledTimes(1);
        });
    });
});
