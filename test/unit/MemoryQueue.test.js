const MemoryQueue = require('../../src/queue/MemoryQueue');

describe('MemoryQueue', () => {
    it('should push elements and return size', () => {
        const queue = new MemoryQueue({ maxSize: 3, overflow: 'reject' });
        expect(queue.isEmpty()).toBe(true);
        expect(queue.size()).toBe(0);

        queue.push({ id: 1 });
        expect(queue.isEmpty()).toBe(false);
        expect(queue.size()).toBe(1);

        queue.push({ id: 2 });
        expect(queue.size()).toBe(2);
    });

    it('should pop all elements and clear the queue', () => {
        const queue = new MemoryQueue({ maxSize: 3, overflow: 'reject' });
        queue.push({ id: 1 });
        queue.push({ id: 2 });

        const items = queue.popAll();
        expect(items).toHaveLength(2);
        expect(items[0].id).toBe(1);
        expect(queue.isEmpty()).toBe(true);
        expect(queue.size()).toBe(0);
    });

    it('should reject pushes on overflow if configured with reject', () => {
        const queue = new MemoryQueue({ maxSize: 2, overflow: 'reject' });
        queue.push(1);
        queue.push(2);

        expect(() => {
            queue.push(3);
        }).toThrow(/Queue overflow/);
        expect(queue.size()).toBe(2);
    });

    it('should drop oldest elements on overflow if configured with drop-oldest', () => {
        const queue = new MemoryQueue({ maxSize: 2, overflow: 'drop-oldest' });
        queue.push(1);
        queue.push(2);
        queue.push(3); // Should drop 1

        expect(queue.size()).toBe(2);
        const items = queue.popAll();
        expect(items[0]).toBe(2);
        expect(items[1]).toBe(3);
    });
});
