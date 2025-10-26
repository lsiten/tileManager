import type { ContentProvider, Tile } from './ContentProvider';
import type { ViewState } from '../view/ViewStateManager';

function createProgram(gl: WebGLRenderingContext | WebGL2RenderingContext, vsSource: string, fsSource: string) {
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(vs, vsSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(vs) || 'VS compile error');

  const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(fs, fsSource);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(fs) || 'FS compile error');

  const program = gl.createProgram()!;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Program link error');
  return program;
}

export class ProceduralGridContentProvider implements ContentProvider {
  private program!: WebGLProgram;
  private posBuffer!: WebGLBuffer;
  private aPos!: number;
  private uCanvas!: WebGLUniformLocation;
  private uCenter!: WebGLUniformLocation;
  private uZoom!: WebGLUniformLocation;
  private uColor!: WebGLUniformLocation;

  beginRender(gl: WebGLRenderingContext | WebGL2RenderingContext, view: ViewState): void {
    if (!this.program) {
      this.program = createProgram(gl,
        `attribute vec2 a_pos;\n\n         uniform vec2 u_canvas;\n         uniform vec2 u_center;\n         uniform float u_zoom;\n\n         void main() {\n           float sx = ( (a_pos.x - u_center.x) * u_zoom + u_canvas.x * 0.5 );\n           float sy = ( (a_pos.y - u_center.y) * u_zoom + u_canvas.y * 0.5 );\n           // convert to clip space [-1,1]\n           float cx = (sx / (u_canvas.x * 0.5)) - 1.0;\n           float cy = (sy / (u_canvas.y * 0.5)) - 1.0;\n           gl_Position = vec4(cx, cy, 0.0, 1.0);\n        }`,
        `precision mediump float;\n         uniform vec4 u_color;\n         void main() {\n           gl_FragColor = u_color;\n         }`
      );
      this.aPos = gl.getAttribLocation(this.program, 'a_pos');
      this.uCanvas = gl.getUniformLocation(this.program, 'u_canvas')!;
      this.uCenter = gl.getUniformLocation(this.program, 'u_center')!;
      this.uZoom = gl.getUniformLocation(this.program, 'u_zoom')!;
      this.uColor = gl.getUniformLocation(this.program, 'u_color')!;
      this.posBuffer = gl.createBuffer()!;
    }

    gl.useProgram(this.program);
    gl.uniform2f(this.uCanvas, view.canvasSize.width, view.canvasSize.height);
    gl.uniform2f(this.uCenter, view.center.x, view.center.y);
    gl.uniform1f(this.uZoom, view.zoom);
  }

  renderTile(gl: WebGLRenderingContext | WebGL2RenderingContext, tile: Tile, view: ViewState): void {
    const { x, y, size } = tile;
    const minX = x * size;
    const minY = y * size;
    const maxX = minX + size;
    const maxY = minY + size;
    const color = this.tileColor(x, y);

    const verts = new Float32Array([
      minX, minY,  maxX, minY,  maxX, maxY,
      minX, minY,  maxX, maxY,  minX, maxY,
    ]);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);

    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform4f(this.uColor, color[0], color[1], color[2], 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // draw grid border (optional)
    const border = new Float32Array([
      minX, minY,  maxX, minY,
      maxX, minY,  maxX, maxY,
      maxX, maxY,  minX, maxY,
      minX, maxY,  minX, minY,
    ]);
    gl.bufferData(gl.ARRAY_BUFFER, border, gl.STREAM_DRAW);
    gl.uniform4f(this.uColor, 0, 0, 0, 0.15);
    gl.drawArrays(gl.LINES, 0, 8);
  }

  endRender(_gl: WebGLRenderingContext | WebGL2RenderingContext, _view: ViewState): void {}

  destroy(): void {}

  private tileColor(x: number, y: number): [number, number, number] {
    // deterministic pastel color
    const r = ((x * 37 + y * 17) % 255) / 255;
    const g = ((x * 13 + y * 53) % 255) / 255;
    const b = ((x * 97 + y * 29) % 255) / 255;
    return [0.6 * r + 0.4, 0.6 * g + 0.4, 0.6 * b + 0.4];
  }
}