import { EventEmitter } from '../utils/EventEmitter';

export type Plugin = Record<string, (...args: any[]) => void> & {
  initialize?: (ctx: any) => void;
  destroy?: () => void;
};

export class PluginSystem extends EventEmitter {
  private context: any;
  private plugins: Map<string, Plugin> = new Map();

  constructor(context: any) {
    super();
    this.context = context;
  }

  registerPlugin(name: string, plugin: Plugin) {
    this.plugins.set(name, plugin);
    plugin.initialize?.(this.context);
    this.emit('pluginregistered', { name });
  }

  unregisterPlugin(name: string) {
    const p = this.plugins.get(name);
    if (!p) return false;
    p.destroy?.();
    this.plugins.delete(name);
    this.emit('pluginunregistered', { name });
    return true;
  }

  callPluginMethod(method: string, ...args: any[]) {
    this.plugins.forEach((plugin) => {
      const fn = (plugin as any)[method];
      if (typeof fn === 'function') {
        try { fn(...args); } catch (e) { console.error(e); }
      }
    });
  }

  destroy() {
    this.plugins.forEach((p) => p.destroy?.());
    this.plugins.clear();
  }
}