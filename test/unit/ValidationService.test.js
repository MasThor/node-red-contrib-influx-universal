const ValidationService = require('../../src/validator/ValidationService');

describe('ValidationService', () => {
    let service;

    beforeEach(() => {
        service = new ValidationService();
    });

    describe('Strict Mode', () => {
        it('should validate a valid point object', () => {
            const point = {
                measurement: 'temp',
                fields: { value: 24.5 },
                tags: { sensor: 'A' },
                timestamp: 1623849100000
            };
            const res = service.validateAndNormalize(point, 'strict');
            expect(res).toHaveLength(1);
            expect(res[0].measurement).toBe('temp');
            expect(res[0].fields.value).toBe(24.5);
            expect(res[0].tags.sensor).toBe('A');
            expect(res[0].timestamp).toBe(1623849100000);
        });

        it('should throw error for missing measurement', () => {
            const point = {
                fields: { value: 24.5 }
            };
            expect(() => {
                service.validateAndNormalize(point, 'strict');
            }).toThrow(/missing a valid 'measurement'/);
        });

        it('should throw error for missing fields', () => {
            const point = {
                measurement: 'temp'
            };
            expect(() => {
                service.validateAndNormalize(point, 'strict');
            }).toThrow(/missing 'fields' object/);
        });

        it('should throw error for invalid field value type', () => {
            const point = {
                measurement: 'temp',
                fields: { nested: { val: 2 } }
            };
            expect(() => {
                service.validateAndNormalize(point, 'strict');
            }).toThrow(/has unsupported type/);
        });

        it('should throw error for invalid tag value type', () => {
            const point = {
                measurement: 'temp',
                fields: { value: 10 },
                tags: { sensor: 123 }
            };
            expect(() => {
                service.validateAndNormalize(point, 'strict');
            }).toThrow(/must be a string/);
        });
    });

    describe('Normalize Mode', () => {
        it('should convert tag values to strings', () => {
            const point = {
                measurement: 'temp',
                fields: { value: 10 },
                tags: { sensor: 123, active: true }
            };
            const res = service.validateAndNormalize(point, 'normalize');
            expect(res[0].tags.sensor).toBe('123');
            expect(res[0].tags.active).toBe('true');
        });

        it('should convert numeric and boolean strings in fields', () => {
            const point = {
                measurement: 'temp',
                fields: { value: '25.6', status: 'true', text: 'hello' }
            };
            const res = service.validateAndNormalize(point, 'normalize');
            expect(res[0].fields.value).toBe(25.6);
            expect(res[0].fields.status).toBe(true);
            expect(res[0].fields.text).toBe('hello');
        });
    });

    describe('Permissive Mode', () => {
        it('should filter out invalid fields and keep valid ones', () => {
            const point = {
                measurement: 'temp',
                fields: { valid: 10, invalid: { x: 1 } },
                tags: { sensor: 'A', invalidTag: 123 }
            };
            const res = service.validateAndNormalize(point, 'permissive');
            expect(res[0].fields.valid).toBe(10);
            expect(res[0].fields.invalid).toBeUndefined();
            expect(res[0].tags.sensor).toBe('A');
            expect(res[0].tags.invalidTag).toBeUndefined();
        });

        it('should skip entirely invalid points from array', () => {
            const points = [
                { measurement: 'temp', fields: { value: 10 } },
                { fields: { value: 20 } }, // invalid: no measurement
                { measurement: 'temp2', fields: { invalidField: { x: 2 } } } // invalid: no valid fields
            ];
            const res = service.validateAndNormalize(points, 'permissive');
            expect(res).toHaveLength(1);
            expect(res[0].measurement).toBe('temp');
        });
    });
});
