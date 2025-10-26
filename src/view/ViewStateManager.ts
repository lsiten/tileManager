import { EventEmitter } from '../utils/EventEmitter';

export type Vec2 = { x: number; y: number };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export type ViewState = {
  center: Vec2;
  zoom: number; // world->screen scale factor
  contentBounds: Bounds | null;
  canvasSize: { width: number; height: number };
};

export class ViewStateManager extends EventEmitter {
  private state: ViewState;

  constructor(config: { tileSize?: number } = {}) {
    super();
    this.state = {
      center: { x: 0, y: 0 },
      zoom: 1,
      contentBounds: null,
      canvasSize: { width: 1, height: 1 },
    };
  }

  setCanvasSize(width: number, height: number) {
    this.state.canvasSize = { width, height };
    this.emit('viewstatechange', this.state);
  }

  updateViewState(next: Partial<ViewState>) {
    this.state = { ...this.state, ...next };
    this.emit('viewstatechange', this.state);
  }

  setZoom(zoom: number) {
    this.state.zoom = Math.max(0.05, zoom);
    this.emit('viewstatechange', this.state);
  }

  setCenter(center: Vec2) {
    this.state.center = center;
    this.emit('viewstatechange', this.state);
  }

  setContentBounds(bounds: Bounds | null) {
    this.state.contentBounds = bounds;
    this.emit('viewstatechange', this.state);
  }

  getViewState(): ViewState {
    return this.state;
  }

  screenToWorld(screenX: number, screenY: number): Vec2 {
    const { center, zoom, canvasSize } = this.state;
    const worldX = (screenX - canvasSize.width / 2) / zoom + center.x;
    const worldY = (screenY - canvasSize.height / 2) / zoom + center.y;
    return { x: worldX, y: worldY };
  }

  worldToScreen(worldX: number, worldY: number): Vec2 {
    const { center, zoom, canvasSize } = this.state;
    const screenX = (worldX - center.x) * zoom + canvasSize.width / 2;
    const screenY = (worldY - center.y) * zoom + canvasSize.height / 2;
    return { x: screenX, y: screenY };
  }

  getWorldViewport(): Bounds {
    const { center, zoom, canvasSize } = this.state;
    const halfW = canvasSize.width / (2 * zoom);
    const halfH = canvasSize.height / (2 * zoom);
    return {
      minX: center.x - halfW,
      maxX: center.x + halfW,
      minY: center.y - halfH,
      maxY: center.y + halfH,
    };
  }
}