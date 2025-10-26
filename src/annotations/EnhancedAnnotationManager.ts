import { EventEmitter } from '../utils/EventEmitter';
import type { ViewState } from '../view/ViewStateManager';
import { BaseAnnotationRenderer } from './renderers/BaseAnnotationRenderer';

export type Annotation = {
  id: string;
  type: string;
  position: { x: number; y: number };
  style: Record<string, any>;
  state: { visible: boolean; selected: boolean; hovered: boolean };
};

export class EnhancedAnnotationManager extends EventEmitter {
  private gl: WebGLRenderingContext | WebGL2RenderingContext;
  private config: any;
  private annotations: Map<string, Annotation> = new Map();
  private renderers: Map<string, { renderer: BaseAnnotationRenderer; config: any }> = new Map();
  private hovered: Annotation | null = null;
  private hoverId: string | null = null;
  private selectedIds: Set<string> = new Set();

  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext, config: any = {}) {
    super();
    this.gl = gl;
    this.config = { pickTolerance: config.annotationPickTolerance ?? 10, ...config };
  }

  registerAnnotationType(type: string, renderer: BaseAnnotationRenderer, options: any = {}) {
    renderer.initialize(this.gl, { ...this.config, ...options });
    this.renderers.set(type, { renderer, config: options });
    this.emit('rendererregistered', { type });
  }

  addAnnotation(type: string, position: { x: number; y: number }, data: any = {}, style: any = {}, options: any = {}) {
    if (!this.renderers.has(type)) throw new Error(`Annotation type '${type}' not registered`);
    const id = options.id ?? `${type}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const ann: Annotation = {
      id,
      type,
      position,
      style,
      state: { visible: options.visible !== false, selected: false, hovered: false },
    };
    this.annotations.set(id, ann);
    return ann;
  }

  addAnnotations(items: Array<{ type: string; position: { x: number; y: number }; style?: any }>) {
    return items.map(i => this.addAnnotation(i.type, i.position, {}, i.style || {}, {}));
  }

  updateViewState(_viewState: ViewState) {}

  renderAnnotations(viewState: ViewState) {
    const grouped: Map<string, Annotation[]> = new Map();
    this.annotations.forEach(a => {
      if (!a.state.visible) return;
      const g = grouped.get(a.type) || [];
      g.push(a);
      grouped.set(a.type, g);
    });

    grouped.forEach((arr: Annotation[], type: string) => {
      const info = this.renderers.get(type);
      if (!info) return;
      info.renderer.render(arr, viewState, { hoverId: this.hoverId, selectedIds: this.selectedIds });
    });
  }

  getAnnotationAt(screenX: number, screenY: number, viewState: ViewState) {
    const tol2 = Math.pow(this.config.pickTolerance ?? 10, 2);
    let best: Annotation | null = null;
    let bestDist = Infinity;
    this.annotations.forEach(a => {
      const sx = (a.position.x - viewState.center.x) * viewState.zoom + viewState.canvasSize.width / 2;
      const sy = (a.position.y - viewState.center.y) * viewState.zoom + viewState.canvasSize.height / 2;
      const dx = screenX - sx;
      const dy = screenY - sy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDist && d2 <= tol2) { bestDist = d2; best = a; }
    });
    return best;
  }

  handleHover(screenX: number, screenY: number, viewState: ViewState) {
    const ann: Annotation | null = this.getAnnotationAt(screenX, screenY, viewState);
    if (ann !== this.hovered) {
      if (this.hovered) { this.emit('annotationhoverend', this.hovered); }
      this.hovered = ann;
      // update hoverId safely
      let newHoverId: string | null = null;
      if (ann && typeof ann.id === 'string') { newHoverId = ann.id; }
      this.hoverId = newHoverId;
      if (ann) { this.emit('annotationhover', ann); }
    }
  }

  handleAnnotationClick(annotation: Annotation, event: MouseEvent) {
    // Toggle selection and update set
    annotation.state.selected = !annotation.state.selected;
    if (annotation.state.selected) this.selectedIds.add(annotation.id);
    else this.selectedIds.delete(annotation.id);
    this.emit('annotationclick', { annotation, event });
  }

  deleteSelected() {
    this.selectedIds.forEach(id => this.annotations.delete(id));
    this.selectedIds.clear();
    if (this.hovered && !this.annotations.has(this.hovered.id)) { this.hovered = null; this.hoverId = null; }
    this.emit('annotationsdeleted');
  }

  clear() { this.annotations.clear(); this.hovered = null; this.hoverId = null; this.selectedIds.clear(); }
  destroy() { this.annotations.clear(); this.renderers.clear(); this.hovered = null; this.hoverId = null; this.selectedIds.clear(); }

  hasRunningAnimations() { return false; }
  updateAnimations(_deltaMs: number) {}
}