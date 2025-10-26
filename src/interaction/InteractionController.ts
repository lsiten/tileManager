import { EventEmitter } from '../utils/EventEmitter';
import { ViewStateManager, Vec2, Bounds } from '../view/ViewStateManager';

export type InteractionConfig = {
  zoomSpeed?: number;
  enableInertia?: boolean;
};

export class InteractionController extends EventEmitter {
  private canvas: HTMLCanvasElement;
  private config: Required<InteractionConfig>;
  private vsm: ViewStateManager;

  private dragging = false;
  private lastMouse?: Vec2;
  private velocity: Vec2 = { x: 0, y: 0 };
  private animating = false;
  private contentBounds: Bounds | null = null;

  constructor(canvas: HTMLCanvasElement, config: InteractionConfig, vsm: ViewStateManager) {
    super();
    this.canvas = canvas;
    this.vsm = vsm;
    this.config = {
      zoomSpeed: config.zoomSpeed ?? 0.1,
      enableInertia: config.enableInertia !== false,
    };
    this.attachEvents();
  }

  private attachEvents() {
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const vs = this.vsm.getViewState();
      // Hold Ctrl/Meta/Shift to zoom with wheel; otherwise pan
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        const factor = Math.exp(-(e.deltaY / 240) * this.config.zoomSpeed);
        const newZoom = Math.max(0.05, vs.zoom * factor);
        this.vsm.setZoom(newZoom);
        // clamp center after zoom adjustments
        this.vsm.setCenter(this.clampCenter(this.vsm.getViewState().center));
        this.emit('viewchange', this.vsm.getViewState());
      } else {
        // Wheel scroll pans the view. macOS trackpad: down => view moves up
        const dxWorld = (e.deltaX || 0) / vs.zoom;
        const dyWorld = (e.deltaY || 0) / vs.zoom;
        // Horizontal: natural feel (scroll right moves view left)
        // Vertical: invert to satisfy "down => view up" (center.y increases)
        this.vsm.setCenter(this.clampCenter({ x: vs.center.x - dxWorld, y: vs.center.y + dyWorld }));
        this.emit('viewchange', this.vsm.getViewState());
      }
    }, { passive: false });

    this.canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      this.lastMouse = this.getMousePos(e);
      this.velocity = { x: 0, y: 0 };
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.dragging) {
        this.emit('hover', e);
        return;
      }
      const pos = this.getMousePos(e);
      const dx = pos.x - (this.lastMouse?.x ?? pos.x);
      const dy = pos.y - (this.lastMouse?.y ?? pos.y);
      this.lastMouse = pos;
      const { zoom, center } = this.vsm.getViewState();
      this.vsm.setCenter(this.clampCenter({ x: center.x - dx / zoom, y: center.y - dy / zoom }));
      this.emit('viewchange', this.vsm.getViewState());
      this.velocity = { x: -dx / zoom, y: -dy / zoom };
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.config.enableInertia) {
        this.startInertia();
      }
      this.emit('click', e);
    });

    window.addEventListener('resize', () => {
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = Math.floor(rect.width * devicePixelRatio);
      this.canvas.height = Math.floor(rect.height * devicePixelRatio);
      this.vsm.setCanvasSize(this.canvas.width, this.canvas.height);
      // clamp center to bounds on resize
      this.vsm.setCenter(this.clampCenter(this.vsm.getViewState().center));
      this.emit('viewchange', this.vsm.getViewState());
    });

    // initial size
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.floor(rect.width * devicePixelRatio);
    this.canvas.height = Math.floor(rect.height * devicePixelRatio);
    this.vsm.setCanvasSize(this.canvas.width, this.canvas.height);
  }

  private startInertia() {
    if (this.animating) return;
    this.animating = true;
    const decay = 0.92;
    const step = () => {
      if (Math.hypot(this.velocity.x, this.velocity.y) < 0.01) {
        this.animating = false;
        return;
      }
      const { center } = this.vsm.getViewState();
      this.vsm.setCenter(this.clampCenter({ x: center.x + this.velocity.x, y: center.y + this.velocity.y }));
      this.velocity = { x: this.velocity.x * decay, y: this.velocity.y * decay };
      this.emit('viewchange', this.vsm.getViewState());
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  isAnimating() { return this.animating; }

  updateAnimations(_deltaMs: number) {
    // inertia handled in RAF; placeholder
  }

  screenToWorld(screenX: number, screenY: number) {
    return this.vsm.screenToWorld(screenX, screenY);
  }

  worldToScreen(worldX: number, worldY: number) {
    return this.vsm.worldToScreen(worldX, worldY);
  }

  setZoom(zoom: number, _center?: Vec2, animate = false) {
    this.vsm.setZoom(zoom);
    // clamp center after zoom adjustments
    this.vsm.setCenter(this.clampCenter(this.vsm.getViewState().center));
    if (!animate) this.emit('viewchange', this.vsm.getViewState());
  }

  setCenter(center: Vec2, animate = false) {
    this.vsm.setCenter(this.clampCenter(center));
    if (!animate) this.emit('viewchange', this.vsm.getViewState());
  }

  fitToBounds(bounds: { minX: number; minY: number; maxX: number; maxY: number }, padding = 20, mode: 'auto' | 'width' | 'height' = 'auto', anchor: 'center' | 'top' | 'bottom' = 'center') {
    const { canvasSize } = this.vsm.getViewState();
    const worldW = bounds.maxX - bounds.minX;
    const worldH = bounds.maxY - bounds.minY;
    const zoomX = (canvasSize.width - padding * 2) / worldW;
    const zoomY = (canvasSize.height - padding * 2) / worldH;
    const zoom = mode === 'width' ? zoomX : mode === 'height' ? zoomY : Math.min(zoomX, zoomY);
    const halfW = canvasSize.width / (2 * zoom);
    const halfH = canvasSize.height / (2 * zoom);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    let centerY = (bounds.minY + bounds.maxY) / 2;
    if (anchor === 'top') centerY = bounds.minY + halfH;
    else if (anchor === 'bottom') centerY = bounds.maxY - halfH;
    this.vsm.updateViewState({ zoom, center: { x: centerX, y: centerY } });
    // clamp after fit to bounds in case viewport is larger than content
    this.vsm.setCenter(this.clampCenter(this.vsm.getViewState().center));
    this.emit('viewchange', this.vsm.getViewState());
  }

  setContentBounds(bounds: Bounds) {
    this.contentBounds = bounds;
    // clamp current center immediately
    this.vsm.setCenter(this.clampCenter(this.vsm.getViewState().center));
    this.emit('viewchange', this.vsm.getViewState());
  }

  private clampCenter(center: Vec2): Vec2 {
    if (!this.contentBounds) return center;
    const { canvasSize, zoom } = this.vsm.getViewState();
    const halfW = canvasSize.width / (2 * zoom);
    const halfH = canvasSize.height / (2 * zoom);
    const minCx = this.contentBounds.minX + halfW;
    const maxCx = this.contentBounds.maxX - halfW;
    const minCy = this.contentBounds.minY + halfH;
    const maxCy = this.contentBounds.maxY - halfH;
    let cx = center.x;
    let cy = center.y;
    if (minCx > maxCx) {
      cx = (this.contentBounds.minX + this.contentBounds.maxX) / 2;
    } else {
      cx = Math.max(minCx, Math.min(maxCx, cx));
    }
    if (minCy > maxCy) {
      cy = (this.contentBounds.minY + this.contentBounds.maxY) / 2;
    } else {
      cy = Math.max(minCy, Math.min(maxCy, cy));
    }
    return { x: cx, y: cy };
  }

  // (removed placeholder setContentBounds)

  private getMousePos(e: MouseEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * devicePixelRatio;
    const y = (e.clientY - rect.top) * devicePixelRatio;
    return { x, y };
  }
}