/**
 * @typedef {"strict"|"normalize"|"permissive"} ValidationMode
 * 
 * interface InfluxPoint {
 *   measurement: string;
 *   fields: Record<string, number|string|boolean>;
 *   tags?: Record<string, string>;
 *   timestamp?: number|string;
 * }
 */

class ValidationService {
    /**
     * Memvalidasi dan menormalkan payload sesuai dengan mode yang dipilih.
     * @param {unknown} payload 
     * @param {ValidationMode} mode 
     * @returns {InfluxPoint[]} Array of validated/normalized points
     */
    validateAndNormalize(payload, mode = 'strict') {
        // Jika payload adalah string line protocol, tidak divalidasi skema objeknya
        if (typeof payload === 'string') {
            if (!payload.trim()) {
                throw this._createValidationError("Line Protocol payload cannot be empty", mode);
            }
            return payload; // Mengembalikan string langsung
        }

        if (!payload) {
            throw this._createValidationError("Payload cannot be empty", mode);
        }

        const rawPoints = Array.isArray(payload) ? payload : [payload];
        const validPoints = [];

        for (let idx = 0; idx < rawPoints.length; idx++) {
            const p = rawPoints[idx];
            if (typeof p !== 'object' || p === null) {
                if (mode === 'strict') {
                    throw this._createValidationError(`Point at index ${idx} must be an object`, mode);
                }
                continue;
            }

            // 1. Validasi Measurement
            let measurement = p.measurement;
            if (!measurement || typeof measurement !== 'string') {
                if (mode === 'strict') {
                    throw this._createValidationError(`Point at index ${idx} is missing a valid 'measurement' name`, mode);
                }
                continue; // Permissive/Normalize skip point ini jika tidak ada measurement
            }

            // 2. Validasi Fields
            if (!p.fields || typeof p.fields !== 'object' || Array.isArray(p.fields)) {
                if (mode === 'strict') {
                    throw this._createValidationError(`Point '${measurement}' is missing 'fields' object`, mode);
                }
                continue;
            }

            const cleanFields = {};
            const fieldEntries = Object.entries(p.fields);
            
            if (fieldEntries.length === 0) {
                if (mode === 'strict') {
                    throw this._createValidationError(`Point '${measurement}' must contain at least 1 field`, mode);
                }
                continue;
            }

            for (const [fKey, fVal] of fieldEntries) {
                const type = typeof fVal;
                if (mode === 'normalize') {
                    if (fVal === null || fVal === undefined) {
                        continue;
                    }
                    const strVal = String(fVal);
                    if (strVal === 'true') cleanFields[fKey] = true;
                    else if (strVal === 'false') cleanFields[fKey] = false;
                    else {
                        const num = Number(strVal);
                        cleanFields[fKey] = isNaN(num) ? strVal : num;
                    }
                } else if (type === 'number' || type === 'boolean' || type === 'string') {
                    cleanFields[fKey] = fVal;
                } else if (mode === 'strict') {
                    throw this._createValidationError(`Point '${measurement}' field '${fKey}' has unsupported type: ${type}`, mode);
                }
                // Permissive: abaikan field yang typenya invalid
            }

            if (Object.keys(cleanFields).length === 0) {
                if (mode === 'strict') {
                    throw this._createValidationError(`Point '${measurement}' has no valid fields`, mode);
                }
                continue;
            }

            // 3. Validasi Tags (jika ada)
            const cleanTags = {};
            if (p.tags && typeof p.tags === 'object' && !Array.isArray(p.tags)) {
                for (const [tKey, tVal] of Object.entries(p.tags)) {
                    if (typeof tVal === 'string') {
                        cleanTags[tKey] = tVal;
                    } else if (mode === 'normalize') {
                        if (tVal !== null && tVal !== undefined) {
                            cleanTags[tKey] = String(tVal); // Ubah number/boolean jadi string
                        }
                    } else if (mode === 'strict') {
                        throw this._createValidationError(`Point '${measurement}' tag '${tKey}' must be a string`, mode);
                    }
                    // Permissive: abaikan tag yang typenya invalid (drop)
                }
            }

            // 4. Validasi Timestamp (jika ada)
            let timestamp = p.timestamp;
            if (timestamp !== undefined && timestamp !== null) {
                const tsType = typeof timestamp;
                if (tsType !== 'number' && tsType !== 'string') {
                    if (mode === 'normalize') {
                        const parsed = Number(timestamp);
                        timestamp = isNaN(parsed) ? String(timestamp) : parsed;
                    } else if (mode === 'strict') {
                        throw this._createValidationError(`Point '${measurement}' timestamp must be a number or ISO string`, mode);
                    } else {
                        timestamp = undefined; // Permissive drop invalid timestamp
                    }
                }
            }

            const cleanPoint = {
                measurement,
                fields: cleanFields
            };

            if (Object.keys(cleanTags).length > 0) {
                cleanPoint.tags = cleanTags;
            }
            if (timestamp !== undefined && timestamp !== null) {
                cleanPoint.timestamp = timestamp;
            }

            validPoints.push(cleanPoint);
        }

        if (validPoints.length === 0) {
            throw this._createValidationError("No valid points found in payload", mode);
        }

        return validPoints;
    }

    /**
     * Memformat error validasi yang terstruktur
     * @private
     */
    _createValidationError(msg, mode) {
        const err = new Error(msg);
        err.code = 'INF-VAL-002'; // Field type/format tidak valid
        err.retryable = false;
        err.severity = 'WARN';
        err.details = { mode };
        return err;
    }
}

module.exports = ValidationService;
