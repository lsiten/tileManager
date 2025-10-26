import type { ContentProvider, Tile } from './ContentProvider';
import type { ViewState } from '../view/ViewStateManager';

function createShader(gl: WebGLRenderingContext | WebGL2RenderingContext, src: string, type: number): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s) || 'shader compile error';
    gl.deleteShader(s);
    throw new Error(info);
  }
  return s;
}

function createProgram(gl: WebGLRenderingContext | WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const v = createShader(gl, vs, (gl as WebGLRenderingContext).VERTEX_SHADER);
  const f = createShader(gl, fs, (gl as WebGLRenderingContext).FRAGMENT_SHADER);
  const p = gl.createProgram()!;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, (gl as WebGLRenderingContext).LINK_STATUS)) {
    const info = gl.getProgramInfoLog(p) || 'program link error';
    throw new Error(info);
  }
  return p;
}

export class ImageListContentProvider implements ContentProvider {
  private program: WebGLProgram | null = null;
  private aPos = -1;
  private aUv = -1;
  private uSampler: WebGLUniformLocation | null = null;
  private posBuffer: WebGLBuffer | null = null;
  private uvBuffer: WebGLBuffer | null = null;

  private images: Array<{ src: string; tex?: WebGLTexture; width?: number; height?: number }>; 
  private spacing = 20; // world units, equals pixels at 1:1
  private paddingTop = 20;
  private paddingBottom = 20;
  private notify?: () => void;
  private drawnThisFrame: Set<number> = new Set();
  // new: frame visibility & layout cache + throttled loader
  private visibleIndicesForFrame: number[] = [];
  private imageYPositions: number[] = [];
  private maxConcurrentLoads = 8;
  private currentLoads = 0;
  private pendingLoads: Set<number> = new Set();

  constructor(opts: { spacing?: number; paddingTop?: number; paddingBottom?: number; images?: string[] } = {}) {
    this.spacing = opts.spacing ?? 20;
    this.paddingTop = opts.paddingTop ?? 20;
    this.paddingBottom = opts.paddingBottom ?? 20;
    this.images = (opts.images || []).map(src => ({ src }));
  }

  setOnTileLoaded(notify: () => void): void { this.notify = notify; }

  setImages(urls: string[]) {
    this.images = urls.map(src => ({ src }));
    // trigger reload on next beginRender
  }

