// WebGL2 3D 렌더러: 트랙, 지형, 구조물, F1 차, 추격 카메라, 효과. 외부 라이브러리와 이미지 없이 코드로 만든다.
(() => {
  const N1 = (globalThis.N1 = globalThis.N1 || {});
  const T = N1.track;
  const V = { ready: false, camMode: 'chase' };
  let gl = null;
  const FONT = "'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif";
  const TRACK_LOW_Y = T.segs.reduce((low, s) => Math.min(low, s.y), 0);
  const GROUND_Y = TRACK_LOW_Y - 4;

  // 수학 ------------------------------------------------------------------------------
  const mat = () => new Float32Array(16);
  function persp(o, fovy, aspect, n, f) {
    const t = 1 / Math.tan(fovy / 2);
    o.fill(0); o[0] = t / aspect; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = (2 * f * n) / (n - f);
  }
  function lookAt(o, e, c, u) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
    let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
    let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
    o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
    o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
    o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
    o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
    o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
    o[15] = 1;
    return { r: [xx, xy, xz], u: [yx, yy, yz], b: [zx, zy, zz] };
  }
  function mul(o, a, b) {
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
  }
  // 열 벡터로 모델 행렬 만들기: 로컬 x, y, z 축이 월드에서 가리키는 방향과 원점
  function frameMat(o, ax, ay, az, p) {
    o[0] = ax[0]; o[1] = ax[1]; o[2] = ax[2]; o[3] = 0;
    o[4] = ay[0]; o[5] = ay[1]; o[6] = ay[2]; o[7] = 0;
    o[8] = az[0]; o[9] = az[1]; o[10] = az[2]; o[11] = 0;
    o[12] = p[0]; o[13] = p[1]; o[14] = p[2]; o[15] = 1;
    return o;
  }
  const IDENT = frameMat(mat(), [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]);
  const hex = (h) => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  const shadeC = (c, f) => c.map((v) => Math.min(1, v * f));

  // 셰이더 -----------------------------------------------------------------------------
  const LIGHT = `
    uniform vec3 uSun; uniform vec3 uCam; uniform vec3 uFogCol; uniform float uFog; uniform vec4 uTint; uniform vec3 uEmit;
    vec3 shade(vec3 base, vec3 n, vec3 w) {
      float d = max(dot(n, uSun), 0.0);
      vec3 amb = mix(vec3(0.40, 0.34, 0.30), vec3(0.62, 0.70, 0.86), n.y * 0.5 + 0.5);
      vec3 c = base * (amb * 0.64 + vec3(1.0, 0.93, 0.80) * d * 0.80) + uEmit;
      float dist = length(w - uCam);
      float f = 1.0 - exp(-dist * dist * uFog * uFog);
      return mix(c, uFogCol, clamp(f, 0.0, 1.0));
    }`;
  const SRC = {
    litV: `#version 300 es
      layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol;
      uniform mat4 uVP; uniform mat4 uM;
      out vec3 vCol; out vec3 vNor; out vec3 vW;
      void main() { vec4 w = uM * vec4(aPos, 1.0); vW = w.xyz; vNor = mat3(uM) * aNor; vCol = aCol; gl_Position = uVP * w; }`,
    litF: `#version 300 es
      precision highp float;
      in vec3 vCol; in vec3 vNor; in vec3 vW; out vec4 o;
      ${LIGHT}
      void main() { vec3 n = normalize(vNor); if (!gl_FrontFacing) n = -n; o = vec4(shade(vCol * uTint.rgb, n, vW), uTint.a); }`,
    texV: `#version 300 es
      layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=3) in vec2 aUV;
      uniform mat4 uVP; uniform mat4 uM;
      out vec2 vUV; out vec3 vNor; out vec3 vW;
      void main() { vec4 w = uM * vec4(aPos, 1.0); vW = w.xyz; vNor = mat3(uM) * aNor; vUV = aUV; gl_Position = uVP * w; }`,
    texF: `#version 300 es
      precision highp float;
      in vec2 vUV; in vec3 vNor; in vec3 vW; out vec4 o;
      uniform sampler2D uTex; uniform float uCut; uniform float uUnlit;
      ${LIGHT}
      void main() {
        vec4 t = texture(uTex, vUV);
        if (t.a < uCut) discard;
        vec3 n = normalize(vNor); if (!gl_FrontFacing) n = -n;
        vec3 c = mix(shade(t.rgb * uTint.rgb, n, vW), t.rgb * uTint.rgb, uUnlit);
        o = vec4(c, t.a * uTint.a);
      }`,
    skyV: `#version 300 es
      layout(location=0) in vec2 aP; out vec2 vP;
      void main() { vP = aP; gl_Position = vec4(aP, 0.9999, 1.0); }`,
    skyF: `#version 300 es
      precision highp float;
      in vec2 vP; out vec4 o;
      uniform vec3 uF; uniform vec3 uR; uniform vec3 uU; uniform vec2 uHalf; uniform vec3 uSun;
      uniform vec3 uZen; uniform vec3 uHor;
      void main() {
        vec3 d = normalize(uF + vP.x * uHalf.x * uR + vP.y * uHalf.y * uU);
        float h = d.y;
        vec3 c = h > 0.0 ? mix(uHor, uZen, pow(clamp(h, 0.0, 1.0), 0.6)) : mix(uHor, vec3(0.30, 0.36, 0.28), clamp(-h * 5.0, 0.0, 1.0));
        float s = max(dot(d, uSun), 0.0);
        c += vec3(1.0, 0.78, 0.5) * pow(s, 200.0) * 1.5 + vec3(1.0, 0.62, 0.32) * pow(s, 9.0) * 0.28;
        o = vec4(c, 1.0);
      }`,
    fxV: `#version 300 es
      layout(location=0) in vec3 aPos; layout(location=3) in vec2 aUV; layout(location=4) in vec4 aC;
      uniform mat4 uVP; out vec2 vUV; out vec4 vC;
      void main() { vUV = aUV; vC = aC; gl_Position = uVP * vec4(aPos, 1.0); }`,
    fxF: `#version 300 es
      precision highp float;
      in vec2 vUV; in vec4 vC; out vec4 o;
      void main() { float r = length(vUV * 2.0 - 1.0); float a = vC.a * smoothstep(1.0, 0.25, r); if (a < 0.01) discard; o = vec4(vC.rgb, a); }`,
  };
  function program(vs, fs) {
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  // 메시 만들기 -------------------------------------------------------------------------
  class Mesh {
    constructor(textured) { this.tex = textured; this.p = []; this.n = []; this.c = []; this.uv = []; }
    tri(a, b, c, col, ua, ub, uc, normal = null) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = normal ? normal[0] : uy * vz - uz * vy;
      let ny = normal ? normal[1] : uz * vx - ux * vz;
      let nz = normal ? normal[2] : ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      for (const v of [a, b, c]) { this.p.push(v[0], v[1], v[2]); this.n.push(nx, ny, nz); }
      if (this.tex) this.uv.push(...ua, ...ub, ...uc);
      else for (let k = 0; k < 3; k++) this.c.push(col[0], col[1], col[2]);
    }
    quad(a, b, c, d, col, uv) {
      const cross = (p, q, r) => {
        const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
        const vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
        return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      };
      const n0 = cross(a, b, c), n1 = cross(a, c, d);
      let normal = [n0[0] + n1[0], n0[1] + n1[1], n0[2] + n1[2]];
      if (Math.hypot(...normal) < 1e-8) normal = n0;
      if (uv) {
        this.tri(a, b, c, null, uv[0], uv[1], uv[2], normal);
        this.tri(a, c, d, null, uv[0], uv[2], uv[3], normal);
      } else {
        this.tri(a, b, c, col, null, null, null, normal);
        this.tri(a, c, d, col, null, null, null, normal);
      }
    }
    // 두 직사각형 단면을 잇는 상자 (z 축 방향). 단면: [z, 반폭, 아래 y, 위 y]
    loft(x0, z0, hw0, ylo0, yhi0, z1, hw1, ylo1, yhi1, col, xs = 1) {
      const P = (x, y, z) => [x0 + x * xs, y, z];
      const a = [P(-hw0, ylo0, z0), P(hw0, ylo0, z0), P(hw0, yhi0, z0), P(-hw0, yhi0, z0)];
      const b = [P(-hw1, ylo1, z1), P(hw1, ylo1, z1), P(hw1, yhi1, z1), P(-hw1, yhi1, z1)];
      this.quad(a[3], a[2], b[2], b[3], col);   // 위
      this.quad(a[0], b[0], b[1], a[1], shadeC(col, 0.7));   // 아래
      this.quad(a[1], b[1], b[2], a[2], shadeC(col, 0.92)); // 오른쪽
      this.quad(a[0], a[3], b[3], b[0], shadeC(col, 0.92)); // 왼쪽
      this.quad(b[0], b[3], b[2], b[1], col);   // 앞
      this.quad(a[0], a[1], a[2], a[3], shadeC(col, 0.85)); // 뒤
    }
    box(cx, cy, cz, sx, sy, sz, col) {
      this.loft(cx, cz - sz / 2, sx / 2, cy - sy / 2, cy + sy / 2, cz + sz / 2, sx / 2, cy - sy / 2, cy + sy / 2, col);
    }
    // x 축이 굴대인 바퀴
    wheel(cx, cy, cz, r, hw, tread, side, stripe, rim) {
      const n = 18;
      for (let k = 0; k < n; k++) {
        const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
        const y0 = Math.sin(a0) * r, z0 = Math.cos(a0) * r, y1 = Math.sin(a1) * r, z1 = Math.cos(a1) * r;
        this.quad([cx - hw, cy + y0, cz + z0], [cx + hw, cy + y0, cz + z0], [cx + hw, cy + y1, cz + z1], [cx - hw, cy + y1, cz + z1], k % 2 ? tread : shadeC(tread, 1.25));
        for (const s of [-1, 1]) {
          const x = cx + s * hw;
          const rr = [r, r * 0.86, r * 0.74, r * 0.5];
          const cols = [side, stripe, rim];
          for (let ring = 0; ring < 3; ring++) {
            const ra = rr[ring], rb = rr[ring + 1];
            this.quad([x, cy + Math.sin(a0) * ra, cz + Math.cos(a0) * ra], [x, cy + Math.sin(a1) * ra, cz + Math.cos(a1) * ra],
              [x, cy + Math.sin(a1) * rb, cz + Math.cos(a1) * rb], [x, cy + Math.sin(a0) * rb, cz + Math.cos(a0) * rb], cols[ring]);
          }
          this.tri([x, cy, cz], [x, cy + Math.sin(a0) * rr[3], cz + Math.cos(a0) * rr[3]], [x, cy + Math.sin(a1) * rr[3], cz + Math.cos(a1) * rr[3]], shadeC(rim, 0.8));
        }
      }
    }
    upload() {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = (loc, data, size) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      buf(0, this.p, 3);
      buf(1, this.n, 3);
      if (this.tex) buf(3, this.uv, 2); else buf(2, this.c, 3);
      gl.bindVertexArray(null);
      const out = { vao, count: this.p.length / 3, tex: this.tex };
      this.p = this.n = this.c = this.uv = null;
      return out;
    }
  }

  // 텍스처 -----------------------------------------------------------------------------
  function texture(canvas, repeat = false) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  }
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // 글자 표지판을 한 장에 모은다 (선반 방식 배치)
  function makeAtlas() {
    const S = 2048;
    const c = canvasOf(S, S), ctx = c.getContext('2d');
    let x = 0, y = 0, rowH = 0;
    const map = new Map();
    const fitText = (text, w, h, weight, color) => {
      let size = Math.round(h * 0.62);
      ctx.font = `${weight} italic ${size}px ${FONT}`;
      while (ctx.measureText(text).width > w * 0.9 && size > 8) { size -= 2; ctx.font = `${weight} italic ${size}px ${FONT}`; }
      ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 2);
    };
    function add(key, w, h, draw) {
      if (map.has(key)) return map.get(key);
      if (x + w > S) { x = 0; y += rowH + 4; rowH = 0; }
      ctx.save(); ctx.translate(x, y); draw(w, h); ctx.restore();
      const uv = { u0: (x + 1) / S, v0: (y + 1) / S, u1: (x + w - 1) / S, v1: (y + h - 1) / S };
      map.set(key, uv);
      x += w + 4; rowH = Math.max(rowH, h);
      return uv;
    }
    const board = (key, text, w, h, bg, fg, border) => add(key, w, h, (ww, hh) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, ww, hh);
      if (border) { ctx.strokeStyle = border; ctx.lineWidth = Math.max(4, hh * 0.06); ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, ww - ctx.lineWidth, hh - ctx.lineWidth); }
      ctx.translate(ww / 2, hh / 2);
      fitText(text, ww, hh, 900, fg);
    });
    return { c, add, board, map, tex: null };
  }
  function crowdTexture() {
    const c = canvasOf(512, 256), ctx = c.getContext('2d');
    ctx.fillStyle = '#4b5563'; ctx.fillRect(0, 0, 512, 256);
    const fans = ['#fd5b0b', '#f6f2ea', '#e8212b', '#1e5bff', '#ffd23f', '#22c55e', '#8b5cf6', '#ec4899', '#1a1a1a', '#fd5b0b'];
    for (let row = 0; row < 16; row++) {
      ctx.fillStyle = row % 2 ? '#3f4652' : '#4a525f'; ctx.fillRect(0, row * 16, 512, 16);
      for (let x = 4 + (row % 2) * 4; x < 512; x += 8) {
        ctx.fillStyle = fans[Math.floor(Math.random() * fans.length)];
        ctx.beginPath(); ctx.arc(x, row * 16 + 7, 3.4, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(x - 3, row * 16 + 10, 6, 5);
      }
    }
    return c;
  }
  function treeTexture() {
    const c = canvasOf(512, 512), ctx = c.getContext('2d');
    // 왼쪽: 활엽수, 오른쪽: 침엽수
    ctx.fillStyle = '#5b3b22'; ctx.fillRect(118, 300, 20, 212);
    for (const [bx, by, br] of [[128, 170, 92], [80, 230, 70], [176, 228, 72], [128, 250, 80], [104, 110, 60], [154, 112, 58]]) {
      const g = ctx.createRadialGradient(bx - 24, by - 26, 8, bx, by, br);
      g.addColorStop(0, '#6cbc55'); g.addColorStop(1, '#1d5524');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#4d321d'; ctx.fillRect(376, 400, 16, 112);
    for (let k = 0; k < 5; k++) {
      const y = 40 + k * 76, w = 70 + k * 36;
      ctx.fillStyle = k % 2 ? '#1f5e2e' : '#2b7139';
      ctx.beginPath(); ctx.moveTo(384, y); ctx.lineTo(384 + w / 2, y + 120); ctx.lineTo(384 - w / 2, y + 120); ctx.closePath(); ctx.fill();
    }
    return c;
  }
  function ringTexture(kind) {
    const c = canvasOf(2048, 256), ctx = c.getContext('2d');
    if (kind === 'mountain') {
      const ridge = (base, amp, col, seed) => {
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, 256);
        for (let x = 0; x <= 2048; x += 8) {
          const t = (x / 2048) * Math.PI * 2;
          ctx.lineTo(x, base - amp * (0.5 + 0.3 * Math.sin(t * 3 + seed) + 0.15 * Math.sin(t * 7 + seed * 2) + 0.07 * Math.sin(t * 19 + seed)));
        }
        ctx.lineTo(2048, 256); ctx.closePath(); ctx.fill();
      };
      ridge(200, 170, '#7f8fb2', 1.3);
      ridge(236, 120, '#64739a', 4.1);
    } else {
      let x = 0;
      while (x < 2048) {
        const w = 26 + Math.random() * 60, hgt = 50 + Math.random() * 150;
        ctx.fillStyle = Math.random() < 0.5 ? '#2c3657' : '#263050';
        ctx.fillRect(x, 256 - hgt, w, hgt);
        ctx.fillStyle = 'rgba(255,196,120,0.8)';
        for (let wy = 256 - hgt + 8; wy < 250; wy += 11) for (let wx = x + 5; wx < x + w - 5; wx += 9) if (Math.random() < 0.2) ctx.fillRect(wx, wy, 4, 5);
        x += w + 3;
      }
      const tx = 760;   // 남산타워 같은 전망탑
      ctx.fillStyle = '#1f2846';
      ctx.beginPath(); ctx.moveTo(tx - 30, 256); ctx.lineTo(tx - 7, 120); ctx.lineTo(tx + 7, 120); ctx.lineTo(tx + 30, 256); ctx.fill();
      ctx.fillRect(tx - 22, 92, 44, 26); ctx.fillRect(tx - 3, 6, 6, 90);
      ctx.fillStyle = '#ff5a4f'; ctx.fillRect(tx - 4, 6, 8, 6);
    }
    return c;
  }

  // 월드 -----------------------------------------------------------------------------
  const C = {
    road: [hex('#3c3f46'), hex('#393c43')], edge: hex('#e8e8e8'), kerbR: hex('#d6262c'), kerbW: hex('#f2f2f2'),
    grass: [hex('#4a9640'), hex('#438c3b')], runoff: [hex('#2a4f86'), hex('#24497d')], runoffRed: hex('#b8262c'),
    wall: hex('#c9ced6'), wallTop: hex('#fd5b0b'), tyreR: hex('#c8242a'), tyreW: hex('#eeeeee'), ground: hex('#3f8638'),
    pitLane: hex('#4a4d55'), apron: hex('#8f949c'), pitWall: hex('#e3e6ea'), garage: hex('#cfd4dc'), stand: hex('#6b7280'),
    post: hex('#2b2f36'), dark: hex('#141414'), roof: hex('#eef0f3'),
  };
  function buildWorld() {
    const lit = new Mesh(false);
    const segs = T.segs, N = T.N, W = T.W;
    const P = (s, lat, dy = 0) => [s.x + s.rx * lat, s.y + dy, s.z + s.rz * lat];
    const strip = (a, b, l0, l1, dy, col) => lit.quad(P(a, l0, dy), P(a, l1, dy), P(b, l1, dy), P(b, l0, dy), col);
    for (let i = 0; i < N; i++) {
      const a = segs[i], b = segs[T.wrap(i + 1)];
      const st = Math.floor(i / 2) % 2;
      strip(a, b, -W, W, 0, C.road[Math.floor(i / 4) % 2]);
      if (a.kerb) {
        const kc = st ? C.kerbR : C.kerbW;
        strip(a, b, W, W + T.KERB, 0.03, kc);
        strip(a, b, -W - T.KERB, -W, 0.03, kc);
      } else {
        strip(a, b, W - 0.25, W - 0.05, 0.01, C.edge);
        strip(a, b, -W + 0.05, -W + 0.25, 0.01, C.edge);
      }
      const outer = a.runoff ? C.runoff[Math.floor(i / 6) % 2] : C.grass[Math.floor(i / 6) % 2];
      const rightEnd = a.pit ? T.PIT_WALL - 0.3 : T.WALL;
      // Kerb 가 없는 구간도 도로와 바깥 지면 사이를 반드시 채운다.
      // 기존에는 양쪽에 KERB 폭만큼 빈 띠가 남아 아래 하늘이 보였다.
      const shoulder = a.kerb ? W + T.KERB - 0.06 : W - 0.02;
      strip(a, b, shoulder, rightEnd, -0.01, outer);
      strip(a, b, -T.WALL, -shoulder, -0.01, outer);
      // 방호벽: 코너는 타이어 벽, 직선은 콘크리트
      const wallCol = a.runoff ? (st ? C.tyreR : C.tyreW) : C.wall;
      const wall = (lat, h) => {
        lit.quad(P(a, lat, 0), P(b, lat, 0), P(b, lat, h), P(a, lat, h), wallCol);
        lit.quad(P(a, lat, h), P(b, lat, h), P(b, lat + Math.sign(lat) * 0.4, h), P(a, lat + Math.sign(lat) * 0.4, h), a.runoff ? wallCol : C.wallTop);
      };
      wall(-T.WALL, 1.1);
      if (!a.pit) wall(T.WALL, 1.1);
      // 벽 밖 둔덕: 땅 높이까지 내려간다
      const bank = (lat0, lat1) => lit.quad(P(a, lat0, 0), P(b, lat0, 0), [b.x + b.rx * lat1, GROUND_Y, b.z + b.rz * lat1], [a.x + a.rx * lat1, GROUND_Y, a.z + a.rz * lat1], C.grass[(Math.floor(i / 10) + 1) % 2]);
      bank(-T.WALL - 0.4, -T.WALL - 46);
      if (!a.pit) bank(T.WALL + 0.4, T.WALL + 46);
      else {
        // 피트 월, 피트 레인, 앞마당
        lit.quad(P(a, T.PIT_WALL - 0.3, 0), P(b, T.PIT_WALL - 0.3, 0), P(b, T.PIT_WALL - 0.3, 1.0), P(a, T.PIT_WALL - 0.3, 1.0), C.pitWall);
        lit.quad(P(a, T.PIT_WALL - 0.3, 1.0), P(b, T.PIT_WALL - 0.3, 1.0), P(b, T.PIT_WALL + 0.3, 1.0), P(a, T.PIT_WALL + 0.3, 1.0), C.wallTop);
        lit.quad(P(a, T.PIT_WALL + 0.3, 1.0), P(b, T.PIT_WALL + 0.3, 1.0), P(b, T.PIT_WALL + 0.3, 0), P(a, T.PIT_WALL + 0.3, 0), C.pitWall);
        strip(a, b, T.PIT_WALL + 0.3, T.PIT_OUT, 0, C.pitLane);
        strip(a, b, T.PIT_OUT - 0.25, T.PIT_OUT, 0.01, C.edge);
        strip(a, b, T.PIT_OUT, 17.2, 0, C.apron);
        bank(27, 70);
        strip(a, b, 17.2, 27, -0.01, C.apron);
      }
      // 도색: 출발선, 그리드, DRS 선
      if (i === 0) {
        for (let c = 0; c < 14; c++) {
          for (let r = 0; r < 2; r++) {
            const l0 = -W + (c / 14) * 2 * W, l1 = -W + ((c + 1) / 14) * 2 * W;
            const s0 = { x: a.x + (b.x - a.x) * (r / 2), y: a.y, z: a.z + (b.z - a.z) * (r / 2), rx: a.rx, rz: a.rz };
            const s1 = { x: a.x + (b.x - a.x) * ((r + 1) / 2), y: a.y, z: a.z + (b.z - a.z) * ((r + 1) / 2), rx: a.rx, rz: a.rz };
            lit.quad(P(s0, l0, 0.02), P(s0, l1, 0.02), P(s1, l1, 0.02), P(s1, l0, 0.02), (c + r) % 2 ? C.dark : C.edge);
          }
        }
      }
      if (T.drs.some((d) => d.from === i)) strip(a, b, -W, W, 0.02, C.edge);
    }
    for (let k = 1; k <= 10; k++) {
      const a = segs[T.gridSeg(k)], b = segs[T.wrap(T.gridSeg(k) + 1)];
      const x = T.gridX(k);
      strip(a, b, x - 1.3, x + 1.3, 0.02, C.edge);
    }
    // 땅
    const cx = T.minimap.minX + T.minimap.w / 2, cz = T.minimap.minY + T.minimap.h / 2, R = 6800;
    // 위에서 보이는 면의 법선이 +Y 가 되도록 감는다.
    lit.quad([cx - R, GROUND_Y, cz - R], [cx - R, GROUND_Y, cz + R], [cx + R, GROUND_Y, cz + R], [cx + R, GROUND_Y, cz - R], C.ground);
    return { lit, cx, cz };
  }

  // 구조물: 로컬 좌표계(오른쪽 x, 위 y, 앞 z)를 트랙 방향에 맞춰 놓는다
  function placer(o) {
    const s = T.segs[o.i];
    const base = [s.x + s.rx * o.lat, s.y, s.z + s.rz * o.lat];
    const r = [s.rx, 0, s.rz], f = [s.fx, 0, s.fz];
    return (x, y, z) => [base[0] + r[0] * x + f[0] * z, base[1] + y, base[2] + r[2] * x + f[2] * z];
  }
  function buildObjects(atlas, teams) {
    const lit = new Mesh(false), signs = new Mesh(true), crowd = new Mesh(true), trees = new Mesh(true);
    const box = (L, cx, cy, cz, sx, sy, sz, col) => {
      const c = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]
        .map(([a, b, d]) => L(cx + (a * sx) / 2, cy + (b * sy) / 2, cz + (d * sz) / 2));
      lit.quad(c[3], c[2], c[6], c[7], col); lit.quad(c[0], c[4], c[5], c[1], shadeC(col, 0.6));
      lit.quad(c[0], c[3], c[7], c[4], shadeC(col, 0.85)); lit.quad(c[1], c[5], c[6], c[2], shadeC(col, 0.85));
      lit.quad(c[0], c[1], c[2], c[3], shadeC(col, 0.92)); lit.quad(c[4], c[7], c[6], c[5], shadeC(col, 0.92));
    };
    // 글자 판: 앞(트랙 진행 반대 방향)에서 보이게
    const sign = (L, uv, cx, cy, cz, w, h, both = true) => {
      const q = [L(cx - w / 2, cy - h / 2, cz), L(cx + w / 2, cy - h / 2, cz), L(cx + w / 2, cy + h / 2, cz), L(cx - w / 2, cy + h / 2, cz)];
      // 진행 방향에서 다가오는 차가 보게: 오른쪽이 x+ 인 판을 -z 쪽에서 본다
      const UV = [[uv.u0, uv.v1], [uv.u1, uv.v1], [uv.u1, uv.v0], [uv.u0, uv.v0]];
      signs.quad(q[0], q[1], q[2], q[3], null, UV);
      if (both) {   // 뒤에서 보는 면은 좌우가 반대
        const k = 0.06;
        signs.quad(L(cx + w / 2, cy - h / 2, cz + k), L(cx - w / 2, cy - h / 2, cz + k), L(cx - w / 2, cy + h / 2, cz + k), L(cx + w / 2, cy + h / 2, cz + k), null, UV);
      }
    };
    const teamName = (id) => (teams[id] && teams[id].name) || 'TEAM';
    const teamCol = (id) => hex((teams[id] && teams[id].color) || '#888888');
    for (const o of T.objects) {
      const L = placer(o);
      if (o.type === 'stand') {
        box(L, -6, 1.5, 0, 14, 3, 36, C.stand);
        // 계단식 좌석 (관중 텍스처)
        // 계단식 좌석: 트랙 쪽이 낮고 뒤로 갈수록 높다
        crowd.quad(L(0, 3, -18), L(0, 3, 18), L(-12, 12, 18), L(-12, 12, -18), null, [[0, 1], [3, 1], [3, 0], [0, 0]]);
        box(L, -6, 15.5, 0, 16, 0.6, 38, C.roof);
        for (const z of [-17, 0, 17]) box(L, -12.5, 9, z, 0.5, 12, 0.5, C.post);
        const uv = atlas.board('standOwaspSeoul', 'OWASP SEOUL · N1TRO GRAND PRIX', 1024, 96, '#071c2c', '#ffffff', '#0079c2');
        signs.quad(L(1.1, 14.4, -17), L(1.1, 14.4, 17), L(1.1, 16.4, 17), L(1.1, 16.4, -17), null,
          [[uv.u0, uv.v1], [uv.u1, uv.v1], [uv.u1, uv.v0], [uv.u0, uv.v0]]);
      } else if (o.type === 'garage') {
        const col = teamCol(o.team);
        box(L, 4.5, 3, 0, 9, 6, 8.6, C.garage);
        box(L, 0.2, 6.2, 0, 1, 0.8, 8.6, col);
        // 차고 입구 (어두운 안쪽)
        lit.quad(L(-0.05, 0, -3.6), L(-0.05, 0, 3.6), L(-0.05, 4.4, 3.6), L(-0.05, 4.4, -3.6), C.dark);
        const uv = atlas.board('garage' + o.team, teamName(o.team), 256, 64, '#111111', '#ffffff', null);
        signs.quad(L(-0.32, 5.0, -3.6), L(-0.32, 5.0, 3.6), L(-0.32, 6.4, 3.6), L(-0.32, 6.4, -3.6), null,
          [[uv.u1, uv.v1], [uv.u0, uv.v1], [uv.u0, uv.v0], [uv.u1, uv.v0]]);
      } else if (o.type === 'gantry' || o.type === 'bridge') {
        const span = T.W + 3;
        for (const s of [-1, 1]) box(L, s * span, 3.6, 0, 0.6, 7.2, 0.6, C.post);
        if (o.type === 'gantry') {
          box(L, 0, 7.4, 0, span * 2 + 1, 0.9, 0.7, C.dark);
          const uv = atlas.board('gantry', 'N1TRO', 256, 64, '#111111', '#fd5b0b', null);
          sign(L, uv, -span + 2.2, 7.4, -0.37, 3.6, 0.8, false);
        } else {
          const owasp = o.text.includes('OWASP SEOUL');
          const bg = owasp ? '#071c2c' : '#fd5b0b', fg = owasp ? '#ffffff' : '#111111';
          box(L, 0, 7.6, 0, span * 2 + 1, 1.8, 0.5, hex(bg));
          const uv = atlas.board('bridge' + o.text, o.text, 1024, 96, bg, fg, owasp ? '#0079c2' : null);
          sign(L, uv, 0, 7.6, -0.27, span * 2, 1.6, true);
        }
      } else if (o.type === 'billboard') {
        box(L, -4, 2, 0, 0.3, 4, 0.3, C.post); box(L, 4, 2, 0, 0.3, 4, 0.3, C.post);
        box(L, 0, 5.6, 0.1, 11.4, 3.6, 0.2, C.dark);
        const owasp = o.text === 'OWASP SEOUL';
        const bg = owasp ? '#071c2c' : '#111111';
        const fg = owasp ? '#ffffff' : o.text.includes('N1TRO') ? '#fd5b0b' : '#f6f2ea';
        const uv = atlas.board('ad' + o.text, o.text, 512, 160, bg, fg, owasp ? '#0079c2' : '#fd5b0b');
        sign(L, uv, 0, 5.6, -0.02, 11, 3.3, false);
      } else if (o.type === 'board' || o.type === 'drsboard' || o.type === 'sign') {
        const w = o.type === 'board' ? 1.1 : 2.6, h = o.type === 'board' ? 1.5 : 1.3;
        box(L, 0, 1.0, 0.05, 0.14, 2, 0.14, C.post);
        const bg = o.type === 'board' ? '#f8fafc' : o.type === 'drsboard' ? '#0b0b0b' : '#1d4ed8';
        const fg = o.type === 'board' ? '#111111' : o.text === 'DRS' ? '#3ddc84' : '#ffffff';
        const uv = atlas.board(o.type + o.text, o.text, o.type === 'board' ? 96 : 256, o.type === 'board' ? 128 : 128, bg, fg, o.type === 'board' ? '#1e3a8a' : null);
        sign(L, uv, 0, 2.4, 0, w, h, true);
      } else if (o.type === 'tree' || o.type === 'pine') {
        const sc = o.scale || 1;
        const w = (o.type === 'tree' ? 8 : 5.5) * sc, hgt = (o.type === 'tree' ? 10 : 12) * sc;
        const u0 = o.type === 'tree' ? 0 : 0.5, u1 = u0 + 0.5;
        const base = placer(o)(0, 0, 0);
        for (const ang of [0, Math.PI / 2]) {
          const dx = Math.cos(ang + o.i) * w / 2, dz = Math.sin(ang + o.i) * w / 2;
          const yb = GROUND_Y + Math.max(0, base[1] - GROUND_Y) * 0.15;
          trees.quad([base[0] - dx, yb, base[2] - dz], [base[0] + dx, yb, base[2] + dz], [base[0] + dx, yb + hgt, base[2] + dz], [base[0] - dx, yb + hgt, base[2] - dz], null,
            [[u0, 1], [u1, 1], [u1, 0], [u0, 0]]);
        }
      }
    }
    return { lit, signs, crowd, trees };
  }

  // 먼 배경 고리 (산, 도시)
  function ring(radius, y0, y1, arc0, arc1, cx, cz, uRepeat) {
    const m = new Mesh(true);
    const n = 64;
    for (let k = 0; k < n; k++) {
      const a0 = arc0 + ((arc1 - arc0) * k) / n, a1 = arc0 + ((arc1 - arc0) * (k + 1)) / n;
      const p0 = [cx + Math.cos(a0) * radius, y0, cz + Math.sin(a0) * radius], p1 = [cx + Math.cos(a1) * radius, y0, cz + Math.sin(a1) * radius];
      const u0 = (k / n) * uRepeat, u1 = ((k + 1) / n) * uRepeat;
      m.quad(p0, p1, [p1[0], y1, p1[2]], [p0[0], y1, p0[2]], null, [[u0, 1], [u1, 1], [u1, 0], [u0, 0]]);
    }
    return m;
  }

  // 차 ------------------------------------------------------------------------------
  // 로컬: x 오른쪽, y 위, z 앞. 대칭이라 그릴 때 x 를 뒤집어도 모양은 같다.
  function buildCar(col, acc) {
    const m = new Mesh(false);
    const L = hex(col), A = hex(acc), K = hex('#161616'), D = shadeC(L, 0.72);
    m.loft(0, -2.3, 0.86, 0.03, 0.09, 1.5, 0.74, 0.03, 0.09, K);            // 바닥
    m.loft(0, 0.6, 0.32, 0.18, 0.62, 2.55, 0.1, 0.16, 0.3, L);              // 노즈
    m.loft(0, -0.7, 0.4, 0.14, 0.7, 0.6, 0.34, 0.15, 0.64, L);              // 콕핏
    m.box(0, 0.71, -0.05, 0.3, 0.06, 0.7, K);                               // 콕핏 구멍
    m.box(0, 0.8, -0.12, 0.25, 0.25, 0.3, A);                               // 헬멧
    m.box(0, 0.8, 0.01, 0.2, 0.06, 0.05, K);                                // 바이저
    m.loft(0, 0.15, 0.03, 0.62, 0.68, 0.5, 0.03, 0.62, 0.66, K);            // 헤일로 기둥
    for (const s of [-1, 1]) m.loft(s * 0.27, -0.35, 0.03, 0.84, 0.89, 0.3, 0.03, 0.84, 0.89, K);
    m.box(0, 0.87, 0.3, 0.58, 0.04, 0.06, K);
    for (const s of [-1, 1]) {
      m.loft(s * 0.6, -1.2, 0.22, 0.12, 0.58, 0.55, 0.22, 0.12, 0.6, L);    // 사이드포드
      m.loft(s * 0.47, -1.75, 0.09, 0.12, 0.3, -1.2, 0.22, 0.12, 0.58, D);
      m.box(s * 0.45, 0.66, 0.42, 0.14, 0.06, 0.06, L);                     // 미러
      m.box(s * 0.5, 0.36, 1.75, 0.5, 0.03, 0.06, K);                       // 서스펜션
      m.box(s * 0.5, 0.33, -1.85, 0.48, 0.03, 0.06, K);
      m.box(s * 0.95, 0.19, 2.55, 0.03, 0.24, 0.5, A);                      // 앞날개 끝판
      m.box(s * 0.53, 0.62, -2.13, 0.03, 0.72, 0.56, A);                    // 뒷날개 끝판
    }
    m.loft(0, -2.05, 0.14, 0.3, 0.55, -0.6, 0.34, 0.3, 0.98, D);            // 엔진 커버
    m.box(0, 0.99, -0.45, 0.24, 0.16, 0.3, K);                              // 에어박스
    m.box(0, 0.76, -1.3, 0.02, 0.4, 1.3, A);                                // 샤크핀
    m.box(0, 0.1, 2.58, 1.9, 0.05, 0.42, K);                                // 앞날개
    m.box(0, 0.16, 2.46, 1.8, 0.04, 0.24, A);
    m.box(0, 0.75, -2.12, 1.02, 0.05, 0.32, K);                             // 뒷날개 메인
    m.box(0, 0.41, -2.22, 0.7, 0.04, 0.2, K);                               // 빔 윙
    m.loft(0, -2.36, 0.62, 0.04, 0.22, -1.9, 0.62, 0.04, 0.08, K);          // 디퓨저
    m.box(0, 0.32, -2.37, 0.14, 0.07, 0.04, hex('#4a0909'));                // 레인 라이트
    return m.upload();
  }
  function buildFlap(col) {
    const m = new Mesh(false);
    m.box(0, 0, -0.11, 1.02, 0.05, 0.24, hex(col));   // 회전 축에서 뒤로 뻗는 플랩
    return m.upload();
  }
  function buildWheel(compound) {
    const m = new Mesh(false);
    const stripe = hex({ soft: '#ff3b30', medium: '#ffd23f', hard: '#f2f2f2' }[compound] || '#ffd23f');
    m.wheel(0, 0, 0, 0.36, 0.17, hex('#151515'), hex('#202020'), stripe, hex('#3a3d42'));
    return m.upload();
  }
  function buildCrew() {
    const m = new Mesh(false);
    m.box(-0.1, 0.42, 0, 0.14, 0.84, 0.22, hex('#141414'));
    m.box(0.1, 0.42, 0, 0.14, 0.84, 0.22, hex('#141414'));
    m.box(0, 1.15, 0, 0.5, 0.65, 0.3, hex('#fd5b0b'));
    m.box(0, 1.62, 0, 0.27, 0.27, 0.28, hex('#f2f2f2'));
    m.box(0, 1.62, 0.13, 0.22, 0.08, 0.04, hex('#141414'));
    return m.upload();
  }
  function buildUnitBox() {
    const m = new Mesh(false);
    m.box(0, 0, 0, 1, 1, 1, [1, 1, 1]);
    return m.upload();
  }
  function buildShadow() {
    const m = new Mesh(false);
    m.quad([-1.1, 0, -2.6], [1.1, 0, -2.6], [1.1, 0, 2.6], [-1.1, 0, 2.6], [0, 0, 0]);
    return m.upload();
  }

  // 효과 버퍼 --------------------------------------------------------------------------
  const FX_MAX = 1400;
  const fx = { data: new Float32Array(FX_MAX * 6 * 9), count: 0, vao: null, buf: null };
  function fxInit() {
    fx.vao = gl.createVertexArray();
    gl.bindVertexArray(fx.vao);
    fx.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fx.buf);
    gl.bufferData(gl.ARRAY_BUFFER, fx.data.byteLength, gl.DYNAMIC_DRAW);
    const stride = 9 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, stride, 20);
    gl.bindVertexArray(null);
  }
  function fxQuad(p0, p1, p2, p3, c) {
    if (fx.count >= FX_MAX) return;
    const d = fx.data;
    let o = fx.count * 54;
    const put = (p, u, v) => { d[o++] = p[0]; d[o++] = p[1]; d[o++] = p[2]; d[o++] = u; d[o++] = v; d[o++] = c[0]; d[o++] = c[1]; d[o++] = c[2]; d[o++] = c[3]; };
    put(p0, 0, 0); put(p1, 1, 0); put(p2, 1, 1); put(p0, 0, 0); put(p2, 1, 1); put(p3, 0, 1);
    fx.count++;
  }

  // 상태 ------------------------------------------------------------------------------
  const S = {
    vp: mat(), view: mat(), proj: mat(), m: mat(), cam: { th: 0, x: 0, y: 3, z: 0, fov: 64, init: false }, t: 0,
    particles: [], skids: [], lastSkid: null, cars: new Map(), wheels: {}, flaps: new Map(),
  };

  V.init = (canvas) => {
    gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return false;
    V.canvas = canvas;
    V.prog = { lit: program(SRC.litV, SRC.litF), tex: program(SRC.texV, SRC.texF), sky: program(SRC.skyV, SRC.skyF), fx: program(SRC.fxV, SRC.fxF) };
    const sky = gl.createVertexArray();
    gl.bindVertexArray(sky);
    const sb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    V.skyVao = sky;
    fxInit();
    for (const c of ['soft', 'medium', 'hard']) S.wheels[c] = buildWheel(c);
    S.crew = buildCrew();
    S.unit = buildUnitBox();
    S.shadow = buildShadow();
    V.setTeams([]);
    V.resize();
    V.ready = true;
    return true;
  };

  V.setTeams = (list) => {
    V.teams = {};
    for (const t of list) V.teams[t.team] = t;
    const world = buildWorld();
    S.center = [world.cx, world.cz];
    S.world = world.lit.upload();
    const atlas = makeAtlas();
    const obj = buildObjects(atlas, V.teams);
    S.objLit = obj.lit.upload();
    S.signs = obj.signs.upload();
    S.crowd = obj.crowd.upload();
    S.trees = obj.trees.upload();
    S.atlasTex = texture(atlas.c);
    S.crowdTex = texture(crowdTexture(), true);
    S.treeTex = texture(treeTexture());
    S.mount = ring(1700, GROUND_Y - 5, 230, 0, Math.PI * 2, world.cx, world.cz, 3).upload();
    S.city = ring(1150, GROUND_Y - 5, 95, Math.PI * 1.15, Math.PI * 1.75, world.cx, world.cz, 1).upload();
    S.mountTex = texture(ringTexture('mountain'), true);
    S.cityTex = texture(ringTexture('city'));
    S.cars.clear();
    S.flaps.clear();
    for (const t of list) {
      S.cars.set(t.team, buildCar(t.color, t.accent));
      S.flaps.set(t.team, buildFlap(t.color));
    }
  };

  V.resize = () => {
    if (!gl) return;
    const c = V.canvas;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 1.5);
    const w = Math.max(320, Math.round(c.clientWidth * dpr)), h = Math.max(200, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    V.W = w; V.H = h;
  };
  V.toggleCam = () => { V.camMode = V.camMode === 'chase' ? 'tcam' : 'chase'; return V.camMode; };

  // 그리기 ---------------------------------------------------------------------------
  const SUN = (() => { const v = [-0.45, 0.62, -0.64]; const l = Math.hypot(...v); return v.map((x) => x / l); })();
  const ZEN = [0.2, 0.4, 0.76], HOR = [0.97, 0.8, 0.64];
  function useLit(tint = [1, 1, 1, 1], emit = [0, 0, 0]) {
    const p = V.prog.lit;
    gl.useProgram(p.p);
    gl.uniformMatrix4fv(p.u.uVP, false, S.vp);
    gl.uniform3fv(p.u.uSun, SUN); gl.uniform3fv(p.u.uCam, S.eye); gl.uniform3fv(p.u.uFogCol, HOR);
    gl.uniform1f(p.u.uFog, 0.0019); gl.uniform4fv(p.u.uTint, tint); gl.uniform3fv(p.u.uEmit, emit);
    return p;
  }
  function useTex(tex, { cut = 0.5, unlit = 0, fog = 0.0019, tint = [1, 1, 1, 1] } = {}) {
    const p = V.prog.tex;
    gl.useProgram(p.p);
    gl.uniformMatrix4fv(p.u.uVP, false, S.vp);
    gl.uniform3fv(p.u.uSun, SUN); gl.uniform3fv(p.u.uCam, S.eye); gl.uniform3fv(p.u.uFogCol, HOR);
    gl.uniform1f(p.u.uFog, fog); gl.uniform4fv(p.u.uTint, tint); gl.uniform3fv(p.u.uEmit, [0, 0, 0]);
    gl.uniform1f(p.u.uCut, cut); gl.uniform1f(p.u.uUnlit, unlit);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(p.u.uTex, 0);
    return p;
  }
  function draw(mesh, prog, m = IDENT) {
    gl.uniformMatrix4fv(prog.u.uM, false, m);
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }
  const angDiff = (a, b) => ((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI;

  function carMatrix(o, x, y, z, th, pitch) {
    const fx = Math.cos(th), fz = Math.sin(th);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const f = [fx * cp, sp, fz * cp];
    const r = [-fz, 0, fx];
    const up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    // 로컬 x 는 왼쪽(-r), y 는 위, z 는 앞: 행렬식이 +1 인 회전
    return frameMat(o, [-r[0], -r[1], -r[2]], [-up[0], -up[1], -up[2]].map((v) => -v), f, [x, y, z]);
  }
  const tmpA = mat(), tmpB = mat(), tmpC = mat();
  function drawCar(c, prog, isPlayer, view) {
    const body = S.cars.get(c.team) || S.cars.values().next().value;
    if (!body) return;
    const M = carMatrix(tmpA, c.x, c.y, c.z, c.th, c.pitch || 0);
    gl.uniform4fv(prog.u.uTint, [1, 1, 1, 1]);
    draw(body, prog, M);
    // 바퀴: 앞바퀴는 조향, 모두 굴러간다
    const wheel = S.wheels[c.compound || 'hard'] || S.wheels.hard;
    const spin = c.spin || 0;
    const steer = -(c.steer || 0) * 0.35;   // 로컬 x 가 왼쪽이라 부호를 뒤집는다
    for (const [wx, wz, front] of [[0.78, 1.75, true], [-0.78, 1.75, true], [0.76, -1.85, false], [-0.76, -1.85, false]]) {
      const yaw = front ? steer : 0;
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cs = Math.cos(spin), ss = Math.sin(spin);
      // 굴림(x 축) 뒤 조향(y 축)
      frameMat(tmpB, [cy, 0, -sy], [sy * ss, cs, cy * ss], [sy * cs, -ss, cy * cs], [wx, 0.36, wz]);
      mul(tmpC, M, tmpB);
      draw(wheel, prog, tmpC);
    }
    const flap = S.flaps.get(c.team);
    if (flap) {
      const open = isPlayer && view.drsOpen ? -0.55 : 0;
      const co = Math.cos(open), so = Math.sin(open);
      frameMat(tmpB, [1, 0, 0], [0, co, so], [0, -so, co], [0, 0.86, -1.98]);
      mul(tmpC, M, tmpB);
      draw(flap, prog, tmpC);
    }
    if (c.braking) {
      gl.uniform4fv(prog.u.uTint, [0.36, 0.018, 0.012, 1]);
      gl.uniform3fv(prog.u.uEmit, [1.25, 0.055, 0.025]);
      for (const x of [-0.58, 0.58]) {
        frameMat(tmpB, [0.13, 0, 0], [0, 0.075, 0], [0, 0, 0.045], [x, 0.48, -2.22]);
        mul(tmpC, M, tmpB);
        draw(S.unit, prog, tmpC);
      }
      gl.uniform4fv(prog.u.uTint, [1, 1, 1, 1]);
      gl.uniform3fv(prog.u.uEmit, [0, 0, 0]);
    }
  }

  V.draw = (view, dt, opts = {}) => {
    if (!V.ready) return;
    S.t += dt;
    gl.viewport(0, 0, V.W, V.H);
    gl.clearColor(HOR[0], HOR[1], HOR[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    // 카메라
    let eye, target, fov = 64;
    if (opts.attract) {
      const p = T.pointAt(opts.s || 0), q = T.pointAt((opts.s || 0) + 40);
      const side = Math.sin(S.t * 0.15) * 9;
      eye = [p.x + p.rx * side, p.y + 6 + Math.sin(S.t * 0.2) * 2, p.z + p.rz * side];
      target = [q.x, q.y + 2, q.z];
    } else {
      const cam = S.cam;
      if (!cam.init || Math.abs(angDiff(view.th, cam.th)) > 2.5) { cam.th = view.th; cam.init = true; }
      cam.th += angDiff(view.th, cam.th) * Math.min(1, dt * 4.5);
      const speed = view.v || 0;
      const wantedFov = Math.min(88, 62 + speed * 0.16 + (view.drsOpen ? 3.5 : 0) + (view.boost ? 6.5 : 0));
      cam.fov += (wantedFov - cam.fov) * Math.min(1, dt * 5.5);
      fov = cam.fov;
      if (V.camMode === 'tcam') {
        const f = [Math.cos(view.th), 0, Math.sin(view.th)];
        eye = [view.px + f[0] * 0.3, view.py + 1.25, view.pz + f[2] * 0.3];
        target = [view.px + f[0] * 20, view.py + 1.0 + Math.tan(view.pitch || 0) * 20, view.pz + f[2] * 20];
      } else {
        const f = [Math.cos(cam.th), 0, Math.sin(cam.th)];
        const back = 7.2 + speed * 0.012;
        const wantY = view.py + 2.35;
        cam.y = cam.y + (wantY - cam.y) * Math.min(1, dt * 6);
        eye = [view.px - f[0] * back, cam.y, view.pz - f[2] * back];
        target = [view.px + f[0] * 4, view.py + 0.9, view.pz + f[2] * 4];
      }
      if (view.shake > 0) {
        const k = view.shake * 0.35;
        eye = eye.map((v) => v + (Math.random() - 0.5) * k);
      }
      if (view.offroad && speed > 5) eye[1] += (Math.random() - 0.5) * 0.06;
    }
    S.eye = eye;
    persp(S.proj, (fov * Math.PI) / 180, V.W / V.H, 0.25, 5200);
    const basis = lookAt(S.view, eye, target, [0, 1, 0]);
    mul(S.vp, S.proj, S.view);

    // 하늘
    gl.depthMask(false);
    const sp = V.prog.sky;
    gl.useProgram(sp.p);
    const tanH = Math.tan((fov * Math.PI) / 360);
    gl.uniform3fv(sp.u.uF, basis.b.map((v) => -v));
    gl.uniform3fv(sp.u.uR, basis.r); gl.uniform3fv(sp.u.uU, basis.u);
    gl.uniform2fv(sp.u.uHalf, [tanH * (V.W / V.H), tanH]);
    gl.uniform3fv(sp.u.uSun, SUN); gl.uniform3fv(sp.u.uZen, ZEN); gl.uniform3fv(sp.u.uHor, HOR);
    gl.bindVertexArray(V.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 먼 산과 도시
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    let p = useTex(S.mountTex, { cut: 0.02, unlit: 1, fog: 0.00028, tint: [1, 1, 1, 1] });
    draw(S.mount, p);
    p = useTex(S.cityTex, { cut: 0.02, unlit: 1, fog: 0.00034 });
    draw(S.city, p);
    gl.disable(gl.BLEND);
    gl.depthMask(true);

    // 월드
    p = useLit();
    draw(S.world, p);
    draw(S.objLit, p);
    p = useTex(S.crowdTex, { cut: 0.1 });
    draw(S.crowd, p);
    p = useTex(S.atlasTex, { cut: 0.1 });
    draw(S.signs, p);
    p = useTex(S.treeTex, { cut: 0.5 });
    draw(S.trees, p);

    // 출발 신호등 (갠트리 위 다섯 쌍)
    {
      const g = T.objects.find((o) => o.type === 'gantry');
      if (g) {
        const L = placer(g);
        const lp = useLit([1, 1, 1, 1]);
        for (let k = 0; k < 5; k++) {
          for (const dy of [0.2, -0.2]) {
            const on = view.lights > k;
            const pos = L(-1.6 + k * 0.8, 7.4 + dy, -0.42);
            frameMat(tmpA, [0.3, 0, 0], [0, 0.3, 0], [0, 0, 0.1], pos);
            gl.uniform4fv(lp.u.uTint, on ? [0.2, 0.02, 0.02, 1] : [0.12, 0.03, 0.03, 1]);
            gl.uniform3fv(lp.u.uEmit, on ? [1.0, 0.12, 0.08] : [0, 0, 0]);
            draw(S.unit, lp, tmpA);
          }
        }
        gl.uniform3fv(lp.u.uEmit, [0, 0, 0]);
      }
    }

    // 차
    const cars = [];
    if (!opts.attract) {
      for (const b of view.cars || []) if (b.alpha > 0.05) cars.push({ x: b.x, y: b.y, z: b.z, th: b.th, pitch: b.pitch, team: b.team, compound: b.compound || 'medium', spin: (S.t * b.v) / 0.36, steer: 0, alpha: b.alpha, braking: !!b.braking });
      cars.push({ x: view.px, y: view.py, z: view.pz, th: view.th, pitch: view.pitch, team: view.team || 7, compound: view.compound, spin: view.wheelSpin, steer: view.steer, player: true, braking: !!view.braking });
    }
    p = useLit();
    for (const c of cars) drawCar(c, p, !!c.player, view);
    // 레인 라이트와 피트 크루
    if (!opts.attract) {
      const M = carMatrix(tmpA, view.px, view.py, view.pz, view.th, view.pitch || 0);
      const blink = view.pit && Math.floor(S.t * 6) % 2 === 0;
      if (blink) {
        frameMat(tmpB, [0.16, 0, 0], [0, 0.09, 0], [0, 0, 0.05], [0, 0.32, -2.4]);
        mul(tmpC, M, tmpB);
        const lp = useLit([0.3, 0.02, 0.02, 1], [1, 0.1, 0.06]);
        draw(S.unit, lp, tmpC);
      }
      if (view.crew !== null && view.crew !== undefined) {
        const lp = useLit();
        const pr = view.crew;
        const spots = [[1.6, 1.75], [-1.6, 1.75], [1.6, -1.85], [-1.6, -1.85], [2.3, 1.0], [-2.3, 1.0], [2.3, -2.6], [-2.3, -2.6], [0, 3.6]];
        spots.forEach(([cx, cz], n) => {
          const busy = pr > 0.1 && pr < 0.9 && n < 4;
          const jitter = busy ? Math.sin(S.t * 20 + n) * 0.06 : 0;
          frameMat(tmpB, [1, 0, 0], [0, 1, 0], [0, 0, 1], [cx + jitter, 0, cz]);
          mul(tmpC, M, tmpB);
          draw(S.crew, lp, tmpC);
        });
        // 신호등 (빨강 → 초록)
        frameMat(tmpB, [0.3, 0, 0], [0, 0.3, 0], [0, 0, 0.3], [0, 2.2, 3.4]);
        mul(tmpC, M, tmpB);
        const lp2 = useLit([0.1, 0.1, 0.1, 1], pr >= 0.92 ? [0.1, 1, 0.3] : [1, 0.1, 0.08]);
        draw(S.unit, lp2, tmpC);
      }
    }

    // 효과: 스키드 마크, 연기, 먼지, 불꽃, 부스트 화염
    fx.count = 0;
    for (const c of cars) {
      const f = [Math.cos(c.th), Math.sin(c.th)], r = [-f[1], f[0]];
      const P = (lx, lz) => [c.x + r[0] * lx + f[0] * lz, c.y + 0.05, c.z + r[1] * lx + f[1] * lz];
      fxQuad(P(-1.5, -3.1), P(1.5, -3.1), P(1.5, 3.1), P(-1.5, 3.1), [0, 0, 0, 0.55]);
    }
    if (!opts.attract) effects(view, dt, basis);
    else fx.normalCount = fx.count;
    if (fx.count) {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      const fp = V.prog.fx;
      gl.useProgram(fp.p);
      gl.uniformMatrix4fv(fp.u.uVP, false, S.vp);
      gl.bindVertexArray(fx.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, fx.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, fx.data.subarray(0, fx.count * 54));
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, fx.normalCount * 6);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, fx.normalCount * 6, (fx.count - fx.normalCount) * 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  };

  function spawn(x, y, z, vx, vy, vz, life, size, col, add = false) {
    if (S.particles.length > 380) return;
    S.particles.push({ x, y, z, vx, vy, vz, life, max: life, size, col, add });
  }
  function effects(view, dt, basis) {
    const fxv = [Math.cos(view.th), 0, Math.sin(view.th)], rv = [-fxv[2], 0, fxv[0]];
    const at = (lx, ly, lz) => [view.px + rv[0] * lx + fxv[0] * lz, view.py + ly, view.pz + rv[2] * lx + fxv[2] * lz];
    // DRS 와 부스트 속도선
    if ((view.drsOpen || view.boost) && view.v > 28) {
      const strength = Math.min(1, (view.v - 28) / 35) * (view.boost ? 1 : 0.72);
      for (let k = 0; k < 18; k++) {
        const randA = Math.sin(k * 91.17 + 1.7) * 43758.5453;
        const randB = Math.sin(k * 47.31 + 8.2) * 24634.6345;
        const a = randA - Math.floor(randA), b = randB - Math.floor(randB);
        const run = ((S.t * view.v * (view.boost ? 1.8 : 1.35) + k * 13.7) % 72) - 18;
        const lat = (a - 0.5) * 13;
        const high = 0.3 + b * 5.2;
        const len = 1.5 + b * 3.8 + strength * 2.4;
        const p0 = at(lat, high, run), p1 = at(lat, high, run - len);
        const width = 0.018 + strength * 0.025;
        const wr = [basis.r[0] * width, basis.r[1] * width, basis.r[2] * width];
        fxQuad([p0[0] - wr[0], p0[1] - wr[1], p0[2] - wr[2]], [p0[0] + wr[0], p0[1] + wr[1], p0[2] + wr[2]],
          [p1[0] + wr[0], p1[1] + wr[1], p1[2] + wr[2]], [p1[0] - wr[0], p1[1] - wr[1], p1[2] - wr[2]], [0.62, 0.82, 1, 0.12 + strength * 0.25]);
      }
    }
    // 스키드 마크
    if ((view.slipping || (view.braking && view.v > 30)) && view.v > 6) {
      const rl = at(-0.76, 0.03, -1.85), rr = at(0.76, 0.03, -1.85);
      if (S.lastSkid) S.skids.push({ a: S.lastSkid, b: [rl, rr], life: 14 });
      S.lastSkid = [rl, rr];
      if (S.skids.length > 600) S.skids.shift();
    } else S.lastSkid = null;
    for (let i = S.skids.length - 1; i >= 0; i--) {
      const s = S.skids[i];
      s.life -= dt;
      if (s.life <= 0) { S.skids.splice(i, 1); continue; }
      const al = Math.min(0.45, s.life / 10);
      for (let w = 0; w < 2; w++) {
        const p0 = s.a[w], p1 = s.b[w];
        const dx = p1[0] - p0[0], dz = p1[2] - p0[2], l = Math.hypot(dx, dz) || 1;
        const nx = (-dz / l) * 0.16, nz = (dx / l) * 0.16;
        fxQuad([p0[0] - nx, p0[1], p0[2] - nz], [p0[0] + nx, p0[1], p0[2] + nz], [p1[0] + nx, p1[1], p1[2] + nz], [p1[0] - nx, p1[1], p1[2] - nz], [0.05, 0.05, 0.05, al * 2]);
      }
    }
    // 새 입자
    if (view.slipping && view.v > 8) for (let k = 0; k < 2; k++) {
      const p0 = at((Math.random() < 0.5 ? -1 : 1) * 0.76, 0.3, -1.9);
      spawn(p0[0], p0[1], p0[2], (Math.random() - 0.5) * 2, 0.8 + Math.random(), (Math.random() - 0.5) * 2, 1.3, 0.6, [0.9, 0.9, 0.9, 0.42]);
    }
    if (view.offroad && view.v > 4) for (let k = 0; k < 2; k++) {
      const p0 = at((Math.random() < 0.5 ? -1 : 1) * 0.8, 0.2, -2);
      spawn(p0[0], p0[1], p0[2], (Math.random() - 0.5) * 3, 1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 3, 0.9, 0.5, [0.55, 0.43, 0.27, 0.5]);
    }
    for (const bot of view.cars || []) if (bot.lockup && bot.alpha > 0.05) {
      const bf = [Math.cos(bot.th), Math.sin(bot.th)], br = [-bf[1], bf[0]];
      for (const side of [-0.72, 0.72]) {
        const bx = bot.x + br[0] * side - bf[0] * 1.8;
        const bz = bot.z + br[1] * side - bf[1] * 1.8;
        spawn(bx, bot.y + 0.24, bz, -bf[0] * 1.8 + (Math.random() - 0.5), 0.8 + Math.random() * 0.6,
          -bf[1] * 1.8 + (Math.random() - 0.5), 0.75, 0.48, [0.94, 0.94, 0.94, 0.46]);
      }
    }
    if (view.hit) for (let k = 0; k < 8; k++) {
      const p0 = at((Math.random() - 0.5) * 2, 0.3, (Math.random() - 0.5) * 4);
      spawn(p0[0], p0[1], p0[2], (Math.random() - 0.5) * 12, Math.random() * 5, (Math.random() - 0.5) * 12, 0.35, 0.12, [1, 0.8, 0.3, 1], true);
    }
    if (view.boost) for (let k = 0; k < 8; k++) {
      const side = k % 2 ? -0.18 : 0.18;
      const p0 = at(side + (Math.random() - 0.5) * 0.05, 0.45, -2.4 - Math.random() * 0.35);
      const c = view.n1tro ? [0.72, 0.36 + Math.random() * 0.18, 1, 0.9] : [0.36, 0.68 + Math.random() * 0.2, 1, 0.9];
      const back = 13 + Math.random() * 9;
      spawn(p0[0], p0[1], p0[2], -fxv[0] * back + view.v * fxv[0] * 0.86, (Math.random() - 0.5) * 0.4,
        -fxv[2] * back + view.v * fxv[2] * 0.86, 0.1 + Math.random() * 0.07, 0.16 + Math.random() * 0.12, c, true);
    }
    // 입자 갱신 (일반 먼저, 가산 혼합 나중)
    const camR = basis.r, camU = basis.u;
    const emitP = (q, add) => {
      if (q.add !== add) return;
      const s = q.size * (1.6 - q.life / q.max);
      const a = q.col[3] * (q.life / q.max);
      const rx = camR[0] * s, ry = camR[1] * s, rz = camR[2] * s, ux = camU[0] * s, uy = camU[1] * s, uz = camU[2] * s;
      fxQuad([q.x - rx - ux, q.y - ry - uy, q.z - rz - uz], [q.x + rx - ux, q.y + ry - uy, q.z + rz - uz],
        [q.x + rx + ux, q.y + ry + uy, q.z + rz + uz], [q.x - rx + ux, q.y - ry + uy, q.z - rz + uz], [q.col[0], q.col[1], q.col[2], a]);
    };
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const q = S.particles[i];
      q.life -= dt;
      if (q.life <= 0) { S.particles.splice(i, 1); continue; }
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      q.vy += (q.add ? -9 : 0.4) * dt;
    }
    for (const q of S.particles) emitP(q, false);
    fx.normalCount = fx.count;
    for (const q of S.particles) emitP(q, true);
  }

  N1.render = V;
})();
