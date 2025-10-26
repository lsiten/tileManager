import type { ViewState } from '../../view/ViewStateManager';

export class BaseAnnotationRenderer {
  protected gl!: WebGLRenderingContext | WebGL2RenderingContext;
  protected program!: WebGLProgram;

  initialize(gl: WebGLRenderingContext | WebGL2RenderingContext, _config: any) {
    this.gl = gl;
  }

  render(_annotations: any[], _viewState: ViewState, _options?: any) {}
  renderBatch(_annotations: any[], _viewState: ViewState, _options?: any) {}

  destroy() {}
}