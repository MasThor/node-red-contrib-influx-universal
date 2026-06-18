import { InfluxPoint, InfluxError } from '../types';

export class ValidationService {
  /**
   * Validates and normalizes payload into an array of InfluxPoint.
   */
  public static normalize(
    payload: unknown,
    mode: 'strict' | 'normalize' | 'permissive' = 'strict',
    maxPayloadSizeBytes: number = 1048576 // 1MB default
  ): InfluxPoint[] {
    // 1. Check size limit
    const size = Buffer.byteLength(typeof payload === 'string' ? payload : JSON.stringify(payload));
    if (size > maxPayloadSizeBytes) {
      throw this.createError(
        'INF-VAL-001',
        `Payload size of ${size} bytes exceeds limit of ${maxPayloadSizeBytes} bytes`,
        mode === 'strict' ? 'ERROR' : 'WARN'
      );
    }

    if (!payload) {
      throw this.createError('INF-VAL-002', 'Payload is empty or null', 'ERROR');
    }

    let points: InfluxPoint[] = [];

    try {
      if (Array.isArray(payload)) {
        // Could be Table format or Array of InfluxPoints
        if (payload.length > 0 && '_measurement' in payload[0] && '_field' in payload[0]) {
          points = this.parseTableFormat(payload);
        } else {
          points = payload.map((item) => this.normalizeSingle(item, mode));
        }
      } else if (typeof payload === 'string') {
        const trimmed = payload.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          // JSON or NDJSON stream?
          try {
            const parsed = JSON.parse(trimmed);
            return this.normalize(parsed, mode, maxPayloadSizeBytes);
          } catch {
            // Might be NDJSON
            points = trimmed
              .split('\n')
              .filter((line) => line.trim().length > 0)
              .map((line) => this.normalizeSingle(JSON.parse(line), mode));
          }
        } else {
          // Line Protocol
          points = this.parseLineProtocol(trimmed, mode);
        }
      } else if (typeof payload === 'object') {
        points = [this.normalizeSingle(payload as Record<string, unknown>, mode)];
      } else {
        throw this.createError('INF-VAL-002', `Unsupported payload type: ${typeof payload}`, 'ERROR');
      }
    } catch (err: any) {
      if (err.code && err.code.startsWith('INF-VAL')) {
        throw err;
      }
      throw this.createError('INF-VAL-002', `Failed to parse payload: ${err.message}`, 'ERROR');
    }

    // Filter out empty/invalid points if permissive
    if (mode === 'permissive') {
      points = points.filter((p) => p && p.measurement && Object.keys(p.fields || {}).length > 0);
    }

