export type Listener<T = any> = (payload: T) => void;

export class EventEmitter {
  private listeners: Map<string, Set<Listener>> = new Map();

  on<T = any>(event: string, listener: Listener<T>): this {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener as Listener);
    return this;
  }

  once<T = any>(event: string, listener: Listener<T>): this {
    const wrapper: Listener<T> = (payload: T) => {
      this.off(event, wrapper);
      listener(payload);
    };
    return this.on(event, wrapper);
  }

  off<T = any>(event: string, listener: Listener<T>): this {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(listener as Listener);
      if (set.size === 0) this.listeners.delete(event);
    }
    return this;
  }

  emit<T = any>(event: string, payload?: T): this {
    const set = this.listeners.get(event);
    if (set) {
      set.forEach(fn => {
        try { (fn as Listener<T>)(payload as T); } catch (e) { console.error(e); }
      });
    }
    return this;
  }
}