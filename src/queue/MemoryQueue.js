class MemoryQueue {
    constructor(config) {
        this.config = config || { maxSize: 10000, strategy: 'FIFO', overflow: 'reject' };
        this.items = [];
    }

    push(item) {
        if (this.items.length >= this.config.maxSize) {
            if (this.config.overflow === 'drop-oldest') {
                this.items.shift();
            } else {
                const err = new Error("Queue overflow");
                err.code = 'INF-VAL-001'; // Payload / queue overflow
                err.retryable = true; // Bisa dicoba lagi setelah queue berkurang
                throw err;
            }
        }
        this.items.push(item);
    }

    popAll() {
        const result = this.items;
        this.items = [];
        return result;
    }

    size() {
        return this.items.length;
    }

    isEmpty() {
        return this.items.length === 0;
    }
}

module.exports = MemoryQueue;
