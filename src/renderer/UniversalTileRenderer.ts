import { EventEmitter } from '../utils/EventEmitter';
import { ViewStateManager, ViewState } from '../view/ViewStateManager';
import { InteractionController } from '../interaction/InteractionController';
import { TileManager } from '../tiles/TileManager';
import { PluginSystem } from '../plugins/PluginSystem';
import type { ContentProvider } from '../content/ContentProvider';

export type RendererConfig = {
  tileSize?: number;
  zoomSpeed?: number;
  enableInertia?: boolean;
  cacheSize?: number;
  annotationPickTolerance?: number;
  debug?: boolean;
};

export class UniversalTileRenderer extends EventEmitter {
  private canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | WebGL2RenderingContext;
  private config: Required<RendererConfig>;

  private viewStateManager: ViewStateManager;
  private interactionController: InteractionController;
  private tileManager: TileManager;
  private pluginSystem: PluginSystem;

  private contentProviders: Map<string, ContentProvider> = new Map();
  private renderState = { needsRender: true };
  private animationFrameId = 0;
  private annotationMode = false;

  constructor(canvas: HTMLCanvasElement, config: RendererConfig = {}) {
    super();
    this.canvas = canvas;
    this.gl = this.initWebGL(canvas);
    this.config = {
      tileSize: config.tileSize ?? 256,
      zoomSpeed: config.zoomSpeed ?? 0.1,
      enableInertia: config.enableInertia !== false,
      cacheSize: config.cacheSize ?? 100,
      annotationPickTolerance: config.annotationPickTolerance ?? 10,
      debug: config.debug ?? false,
    };

    this.viewStateManager = new ViewStateManager(this.config);
    this.interactionController = new InteractionController(canvas, this.config, this.viewStateManager);
    this.tileManager = new TileManager(this.gl, { tileSize: this.config.tileSize, cacheSize: this.config.cacheSize });
    this.pluginSystem = new PluginSystem(this);
    this.setupEventPipeline();
    this.startRenderLoop();
  }

  private initWebGL(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) throw new Error('WebGL not supported');
    return gl;
  }

  private setupEventPipeline() {
    this.interactionController.on('viewchange', (viewState: ViewState) => {
      this.viewStateManager.updateViewState(viewState);
      this.tileManager.updateViewState(viewState);
      this.requestRender();
      this.emit('viewstatechanged', this.viewStateManager.getViewState());
    });

    this.interactionController.on('click', (event: MouseEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = (event.clientX - rect.left) * devicePixelRatio;
      const sy = (event.clientY - rect.top) * devicePixelRatio;
      const world = this.interactionController.screenToWorld(sx, sy);
      this.emit('canvasclick', { event, world });
    });

    this.interactionController.on('hover', (event: MouseEvent) => {
      // pass hover through for external handlers (e.g., annotations)
      this.emit('canvashover', { event });
    });

    this.tileManager.on('tileloaded', () => {
      this.requestRender();
    });
  }

  registerContentProvider(contentType: string, provider: ContentProvider) {
    this.contentProviders.set(contentType, provider);
    this.tileManager.registerContentProvider(contentType, provider);
    this.emit('contentproviderregistered', { contentType });
    return this;
  }

  setContentType(contentType: string, contentData?: any, options: any = {}) {
    if (!this.contentProviders.has(contentType)) {
      throw new Error(`Content provider for ${contentType} not registered`);
    }
    this.tileManager.setContent(contentType, contentData, options);
    const contentBounds = this.tileManager.getContentBounds();
    this.viewStateManager.setContentBounds(contentBounds);
    this.interactionController.setContentBounds(contentBounds);
    if (options.clearAnnotations) this.emit('clearannotations');
    this.requestRender();
    this.emit('contenttypechanged', { contentType });
    return this;
  }

  startRenderLoop() {
    const renderFrame = (timestamp: number) => {
      this.renderFrame(timestamp);
      this.animationFrameId = requestAnimationFrame(renderFrame);
    };
    this.animationFrameId = requestAnimationFrame(renderFrame);
  }

  private renderFrame(timestamp: number) {
    const viewState = this.viewStateManager.getViewState();

    // Allow providers to prepare state and schedule loads each frame
    this.tileManager.beginRender(viewState);
    const tiles = this.tileManager.updateVisibleTiles(viewState);

    if (!this.shouldRender()) {
      // Close provider frame without drawing; external monitors may handle idle state
      this.tileManager.endRender(viewState);
      return;
    }

    const gl = this.gl as WebGLRenderingContext;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0.98, 0.98, 1.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    this.tileManager.renderTiles(tiles, viewState);
    this.tileManager.endRender(viewState);

    // notify external systems (e.g., performance monitor, annotations) after tiles rendered
    this.emit('framerendered', { timestamp, tilesCount: tiles.length });

    this.renderState.needsRender = false;
  }

  private shouldRender() {
    return this.renderState.needsRender || this.interactionController.isAnimating();
  }

  private requestRender() { this.renderState.needsRender = true; }

  destroy() {
    cancelAnimationFrame(this.animationFrameId);
    this.tileManager.destroy();
    this.pluginSystem.destroy();
  }

  setZoom(zoom: number, center?: { x: number; y: number }, animate = false) {
    this.interactionController.setZoom(zoom, center as any, animate);
    return this;
  }

  setCenter(center: { x: number; y: number }, animate = false) {
    this.interactionController.setCenter(center, animate);
    return this;
  }

  fitToBounds(bounds: { minX: number; minY: number; maxX: number; maxY: number }, padding = 20, mode: 'auto' | 'width' | 'height' = 'auto', anchor: 'center' | 'top' | 'bottom' = 'center') {
    this.interactionController.fitToBounds(bounds, padding, mode, anchor);
    return this;
  }

  getViewState() {
    return this.viewStateManager.getViewState();
  }

  getGL() {
    return this.gl;
  }

  setAnnotationMode(enabled: boolean) {
    this.annotationMode = !!enabled;
    this.emit('annotationmodechanged', { enabled: this.annotationMode });
    return this;
  }
}