// The little of WebGL 2 the renderer needs: programs, textures, render targets and instanced meshes. Everything made here is
// made again by itself when the browser takes the graphics context away and gives it back.
import type { Shape } from './geom';

export let gl: WebGL2RenderingContext;

interface Resource {
  make(): void;
}
const live = new Set<Resource>();
const keep = (r: Resource) => {
  live.add(r);
  r.make();
};
let lost = false;
export const ready = () => !lost;

export function openGL(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('webgl2', {
    antialias: false,
    // Every pixel drawn is opaque. Asking for an opaque canvas only adds a pass on Metal.
    alpha: true,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: !!globalThis.__SHOT,
  });
  if (!c || (!c.getExtension('EXT_color_buffer_float') && !c.getExtension('EXT_color_buffer_half_float')))
    throw Error('This game needs WebGL 2 with float render targets.');
  gl = c;
  gl.depthFunc(gl.LEQUAL);
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    lost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    gl.depthFunc(gl.LEQUAL);
    for (const r of live) r.make();
    lost = false;
  });
}

// ---------- textures and targets ----------
type Format = 'R8' | 'RGBA8' | 'R16F' | 'RG16F' | 'RGBA16F';
export class Texture {
  t!: WebGLTexture;
  /** Set after changing data, to send it again. */
  stale = true;
  constructor(
    public w: number,
    public h: number,
    private f: Format,
    public data: Uint8Array | null = null,
    private linear = false,
    private wrap = false,
  ) {
    keep(this);
  }
  make() {
    this.t = gl.createTexture();
    const T = gl.TEXTURE_2D,
      soft = this.linear ? gl.LINEAR : gl.NEAREST,
      edge = this.wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.bindTexture(T, this.t);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, soft);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, soft);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, edge);
    gl.texParameteri(T, gl.TEXTURE_WRAP_T, edge);
    this.size(this.w, this.h);
  }
  size(w: number, h: number) {
    this.w = w;
    this.h = h;
    const [c, t] = this.kind();
    gl.bindTexture(gl.TEXTURE_2D, this.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl[this.f], w, h, 0, c, t, null);
    this.stale = !!this.data;
  }
  bind(unit: number) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.t);
    if (!this.stale) return;
    this.stale = false;
    this.rows(0, this.h);
  }
  /** Send some rows of data again. */
  rows(y: number, n: number) {
    const [c, t] = this.kind();
    gl.bindTexture(gl.TEXTURE_2D, this.t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, this.w, n, c, t, this.data!, (y * this.data!.length) / this.h);
  }
  private kind(): [number, number] {
    const f = this.f;
    return [
      f[1] === 'G' ? (f[2] === 'B' ? gl.RGBA : gl.RG) : gl.RED,
      f.endsWith('F') ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    ];
  }
}
export class Target {
  t: Texture[];
  private f!: WebGLFramebuffer;
  private d?: WebGLRenderbuffer;
  constructor(
    public w: number,
    public h: number,
    formats: Format[],
    private depth = false,
    linear = false,
  ) {
    this.t = formats.map(f => new Texture(w, h, f, null, linear));
    keep(this);
  }
  make() {
    this.f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.f);
    const at = this.t.map((t, i) => {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t.t, 0);
      return gl.COLOR_ATTACHMENT0 + i;
    });
    gl.drawBuffers(at);
    if (this.depth) {
      this.d = gl.createRenderbuffer();
      this.deep();
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.d);
    }
  }
  private deep() {
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.d!);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.w, this.h);
  }
  size(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    for (const t of this.t) t.size(w, h);
    if (this.depth) this.deep();
  }
  /** Draw here from now on. */
  use() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.f);
    gl.viewport(0, 0, this.w, this.h);
  }
  /** The depth was only needed while drawing. */
  done() {
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
  }
}

