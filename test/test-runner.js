const fs = require('fs');
const path = require('path');

// Global test variables
const beforeEachCallbacks = [];
const testsQueue = [];
let passed = 0;
let failed = 0;

global.describe = (name, fn) => {
    const originalLength = beforeEachCallbacks.length;
    fn();
    // Hapus beforeEach yang ditambahkan di dalam block describe ini saja saat keluar
    beforeEachCallbacks.length = originalLength;
};

global.beforeEach = (fn) => {
    beforeEachCallbacks.push(fn);
};

global.it = (name, fn) => {
    // Tangkap status beforeEach saat test dideklarasikan
    const cbs = [...beforeEachCallbacks];
    testsQueue.push({ name, fn, beforeEach: cbs });
};

global.expect = (actual) => {
    return {
        toBe(expected) {
            if (actual !== expected) {
                throw new Error(`Expected: ${expected} (${typeof expected})\nReceived: ${actual} (${typeof actual})`);
            }
        },
        toEqual(expected) {
            const actStr = JSON.stringify(actual);
            const expStr = JSON.stringify(expected);
            if (actStr !== expStr) {
                throw new Error(`Expected: ${expStr}\nReceived: ${actStr}`);
            }
        },
        toThrow(pattern) {
            let threw = false;
            try {
                actual();
            } catch (e) {
                threw = true;
                if (pattern && !e.message.match(pattern)) {
                    throw new Error(`Expected error matching ${pattern}, but got: ${e.message}`);
                }
            }
            if (!threw) {
                throw new Error("Expected function to throw error, but it did not");
            }
        },
        toThrowError(pattern) {
            this.toThrow(pattern);
        },
        toHaveLength(len) {
            if (!actual || actual.length !== len) {
                throw new Error(`Expected length ${len}, but got ${actual ? actual.length : 'null'}`);
            }
        },
        toBeUndefined() {
            if (actual !== undefined) {
                throw new Error(`Expected undefined, but got: ${actual}`);
            }
        },
        not: {
            toBeNull() {
                if (actual === null) {
                    throw new Error(`Expected not null, but got null`);
                }
            },
            toHaveBeenCalled() {
                if (actual.mock.calls.length > 0) {
                    throw new Error(`Expected not to have been called`);
                }
            }
        },
        toHaveBeenCalled() {
            if (actual.mock.calls.length === 0) {
                throw new Error(`Expected to have been called`);
            }
        },
        toHaveBeenCalledTimes(count) {
            if (actual.mock.calls.length !== count) {
                throw new Error(`Expected to have been called ${count} times, but was called ${actual.mock.calls.length} times`);
            }
        },
        rejects: {
            async toThrow(pattern) {
                let threw = false;
                try {
                    await actual();
                } catch (e) {
                    threw = true;
                    if (pattern && !e.message.match(pattern)) {
                        throw new Error(`Expected rejected error matching ${pattern}, but got: ${e.message}`);
                    }
                }
                if (!threw) {
                    throw new Error("Expected function to reject with error, but it did not");
                }
            }
        }
    };
};

// Mock Jest fn helper
global.jest = {
    fn: (implementation) => {
        const mockFn = (...args) => {
            mockFn.mock.calls.push(args);
            if (mockFn.mock.onceQueue.length > 0) {
                const next = mockFn.mock.onceQueue.shift();
                return next();
            }
            if (mockFn.mock.defaultReturnValue !== undefined) {
                return mockFn.mock.defaultReturnValue();
            }
            if (implementation) {
                return implementation(...args);
            }
            return undefined;
        };
        mockFn.mock = { 
            calls: [], 
            onceQueue: [], 
            defaultReturnValue: undefined 
        };
        mockFn.mockResolvedValue = (val) => {
            mockFn.mock.defaultReturnValue = () => Promise.resolve(val);
            return mockFn;
        };
        mockFn.mockResolvedValueOnce = (val) => {
            mockFn.mock.onceQueue.push(() => Promise.resolve(val));
            return mockFn;
        };
        mockFn.mockRejectedValue = (err) => {
            mockFn.mock.defaultReturnValue = () => Promise.reject(err);
            return mockFn;
        };
        mockFn.mockRejectedValueOnce = (err) => {
            mockFn.mock.onceQueue.push(() => Promise.reject(err));
            return mockFn;
        };
        return mockFn;
    }
};

// Run all test files
const testFiles = [
    './test/unit/ValidationService.test.js',
    './test/unit/MemoryQueue.test.js',
    './test/unit/WriteService.test.js',
    './test/unit/QueryService.test.js'
];

(async () => {
    for (const file of testFiles) {
        require(path.resolve(file));
    }

    // Jalankan semua test secara sekuensial
    for (const t of testsQueue) {
        // Jalankan beforeEach pendukung
        for (const cb of t.beforeEach) {
            await cb();
        }

        try {
            await t.fn();
            console.log(`  ✓ ${t.name}`);
            passed++;
        } catch (err) {
            console.error(`  ✗ ${t.name}`);
            console.error(err.stack || err);
            failed++;
        }
    }

    console.log(`\nTests finished. Passed: ${passed}, Failed: ${failed}`);
    if (failed > 0) {
        process.exit(1);
    }
})();
