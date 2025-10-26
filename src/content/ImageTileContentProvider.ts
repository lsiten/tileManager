import type { ContentProvider, Tile } from './ContentProvider';
import type { ViewState } from '../view/ViewStateManager';
import { TextureCache } from '../tiles/TextureCache';

function createShader(gl: WebGLRenderingContext, src: string, type: number): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('Shader compile error: ' + info);
  }
  return s;
}

function createProgram(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram {
  const v = createShader(gl, vs, gl.VERTEX_SHADER);
  const f = createShader(gl, fs, gl.FRAGMENT_SHADER);
  const p = gl.createProgram()!;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error('Program link error: ' + info);
  }
  return p;
}

export class ImageTileContentProvider implements ContentProvider {
  private program: WebGLProgram | null = null;
  private aPos = -1;
  private aUv = -1;
  private uSampler: WebGLUniformLocation | null = null;
  private posBuffer: WebGLBuffer | null = null;
  private uvBuffer: WebGLBuffer | null = null;
  private cache = new TextureCache<WebGLTexture>(256);
  private notify?: () => void;
  private tileSize = 256; // world units
  private urlTemplate?: string;
  private lastGl: WebGLRenderingContext | null = null;
  private computeZ: (view: ViewState) => number = (view) => {
    const z = Math.max(0, Math.min(19, Math.round(Math.log2(Math.max(0.5, view.zoom)) + 10)));
    return z;
  };
  private concurrencyLimit = 8;
  private inFlight = 0;
  private pending: Array<{ key: string; tile: Tile; z: number }> = [];
  private loadingSet: Set<string> = new Set();
  private controllers: Map<string, AbortController> = new Map();

  constructor(config: { urlTemplate?: string; maxCacheSize?: number; computeZ?: (view: ViewState) => number; concurrencyLimit?: number } = {}) {
    if (config.maxCacheSize) this.cache = new TextureCache<WebGLTexture>(config.maxCacheSize);
    this.urlTemplate = config.urlTemplate;
    if (config.computeZ) this.computeZ = config.computeZ;
    if (typeof config.concurrencyLimit === 'number') this.concurrencyLimit = Math.max(1, config.concurrencyLimit);
  }

  setOnTileLoaded(notify: () => void): void {
    this.notify = notify;
  }

  beginRender(gl: WebGLRenderingContext, view: ViewState): void {
    this.lastGl = gl;
    this.cache.setEvictDisposer((t) => { gl.deleteTexture(t); });
    if (!this.program) {
      const vs = `
      attribute vec2 a_pos;
      attribute vec2 a_uv;
      varying vec2 v_uv;
      void main(){
        v_uv = a_uv;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }`;
      const fs = `
      precision mediump float;
      varying vec2 v_uv;
      uniform sampler2D u_sampler;
      void main(){
        gl_FragColor = texture2D(u_sampler, v_uv);
      }`;
      this.program = createProgram(gl, vs, fs);
      this.aPos = gl.getAttribLocation(this.program, 'a_pos');
      this.aUv = gl.getAttribLocation(this.program, 'a_uv');
      this.uSampler = gl.getUniformLocation(this.program, 'u_sampler');
      this.posBuffer = gl.createBuffer();
      this.uvBuffer = gl.createBuffer();
    }

    gl.useProgram(this.program!);
    gl.enableVertexAttribArray(this.aPos);
    gl.enableVertexAttribArray(this.aUv);

    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    if (this.uSampler) gl.uniform1i(this.uSampler, 0);
  }

  private tileKey(tile: Tile, view: ViewState): string {
    const z = this.computeZ(view);
    return `${tile.x}:${tile.y}:${z}:${tile.size}`;
  }

  private ensureTexture(gl: WebGLRenderingContext, key: string, tile: Tile, view: ViewState): WebGLTexture {
    let tex = this.cache.get(key);
    if (tex) return tex;
    tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const placeholder = new Uint8Array([180, 180, 180, 255]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, placeholder);
    this.cache.set(key, tex);

    if (this.urlTemplate) {
      this.scheduleLoad(gl, key, tile, view);
    } else {
      this.generateTileAsync(gl, key, tile);
    }
    return tex;
  }

