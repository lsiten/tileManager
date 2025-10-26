import type { ViewState } from '../../view/ViewStateManager';
import { BaseAnnotationRenderer } from './BaseAnnotationRenderer';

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

export type MarkerAnnotation = {
  id: string;
  position: { x: number; y: number };
  style: { size?: number; color?: [number, number, number, number] };
};

export class MarkerAnnotationRenderer extends BaseAnnotationRenderer {
  private posBuffer!: WebGLBuffer;
  private aPos!: number;
  private uCanvas!: WebGLUniformLocation;
  private uCenter!: WebGLUniformLocation;
  private uZoom!: WebGLUniformLocation;
  private uColor!: WebGLUniformLocation;
  private uPointSize!: WebGLUniformLocation;

  initialize(gl: WebGLRenderingContext | WebGL2RenderingContext, _config: any) {
    super.initialize(gl, _config);
    this.program = createProgram(gl,
      `attribute vec2 a_pos;\n\n       uniform vec2 u_canvas;\n       uniform vec2 u_center;\n       uniform float u_zoom;\n       uniform float u_pointSize;\n\n       void main() {\n         float sx = ( (a_pos.x - u_center.x) * u_zoom + u_canvas.x * 0.5 );\n         float sy = ( (a_pos.y - u_center.y) * u_zoom + u_canvas.y * 0.5 );\n         float cx = (sx / (u_canvas.x * 0.5)) - 1.0;\n         float cy = (sy / (u_canvas.y * 0.5)) - 1.0;\n         gl_Position = vec4(cx, cy, 0.0, 1.0);\n         gl_PointSize = u_pointSize;\n       }`,
      `precision mediump float;\n       uniform vec4 u_color;\n       void main(){\n         // circular point\n         vec2 c = gl_PointCoord - vec2(0.5);\n         if (dot(c,c) > 0.25) discard;\n         gl_FragColor = u_color;\n       }`
    );

    this.aPos = gl.getAttribLocation(this.program, 'a_pos');
    this.uCanvas = gl.getUniformLocation(this.program, 'u_canvas')!;
    this.uCenter = gl.getUniformLocation(this.program, 'u_center')!;
    this.uZoom = gl.getUniformLocation(this.program, 'u_zoom')!;
    this.uColor = gl.getUniformLocation(this.program, 'u_color')!;
    this.uPointSize = gl.getUniformLocation(this.program, 'u_pointSize')!;
    this.posBuffer = gl.createBuffer()!;
  }

  render(annotations: MarkerAnnotation[], view: ViewState, options?: { hoverId?: string | null; selectedIds?: Set<string> }) {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform2f(this.uCanvas, view.canvasSize.width, view.canvasSize.height);
    gl.uniform2f(this.uCenter, view.center.x, view.center.y);
    gl.uniform1f(this.uZoom, view.zoom);

    // Draw markers individually to allow varying sizes/colors
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);

    const hoverId = options?.hoverId ?? null;
    const selectedIds = options?.selectedIds ?? new Set<string>();

    for (const a of annotations) {
      const pos = new Float32Array([a.position.x, a.position.y]);
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STREAM_DRAW);

      const isSelected = selectedIds.has(a.id);
      const isHovered = hoverId === a.id;
      let color: [number, number, number, number] = a.style.color ?? [1, 0.2, 0.2, 0.9];
      let size = a.style.size ?? 10;
      if (isHovered) { color = [1, 0.8, 0, 0.95]; size = Math.max(size, 12); }
      if (isSelected) { color = [0.2, 1, 0.3, 0.95]; size = Math.max(size, 12); }

      gl.uniform4f(this.uColor, color[0], color[1], color[2], color[3]);
      gl.uniform1f(this.uPointSize, size);
      gl.drawArrays(gl.POINTS, 0, 1);
    }
  }
}