  private ensureProgram(gl: WebGLRenderingContext | WebGL2RenderingContext) {
    if (this.program) return;
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    let vs = '';
    let fs = '';
    if (isWebGL2) {
      vs = `#version 300 es\n
        in vec2 a_pos;\n
        in vec2 a_uv;\n
        out vec2 v_uv;\n
        void main(){\n
          v_uv = a_uv;\n
          gl_Position = vec4(a_pos, 0.0, 1.0);\n
        }`;
      fs = `#version 300 es\n
        precision mediump float;\n
        in vec2 v_uv;\n
        uniform sampler2D u_sampler;\n
        out vec4 outColor;\n
        void main(){\n
          outColor = texture(u_sampler, v_uv);\n
        }`;
    } else {
      vs = `
        attribute vec2 a_pos;
        attribute vec2 a_uv;
        varying vec2 v_uv;
        void main(){
          v_uv = a_uv;
          gl_Position = vec4(a_pos, 0.0, 1.0);
        }`;
      fs = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_sampler;
        void main(){
          gl_FragColor = texture2D(u_sampler, v_uv);
        }`;
    }
    this.program = createProgram(gl, vs, fs);
    this.aPos = gl.getAttribLocation(this.program, 'a_pos');
    this.aUv = gl.getAttribLocation(this.program, 'a_uv');
    this.uSampler = gl.getUniformLocation(this.program, 'u_sampler');
    this.posBuffer = gl.createBuffer();
    this.uvBuffer = gl.createBuffer();
  }

  beginRender(gl: WebGLRenderingContext | WebGL2RenderingContext, view: ViewState): void {
    this.ensureProgram(gl);
    gl.useProgram(this.program!);
    gl.enableVertexAttribArray(this.aPos);
    gl.enableVertexAttribArray(this.aUv);
    gl.activeTexture((gl as WebGLRenderingContext).TEXTURE0);
    if (this.uSampler) (gl as WebGLRenderingContext).uniform1i(this.uSampler, 0);

    gl.enable((gl as WebGLRenderingContext).BLEND);
    gl.blendFunc((gl as WebGLRenderingContext).SRC_ALPHA, (gl as WebGLRenderingContext).ONE_MINUS_SRC_ALPHA);

    // reset per-frame drawn tracker
    this.drawnThisFrame.clear();

    // new: compute visible images for this frame based on viewport
    this.updateFrameLayoutAndVisibility(view);
    // new: schedule throttled image loading for visible images
    this.scheduleLoads(gl as WebGLRenderingContext);
  }

  // compute viewport bounds & visible image indices; also cache Y positions
  private updateFrameLayoutAndVisibility(view: ViewState) {
    const halfW = view.canvasSize.width / (2 * view.zoom);
    const halfH = view.canvasSize.height / (2 * view.zoom);
    const vpMinX = view.center.x - halfW;
    const vpMaxX = view.center.x + halfW;
    const vpMinY = view.center.y - halfH;
    const vpMaxY = view.center.y + halfH;
    const marginY = 200; // prefetch margin in world units

    this.imageYPositions = new Array(this.images.length);
    this.visibleIndicesForFrame = [];

    let yCursor = this.paddingTop;
    for (let i = 0; i < this.images.length; i++) {
      const { w: expW, h: expH } = this.getExpectedSize(this.images[i].src);
      const w = this.images[i].width ?? expW;
      const h = this.images[i].height ?? expH;
      const x = 0;
      const y = yCursor;
      this.imageYPositions[i] = y;

      const imgMinX = x;
      const imgMaxX = x + w;
      const imgMinY = y;
      const imgMaxY = y + h;

      // intersects viewport (with margin)
      const intersectsViewport = !(imgMaxX <= vpMinX || imgMinX >= vpMaxX || imgMaxY <= (vpMinY - marginY) || imgMinY >= (vpMaxY + marginY));
      if (intersectsViewport) this.visibleIndicesForFrame.push(i);

      yCursor += h + this.spacing;
      if (yCursor > vpMaxY + marginY) {
        break;
      }
    }
  }

  // parse expected size from url (e.g. .../512/320)
  private getExpectedSize(url: string): { w: number; h: number } {
    try {
      const parts = url.split('?')[0].split('/');
      const h = parseInt(parts[parts.length - 1], 10);
      const w = parseInt(parts[parts.length - 2], 10);
      if (Number.isFinite(w) && Number.isFinite(h)) return { w, h };
    } catch {}
    return { w: 512, h: 256 };
  }

  // schedule limited concurrent image loads only for visible images
  private scheduleLoads(gl: WebGLRenderingContext) {
    // add newly visible not-loaded images to pending
    for (const i of this.visibleIndicesForFrame) {
      const img = this.images[i];
      if (!img.tex && !this.pendingLoads.has(i)) this.pendingLoads.add(i);
    }
    // start as many as allowed
    const iterator = this.pendingLoads.values();
    while (this.currentLoads < this.maxConcurrentLoads) {
      const next = iterator.next();
      if (next.done) break;
      const idx = next.value as number;
      this.pendingLoads.delete(idx);
      this.currentLoads++;
      this.startLoad(gl, idx);
    }
  }

  private startLoad(gl: WebGLRenderingContext, idx: number) {
    const imgRec = this.images[idx];
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      imgRec.width = image.naturalWidth;
      imgRec.height = image.naturalHeight;
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      imgRec.tex = tex;
      this.currentLoads = Math.max(0, this.currentLoads - 1);
      this.notify && this.notify();
    };
    image.onerror = () => {
      // placeholder texture
      const { w, h } = this.getExpectedSize(imgRec.src);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ddd';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#999';
      ctx.font = '14px sans-serif';
      ctx.fillText('Image load error', 20, Math.floor(h/2));
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      imgRec.width = w; imgRec.height = h; imgRec.tex = tex;
      this.currentLoads = Math.max(0, this.currentLoads - 1);
      this.notify && this.notify();
    };
    image.src = imgRec.src;
  }

  renderTile(gl: WebGLRenderingContext | WebGL2RenderingContext, tile: Tile, view: ViewState): void {
    const toClip = (sx: number, sy: number) => {
      const cx = (sx / view.canvasSize.width) * 2 - 1;
      const cy = 1 - (sy / view.canvasSize.height) * 2;
      return { x: cx, y: cy };
    };
    const toClipFromWorld = (wx: number, wy: number) => {
      const sx = (wx - view.center.x) * view.zoom + view.canvasSize.width / 2;
      const sy = (wy - view.center.y) * view.zoom + view.canvasSize.height / 2;
      return toClip(sx, sy);
    };

    // draw only images deemed visible for this frame; per-frame dedupe avoids repeats across tiles
    for (const i of this.visibleIndicesForFrame) {
      if (this.drawnThisFrame.has(i)) continue;
      const img = this.images[i];
      if (!img.tex) continue;
      const { w: expW, h: expH } = this.getExpectedSize(img.src);
      const x = 0;
      const y = this.imageYPositions[i] ?? this.paddingTop;
      const w = img.width ?? expW;
      const h = img.height ?? expH;

      (gl as WebGLRenderingContext).bindTexture((gl as WebGLRenderingContext).TEXTURE_2D, img.tex);

      const p0 = toClipFromWorld(x, y);
      const p1 = toClipFromWorld(x + w, y);
      const p2 = toClipFromWorld(x + w, y + h);
      const p3 = toClipFromWorld(x, y + h);

      const pos = new Float32Array([
        p0.x, p0.y,
        p1.x, p1.y,
        p2.x, p2.y,
        p0.x, p0.y,
        p2.x, p2.y,
        p3.x, p3.y,
      ]);

      const uv = new Float32Array([
        0, 0,
        1, 0,
        1, 1,
        0, 0,
        1, 1,
        0, 1,
      ]);

      (gl as WebGLRenderingContext).bindBuffer((gl as WebGLRenderingContext).ARRAY_BUFFER, this.posBuffer);
      (gl as WebGLRenderingContext).bufferData((gl as WebGLRenderingContext).ARRAY_BUFFER, pos, (gl as WebGLRenderingContext).STATIC_DRAW);
      (gl as WebGLRenderingContext).vertexAttribPointer(this.aPos, 2, (gl as WebGLRenderingContext).FLOAT, false, 0, 0);

      (gl as WebGLRenderingContext).bindBuffer((gl as WebGLRenderingContext).ARRAY_BUFFER, this.uvBuffer);
      (gl as WebGLRenderingContext).bufferData((gl as WebGLRenderingContext).ARRAY_BUFFER, uv, (gl as WebGLRenderingContext).STATIC_DRAW);
      (gl as WebGLRenderingContext).vertexAttribPointer(this.aUv, 2, (gl as WebGLRenderingContext).FLOAT, false, 0, 0);

      (gl as WebGLRenderingContext).drawArrays((gl as WebGLRenderingContext).TRIANGLES, 0, 6);

      this.drawnThisFrame.add(i);
    }
  }

  endRender(_gl: WebGLRenderingContext | WebGL2RenderingContext, _view: ViewState): void {}

  destroy(): void {
    // TODO: optionally delete textures
  }
}