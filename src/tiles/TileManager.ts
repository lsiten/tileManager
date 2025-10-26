import { EventEmitter } from '../utils/EventEmitter';
import type { ViewState, Bounds } from '../view/ViewStateManager';
import type { ContentProvider, Tile } from '../content/ContentProvider';

export class TileManager extends EventEmitter {
  private gl: WebGLRenderingContext | WebGL2RenderingContext;
  private config: { tileSize: number; cacheSize: number };
  private providers: Map<string, ContentProvider> = new Map();
  private activeContentType: string | null = null;
  private contentBounds: Bounds = { minX: -4096, minY: -4096, maxX: 4096, maxY: 4096 };

  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext, config: { tileSize?: number; cacheSize?: number } = {}) {
    super();
    this.gl = gl;
    this.config = { tileSize: config.tileSize ?? 256, cacheSize: config.cacheSize ?? 100 };
  }

  registerContentProvider(type: string, provider: ContentProvider) {
    this.providers.set(type, provider);
    if ('setOnTileLoaded' in provider && typeof provider.setOnTileLoaded === 'function') {
      provider.setOnTileLoaded(() => this.emit('tileloaded'));
    }
  }

  setContent(type: string, contentData?: any, _options: any = {}) {
    this.activeContentType = type;
    // Optionally derive bounds from contentData
    if (contentData?.bounds) {
      this.contentBounds = contentData.bounds;
    }
    this.emit('contentchanged', { type, contentData });
  }

  getContentBounds(): Bounds { return this.contentBounds; }

  updateViewState(_viewState: ViewState) {}

  updateVisibleTiles(viewState: ViewState): Tile[] {
    if (!this.activeContentType) return [];
    const tileSize = this.config.tileSize;
    const vp = viewState;
    const world = this.getWorldViewport(vp);

    // clamp to content bounds
    const minX = Math.max(Math.floor(world.minX / tileSize), Math.floor(this.contentBounds.minX / tileSize));
    const maxX = Math.min(Math.floor(world.maxX / tileSize), Math.floor(this.contentBounds.maxX / tileSize));
    const minY = Math.max(Math.floor(world.minY / tileSize), Math.floor(this.contentBounds.minY / tileSize));
    const maxY = Math.min(Math.floor(world.maxY / tileSize), Math.floor(this.contentBounds.maxY / tileSize));

    const visible: Tile[] = [];
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        visible.push({ contentType: this.activeContentType!, x, y, size: tileSize });
      }
    }
    return visible;
  }

  beginRender(view: ViewState) {
    if (!this.activeContentType) return;
    const provider = this.providers.get(this.activeContentType);
    if (!provider) return;
    provider.beginRender(this.gl, view);
  }

  renderTiles(tiles: Tile[], view: ViewState) {
    if (!this.activeContentType) return;
    const provider = this.providers.get(this.activeContentType);
    if (!provider) return;
    tiles.forEach(t => provider.renderTile(this.gl, t, view));
  }

  endRender(view: ViewState) {
    if (!this.activeContentType) return;
    const provider = this.providers.get(this.activeContentType);
    if (!provider) return;
    provider.endRender(this.gl, view);
  }

  destroy() {
    this.providers.forEach(p => p.destroy?.());
    this.providers.clear();
  }

  private getWorldViewport(vp: ViewState) {
    const halfW = vp.canvasSize.width / (2 * vp.zoom);
    const halfH = vp.canvasSize.height / (2 * vp.zoom);
    return {
      minX: vp.center.x - halfW,
      maxX: vp.center.x + halfW,
      minY: vp.center.y - halfH,
      maxY: vp.center.y + halfH,
    };
  }
}