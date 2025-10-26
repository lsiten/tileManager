import { EventEmitter } from '../utils/EventEmitter';

export class PerformanceMonitor extends EventEmitter {
  private host: any;
  private lastSecond = 0;
  private frames = 0;
  private fps = 0;
  private dom?: HTMLElement;

  constructor(host: any) {
    super();
    this.host = host;
    this.dom = document.getElementById('stats') || undefined;
  }

  beginFrame() {
    // placeholder for ms measurement
  }

  endFrame(timestamp: number) {
    this.frames += 1;
    if (this.lastSecond === 0) this.lastSecond = timestamp;
    const dt = timestamp - this.lastSecond;
    if (dt >= 1000) {
      this.fps = Math.round((this.frames * 1000) / dt);
      this.frames = 0;
      this.lastSecond = timestamp;
      this.dom && (this.dom.textContent = `FPS: ${this.fps}`);
      this.emit('fps', this.fps);
    }
  }

  getFPS() { return this.fps; }

  setInfo(text: string) {
    if (this.dom) this.dom.textContent = text;
  }
}