  private scheduleLoad(gl: WebGLRenderingContext, key: string, tile: Tile, view: ViewState) {
    if (this.loadingSet.has(key)) return;
    const z = this.computeZ(view);
    this.loadingSet.add(key);
    this.pending.push({ key, tile, z });
    this.drainQueue(gl);
  }

  private drainQueue(gl: WebGLRenderingContext) {
    while (this.inFlight < this.concurrencyLimit && this.pending.length > 0) {
      const req = this.pending.shift()!;
      this.inFlight++;
      const controller = new AbortController();
      this.controllers.set(req.key, controller);
      const url = this.urlTemplate!
        .replace('{z}', String(req.z))
        .replace('{x}', String(req.tile.x))
        .replace('{y}', String(req.tile.y));
      fetch(url, { signal: controller.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.blob();
        })
        .then((blob) => createImageBitmap(blob))
        .then((imgBitmap) => {
          const tex = this.cache.get(req.key);
          if (!tex) throw new Error('texture evicted');
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imgBitmap);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        })
        .catch((err) => {
          if ((err as any)?.name !== 'AbortError') {
            this.generateTileAsync(gl, req.key, req.tile);
          }
        })
        .finally(() => {
          this.inFlight--;
          this.loadingSet.delete(req.key);
          this.controllers.delete(req.key);
          this.notify && this.notify();
          this.drainQueue(gl);
        });
    }
  }

  private generateTileAsync(gl: WebGLRenderingContext, key: string, tile: Tile) {
    const size = this.tileSize;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const gradient = ctx.createLinearGradient(0, 0, size, size);
    const hue = ((tile.x * 37 + tile.y * 17) % 360);
    gradient.addColorStop(0, `hsl(${hue}, 60%, 75%)`);
    gradient.addColorStop(1, `hsl(${(hue + 180) % 360}, 60%, 65%)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(0,0,0,0.15)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= size; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`(${tile.x}, ${tile.y})`, 10, 24);

    Promise.resolve().then(() => {
      const tex = this.cache.get(key);
      if (!tex) return; // evicted
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        canvas
      );
      this.notify && this.notify();
    });
  }
  renderTile(gl: WebGLRenderingContext, tile: Tile, view: ViewState): void {
    const key = this.tileKey(tile, view);
    const tex = this.ensureTexture(gl, key, tile, view);

    // Bind texture
    gl.bindTexture(gl.TEXTURE_2D, tex);

    const x0 = tile.x * tile.size;
    const y0 = tile.y * tile.size;
    const corners = [
      { x: x0, y: y0 },
      { x: x0 + tile.size, y: y0 },
      { x: x0 + tile.size, y: y0 + tile.size },
      { x: x0, y: y0 + tile.size },
    ];

    const s = view.canvasSize;
    const toClip = (sx: number, sy: number) => {
      const cx = (sx / s.width) * 2 - 1;
      const cy = 1 - (sy / s.height) * 2;
      return { x: cx, y: cy };
    };
    const toClipFromWorld = (wx: number, wy: number) => {
      const sx = (wx - view.center.x) * view.zoom + s.width / 2;
      const sy = (wy - view.center.y) * view.zoom + s.height / 2;
      return toClip(sx, sy);
    };

    const p0 = toClipFromWorld(corners[0].x, corners[0].y);
    const p1 = toClipFromWorld(corners[1].x, corners[1].y);
    const p2 = toClipFromWorld(corners[2].x, corners[2].y);
    const p3 = toClipFromWorld(corners[3].x, corners[3].y);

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

    // upload attributes
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  endRender(gl: WebGLRenderingContext, view: ViewState): void {
    // no-op for now
  }

  destroy(): void {
    this.controllers.forEach((c) => c.abort());
    this.controllers.clear();
    this.pending = [];
    this.loadingSet.clear();
    const gl = this.lastGl;
    this.cache.clear((t) => { gl?.deleteTexture(t); });
  }
}