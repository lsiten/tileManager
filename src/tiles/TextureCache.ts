export class TextureCache<T = WebGLTexture> {
  private maxSize: number;
  private map: Map<string, T> = new Map();
  private order: string[] = [];
  private onEvict?: (value: T, key: string) => void;

  constructor(maxSize: number = 256, onEvict?: (value: T, key: string) => void) {
    this.maxSize = Math.max(1, maxSize);
    this.onEvict = onEvict;
  }

  setEvictDisposer(fn: (value: T, key: string) => void) {
    this.onEvict = fn;
  }

  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value) {
      // Move to recent
      const idx = this.order.indexOf(key);
      if (idx >= 0) this.order.splice(idx, 1);
      this.order.push(key);
    }
    return value;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  set(key: string, value: T): void {
    if (this.map.has(key)) {
      this.map.set(key, value);
      const idx = this.order.indexOf(key);
      if (idx >= 0) this.order.splice(idx, 1);
      this.order.push(key);
      return;
    }
    this.map.set(key, value);
    this.order.push(key);
    this.evictIfNeeded();
  }

  delete(key: string, disposer?: (value: T) => void): void {
    const v = this.map.get(key);
    if (v) {
      if (disposer) disposer(v);
      else if (this.onEvict) this.onEvict(v, key);
    }
    this.map.delete(key);
    const idx = this.order.indexOf(key);
    if (idx >= 0) this.order.splice(idx, 1);
  }

  clear(disposer?: (value: T) => void): void {
    if (disposer) {
      for (const [k, v] of this.map) disposer(v);
    } else if (this.onEvict) {
      for (const [k, v] of this.map) this.onEvict(v, k);
    }
    this.map.clear();
    this.order = [];
  }

  private evictIfNeeded(): void {
    while (this.order.length > this.maxSize) {
      const oldestKey = this.order.shift();
      if (!oldestKey) break;
      const v = this.map.get(oldestKey);
      if (v && this.onEvict) this.onEvict(v, oldestKey);
      this.map.delete(oldestKey);
    }
  }
}