import { LRUCache } from '../../src/cache/LRUCache';

describe('LRUCache', () => {
  it('should store and retrieve values', () => {
    const cache = new LRUCache<string, number>(10, 60);
    cache.set('a', 1);
    cache.set('b', 2);

    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBe(2);
  });

  it('should expire values based on TTL', async () => {
    const cache = new LRUCache<string, number>(10, 0.1); // 100ms TTL
    cache.set('a', 1);

    expect(cache.get('a')).toBe(1);
    
    // Wait for expiration
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(cache.get('a')).toBeUndefined();
  });

  it('should evict least recently used items', () => {
    const cache = new LRUCache<string, number>(2, 60); // Max size 2
    cache.set('a', 1);
    cache.set('b', 2);
    
    // Access 'a' to make it most recently used
    cache.get('a');
    
    cache.set('c', 3); // should evict 'b'

    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe(3);
  });
});