    return points;
  }

  private static normalizeSingle(
    item: any,
    mode: 'strict' | 'normalize' | 'permissive'
  ): InfluxPoint {
    if (typeof item !== 'object' || item === null) {
      throw this.createError('INF-VAL-002', 'Input item is not an object', 'ERROR');
    }

    let measurement = item.measurement || item.Measurement || item.meas;
    let fields = item.fields || item.Fields || item.values;
    let tags = item.tags || item.Tags;
    let timestamp = item.timestamp || item.Timestamp || item.time || item.Time;

    // If fields are not explicitly set but it's a flat object, we can extract them
    if (!fields && typeof item === 'object') {
      fields = {};
      tags = tags || {};
      for (const [key, val] of Object.entries(item)) {
        if (key === 'measurement' || key === 'timestamp' || key === 'tags') {
          continue;
        }
        if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') {
          fields[key] = val;
        }
      }
    }

    // Validation rules
    if (!measurement || typeof measurement !== 'string') {
      if (mode === 'strict') {
        throw this.createError('INF-VAL-003', 'Invalid or missing measurement name', 'ERROR');
      } else if (mode === 'normalize') {
        measurement = String(measurement || 'normalized_measurement');
      }
    }

    if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) {
      if (mode === 'strict') {
        throw this.createError('INF-VAL-002', 'Fields must contain at least 1 field-value pair', 'ERROR');
      }
    }

    const validatedFields: Record<string, number | string | boolean> = {};
    for (const [k, v] of Object.entries(fields || {})) {
      if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') {
        validatedFields[k] = v;
      } else {
        if (mode === 'strict') {
          throw this.createError('INF-VAL-002', `Invalid field value type for field "${k}": ${typeof v}`, 'ERROR');
        } else if (mode === 'normalize') {
          validatedFields[k] = String(v);
        }
      }
    }

    const validatedTags: Record<string, string> = {};
    if (tags && typeof tags === 'object') {
      for (const [k, v] of Object.entries(tags)) {
        validatedTags[k] = String(v);
      }
    }

    let validatedTimestamp: number | string | undefined = undefined;
    if (timestamp !== undefined) {
      if (typeof timestamp === 'number' || typeof timestamp === 'string') {
        validatedTimestamp = timestamp;
      } else if (timestamp instanceof Date) {
        validatedTimestamp = timestamp.getTime() * 1e6; // Convert to ns epoch
      } else {
        if (mode === 'strict') {
          throw this.createError('INF-VAL-002', `Invalid timestamp format: ${typeof timestamp}`, 'ERROR');
        }
      }
    }

    return {
      measurement,
      fields: validatedFields,
      tags: Object.keys(validatedTags).length > 0 ? validatedTags : undefined,
      timestamp: validatedTimestamp,
    };
  }

  private static parseTableFormat(rows: any[]): InfluxPoint[] {
    // Pivot Flux-style table rows grouped by (measurement, time, tags)
    const groups = new Map<string, InfluxPoint>();

    for (const row of rows) {
      const measurement = row._measurement;
      const time = row._time;
      const field = row._field;
      const value = row._value;

      if (!measurement || !time || !field) {
        continue;
      }

      // Extract tags (keys not starting with '_' or other internal columns)
      const tags: Record<string, string> = {};
      for (const [k, v] of Object.entries(row)) {
        if (!k.startsWith('_') && k !== 'table' && k !== 'result') {
          tags[k] = String(v);
        }
      }

      const key = `${measurement}|${time}|${JSON.stringify(tags)}`;
      let point = groups.get(key);
      if (!point) {
        point = {
          measurement,
          fields: {},
          tags: Object.keys(tags).length > 0 ? tags : undefined,
          timestamp: time,
        };
        groups.set(key, point);
      }

      if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
        point.fields[field] = value;
      }
    }

    return Array.from(groups.values());
  }

  private static parseLineProtocol(lineProtocol: string, mode: 'strict' | 'normalize' | 'permissive'): InfluxPoint[] {
    const lines = lineProtocol.split('\n').map((l) => l.trim()).filter((l) => l.length > 0 && !l.startsWith('#'));
    const points: InfluxPoint[] = [];

    for (const line of lines) {
      // Basic regex parsing for Line Protocol (note: escapes are simplified for simplicity)
      // Format: measurement[,tag_key=tag_value] field_key=field_value[,field_key2=field_value2] [timestamp]
      // Split on spaces that are not escaped
      const parts = line.match(/(?:[^\s\\]|\\.)+/g);
      if (!parts || parts.length < 2) {
        if (mode === 'strict') {
          throw this.createError('INF-VAL-002', `Invalid Line Protocol line: ${line}`, 'ERROR');
        }
        continue;
      }

      const measAndTags = parts[0];
      const fieldPart = parts[1];
      const timestampPart = parts[2];

      const measAndTagsParts = measAndTags.split(',');
      const measurement = measAndTagsParts[0].replace(/\\/g, '');

      const tags: Record<string, string> = {};
      for (let i = 1; i < measAndTagsParts.length; i++) {
        const pair = measAndTagsParts[i].split('=');
        if (pair.length === 2) {
          tags[pair[0].replace(/\\/g, '')] = pair[1].replace(/\\/g, '');
        }
      }

      const fields: Record<string, number | string | boolean> = {};
      const fieldPairs = fieldPart.split(',');
      for (const fieldPair of fieldPairs) {
        const pair = fieldPair.split('=');
        if (pair.length === 2) {
          const key = pair[0].replace(/\\/g, '');
          let valStr = pair[1];
          let val: number | string | boolean = valStr;

          // Parse data types
          if (valStr.startsWith('"') && valStr.endsWith('"')) {
            val = valStr.substring(1, valStr.length - 1).replace(/\\/g, '');
          } else if (valStr === 't' || valStr === 'T' || valStr === 'true' || valStr === 'True' || valStr === 'TRUE') {
            val = true;
          } else if (valStr === 'f' || valStr === 'F' || valStr === 'false' || valStr === 'False' || valStr === 'FALSE') {
            val = false;
          } else if (valStr.endsWith('i')) {
            val = parseInt(valStr.slice(0, -1), 10);
          } else {
            const parsedNum = parseFloat(valStr);
            if (!isNaN(parsedNum)) {
              val = parsedNum;
            }
          }
          fields[key] = val;
        }
      }

      let timestamp: number | undefined = undefined;
      if (timestampPart) {
        const ts = parseInt(timestampPart, 10);
        if (!isNaN(ts)) {
          timestamp = ts;
        }
      }

      points.push({
        measurement,
        fields,
        tags: Object.keys(tags).length > 0 ? tags : undefined,
        timestamp,
      });
    }

    return points;
  }

  private static createError(code: string, message: string, severity: 'INFO' | 'WARN' | 'ERROR' | 'FATAL'): InfluxError {
    return {
      code,
      message,
      retryable: false,
      severity,
      details: {},
    };
  }
}
