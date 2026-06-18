import { ValidationService } from '../../src/validator/ValidationService';

describe('ValidationService', () => {
  it('should validate and normalize a single valid object', () => {
    const payload = {
      measurement: 'cpu',
      fields: { value: 45.2, status: 'ok' },
      tags: { host: 'server-01' },
      timestamp: 1623945600000000000n.toString(),
    };

    const points = ValidationService.normalize(payload, 'strict');
    expect(points).toHaveLength(1);
    expect(points[0].measurement).toBe('cpu');
    expect(points[0].fields.value).toBe(45.2);
    expect(points[0].fields.status).toBe('ok');
    expect(points[0].tags?.host).toBe('server-01');
    expect(points[0].timestamp).toBe('1623945600000000000');
  });

  it('should throw an error in strict mode if measurement is missing', () => {
    const payload = {
      fields: { value: 45.2 },
    };

    expect(() => {
      ValidationService.normalize(payload, 'strict');
    }).toThrow('Invalid or missing measurement name');
  });

  it('should fallback to default measurement in normalize mode', () => {
    const payload = {
      fields: { value: 45.2 },
    };

    const points = ValidationService.normalize(payload, 'normalize');
    expect(points).toHaveLength(1);
    expect(points[0].measurement).toBe('normalized_measurement');
  });

  it('should parse line protocol correctly', () => {
    const payload = 'cpu,host=server-01 value=45.2,status="ok" 1623945600000000000';
    const points = ValidationService.normalize(payload, 'strict');

    expect(points).toHaveLength(1);
    expect(points[0].measurement).toBe('cpu');
    expect(points[0].fields.value).toBe(45.2);
    expect(points[0].fields.status).toBe('ok');
    expect(points[0].tags?.host).toBe('server-01');
    expect(points[0].timestamp).toBe(1623945600000000000);
  });

  it('should pivot Flux table rows correctly', () => {
    const payload = [
      { _measurement: 'cpu', _time: '2026-06-18T00:00:00Z', _field: 'value', _value: 45.2, host: 'server-01' },
      { _measurement: 'cpu', _time: '2026-06-18T00:00:00Z', _field: 'status', _value: 'ok', host: 'server-01' },
    ];

    const points = ValidationService.normalize(payload, 'strict');
    expect(points).toHaveLength(1);
    expect(points[0].measurement).toBe('cpu');
    expect(points[0].fields.value).toBe(45.2);
    expect(points[0].fields.status).toBe('ok');
    expect(points[0].tags?.host).toBe('server-01');
    expect(points[0].timestamp).toBe('2026-06-18T00:00:00Z');
  });

  it('should throw error when payload size exceeds limit', () => {
    const payload = {
      measurement: 'cpu',
      fields: { value: 45.2 },
    };

    expect(() => {
      ValidationService.normalize(payload, 'strict', 10); // max size 10 bytes
    }).toThrow('exceeds limit');
  });
});
