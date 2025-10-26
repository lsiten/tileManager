import type { ViewState } from '../view/ViewStateManager';

export type Tile = {
  contentType: string;
  x: number; // tile grid x
  y: number; // tile grid y
  size: number; // world units
};

export interface ContentProvider {
  beginRender(gl: WebGLRenderingContext | WebGL2RenderingContext, view: ViewState): void;
  renderTile(gl: WebGLRenderingContext | WebGL2RenderingContext, tile: Tile, view: ViewState): void;
  endRender(gl: WebGLRenderingContext | WebGL2RenderingContext, view: ViewState): void;
  setOnTileLoaded?(notify: () => void): void;
  destroy?(): void;
}