// ---------- programs ----------
export interface Uniform<V = number | ArrayLike<number> | Texture | null> {
  value: V;
}
export type Uniforms = Record<string, Uniform>;
/** The names a mesh gives its numbers, and how many each has. Their order is their place in the shader. */
export type Layout = readonly (readonly [name: string, size: number])[];
export class Program {
  private p!: WebGLProgram;
  private set!: (() => void)[];
  constructor(
    private vs: string,
    private fs: string,
    private u: Uniforms,
    private layout: Layout = [],
  ) {
    keep(this);
  }
  make() {
    const p = (this.p = gl.createProgram()),
      sh = [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER].map((k, i) => {
        const s = gl.createShader(k)!;
        gl.shaderSource(s, '#version 300 es\n' + (i ? this.fs : this.vs));
        gl.compileShader(s);
        gl.attachShader(p, s);
        return s;
      });
    this.layout.forEach(([n], i) => gl.bindAttribLocation(p, i, n));
    gl.linkProgram(p);
    this.set = [];
    // The link is waited for on first use, so the browser can work on every program at once.
    this.link = () => {
      this.link = undefined;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
        throw Error(sh.map(s => gl.getShaderInfoLog(s)).join() + gl.getProgramInfoLog(p));
      this.wire();
    };
  }
  private link?: () => void;
  private wire() {
    const p = this.p;
    let unit = 0;
    gl.useProgram(p);
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--; ) {
      const { name, type } = gl.getActiveUniform(p, i)!,
        at = gl.getUniformLocation(p, name),
        u = this.u[name.replace('[0]', '')] as Uniform<any>;
      if (type === gl.SAMPLER_2D) {
        const n = unit++;
        gl.uniform1i(at, n);
        this.set.push(() => (u.value as Texture).bind(n));
      } else {
        const f = (
          {
            [gl.FLOAT]: 'uniform1f',
            [gl.INT]: 'uniform1i',
            [gl.INT_VEC2]: 'uniform2iv',
            [gl.FLOAT_VEC2]: 'uniform2fv',
            [gl.FLOAT_VEC3]: 'uniform3fv',
            [gl.FLOAT_VEC4]: 'uniform4fv',
          } as const
        )[type]!;
        this.set.push(() => (gl[f] as (at: WebGLUniformLocation | null, v: any) => void)(at, u.value));
      }
    }
  }
  /** Draw with this from now on, with its uniforms as they are at this moment. */
  use() {
    this.link?.();
    gl.useProgram(this.p);
    for (const f of this.set) f();
  }
}

// ---------- meshes ----------
const floats = (l: Layout) => l.reduce((a, q) => a + q[1], 0);
/** Triangles, drawn once or as many copies that each have numbers of their own. */
export class Mesh {
  n = 0;
  data: Float32Array;
  /** Numbers to a copy. */
  each: number;
  corners: number;
  private v!: WebGLVertexArrayObject;
  private b: WebGLBuffer[] = [];
  constructor(
    private shape: Shape,
    private layout: Layout,
    private copy: Layout = [],
    public max = 1,
  ) {
    this.each = floats(copy);
    this.corners = shape.index.length;
    this.data = new Float32Array(max * this.each);
    keep(this);
  }
  make() {
    this.v = gl.createVertexArray();
    gl.bindVertexArray(this.v);
    let at = 0;
    this.b = [this.layout, this.copy].map((l, i) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      if (i) gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
      else gl.bufferData(gl.ARRAY_BUFFER, this.shape.geo, gl.STATIC_DRAW);
      let o = 0;
      for (const [, n] of l) {
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, n, gl.FLOAT, false, floats(l) * 4, o * 4);
        gl.vertexAttribDivisor(at++, i);
        o += n;
      }
      return b;
    });
    const b = gl.createBuffer();
    this.b.push(b);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.shape.index, gl.STATIC_DRAW);
  }
  /** Send the first n copies. */
  send() {
    if (!this.n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.b[1]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * this.each);
  }
  draw(from = 0, corners = this.corners) {
    if (!this.n) return;
    gl.bindVertexArray(this.v);
    const w = this.shape.index.BYTES_PER_ELEMENT;
    gl.drawElementsInstanced(gl.TRIANGLES, corners, w > 2 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, from * w, this.n);
  }
  drop() {
    live.delete(this);
    gl.deleteVertexArray(this.v);
    for (const b of this.b) gl.deleteBuffer(b);
  }
}
