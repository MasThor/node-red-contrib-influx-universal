import { MemoryQueue } from '../../src/queue/MemoryQueue';

describe('MemoryQueue', () => {
  it('should enqueue and dequeue points in FIFO order', () => {
    const queue = new MemoryQueue({ maxSize: 10 });
    const p1 = { measurement: 'cpu', fields: { value: 1 } };
    const p2 = { measurement: 'cpu', fields: { value: 2 } };

    queue.enqueue([p1]);
    queue.enqueue([p2]);

    expect(queue.size()).toBe(2);
    
    const batch = queue.dequeue(2);
    expect(batch).toHaveLength(2);
    expect(batch[0]).toEqual(p1);
    expect(batch[1]).toEqual(p2);
    expect(queue.size()).toBe(0);
  });

  it('should reject points when queue is full and strategy is reject', () => {
    const queue = new MemoryQueue({ maxSize: 2, overflowStrategy: 'reject' });
    const p1 = { measurement: 'cpu', fields: { value: 1 } };

    queue.enqueue([p1]);
    queue.enqueue([p1]);

    expect(() => {
      queue.enqueue([p1]);
    }).toThrow('Queue limit exceeded');
  });

  it('should drop oldest points when queue is full and strategy is drop-oldest', () => {
    const queue = new MemoryQueue({ maxSize: 2, overflowStrategy: 'drop-oldest' });
    const p1 = { measurement: 'cpu', fields: { value: 1 } };
    const p2 = { measurement: 'cpu', fields: { value: 2 } };
    const p3 = { measurement: 'cpu', fields: { value: 3 } };

    queue.enqueue([p1]);
    queue.enqueue([p2]);
    queue.enqueue([p3]); // overflows by 1, should drop p1

    expect(queue.size()).toBe(2);
    const batch = queue.dequeue(2);
    expect(batch[0]).toEqual(p2);
    expect(batch[1]).toEqual(p3);
    expect(queue.getDroppedCount()).toBe(1);
  });

  it('should clean expired points based on TTL', async () => {
    const queue = new MemoryQueue({ maxSize: 10, entryTtl: 100 }); // 100ms TTL
    const p1 = { measurement: 'cpu', fields: { value: 1 } };

    queue.enqueue([p1]);
    expect(queue.size()).toBe(1);

    // Wait for TTL expiration
    await new Promise((resolve) => setTimeout(resolve, 150));
    
    expect(queue.size()).toBe(0);
    expect(queue.getDroppedCount()).toBe(1);
  });
});
