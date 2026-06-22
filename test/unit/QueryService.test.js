const QueryService = require('../../src/core/QueryService');

describe('QueryService', () => {
    let mockConnectionManager;
    let service;

    beforeEach(() => {
        mockConnectionManager = {
            getDriver: () => ({
                query: jest.fn().mockResolvedValue({ data: [{ val: 1 }] })
            }),
            customRequest: jest.fn().mockResolvedValue({
                status: 200,
                headers: { 'content-type': 'application/json' },
                data: [{ val: 42 }]
            })
        };
        service = new QueryService(mockConnectionManager);
    });

    it('should route standard queries to driver', async () => {
        const params = { query: 'SELECT * FROM temp', language: 'sql' };
        const result = await service.query(params);
        expect(result.data[0].val).toBe(1);
        expect(result.queryMeta.rowCount).toBe(1);
    });

    it('should route custom api queries to customRequest', async () => {
        const params = { query: '{configurl}/api/v3/query', language: 'custom', method: 'POST', body: { x: 1 } };
        const result = await service.query(params);
        expect(mockConnectionManager.customRequest).toHaveBeenCalledTimes(1);
        expect(mockConnectionManager.customRequest.mock.calls[0][0]).toBe('{configurl}/api/v3/query');
        expect(result.data[0].val).toBe(42);
        expect(result.status).toBe(200);
    });
});
