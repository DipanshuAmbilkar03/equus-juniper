/* EQUUS — the world: sky, light, meadow, fences, trees, particles.
   All textures and geometry are generated procedurally at load time. */
(function () {
  'use strict';
  const T = THREE;
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const C = (hex) => new T.Color(hex);
  // Display-space atmospheric haze helpers. We bake aerial perspective into distant
  // geometry instead of using scene.fog, so the composer (bloom) and direct render paths
  // produce identical colours (three.js applies built-in fog after tone mapping on screen,
  // but before it in a render target). The helpers mirror three.js' ACESFilmicToneMapping
  // and its sRGB transfer exactly, and invert them to obtain pre-tone-mapped colours.
  const toSrgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
  const fromSrgb = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
  const ACES_IN = [[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.13383], [0.02840, 0.13383, 0.83777]];
  const ACES_OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
  function mat3Inv(m) {
    const a = m[0][0], b = m[0][1], c = m[0][2], d = m[1][0], e = m[1][1], f = m[1][2], g = m[2][0], h = m[2][1], i = m[2][2];
    const A = e * i - f * h, B = -(d * i - f * g), Cc = d * h - e * g;
    const det = a * A + b * B + c * Cc;
    return [
      [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
      [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
      [Cc / det, -(a * h - b * g) / det, (a * e - b * d) / det]
    ];
  }
  const ACES_IN_INV = mat3Inv(ACES_IN), ACES_OUT_INV = mat3Inv(ACES_OUT);
  const rrt = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const _disp = [0, 0, 0];
  function acesDisp(r, g, b, exp) { // linear scene colour -> display sRGB 0..1 (writes _disp)
    const k = exp / 0.6; r *= k; g *= k; b *= k;
    const x = rrt(ACES_IN[0][0] * r + ACES_IN[0][1] * g + ACES_IN[0][2] * b);
    const y = rrt(ACES_IN[1][0] * r + ACES_IN[1][1] * g + ACES_IN[1][2] * b);
    const z = rrt(ACES_IN[2][0] * r + ACES_IN[2][1] * g + ACES_IN[2][2] * b);
    _disp[0] = toSrgb(clamp(ACES_OUT[0][0] * x + ACES_OUT[0][1] * y + ACES_OUT[0][2] * z, 0, 1));
    _disp[1] = toSrgb(clamp(ACES_OUT[1][0] * x + ACES_OUT[1][1] * y + ACES_OUT[1][2] * z, 0, 1));
    _disp[2] = toSrgb(clamp(ACES_OUT[2][0] * x + ACES_OUT[2][1] * y + ACES_OUT[2][2] * z, 0, 1));
    return _disp;
  }
  const _t3 = [0, 0, 0], _v3 = [0, 0, 0];
  function invAces3(out, tr, tg, tb, exp) {
    // inverse output matrix
    for (let i = 0; i < 3; i++) {
      const row = ACES_OUT_INV[i];
      _v3[i] = Math.max(0, row[0] * tr + row[1] * tg + row[2] * tb);
    }
    // invert the tone curve per channel (monotonic on [0, ∞))
    for (let i = 0; i < 3; i++) {
      const target = _v3[i]; let lo = 0, hi = 64;
      for (let k = 0; k < 28; k++) { const mid = (lo + hi) * 0.5; if (rrt(mid) < target) lo = mid; else hi = mid; }
      _t3[i] = (lo + hi) * 0.5;
    }
    const sc = 0.6 / exp;
    for (let i = 0; i < 3; i++) {
      const row = ACES_IN_INV[i];
      out[i] = Math.max(0, (row[0] * _t3[0] + row[1] * _t3[1] + row[2] * _t3[2]) * sc);
    }
    return out;
  }
  const hexSrgb = (hex) => { const c = C(hex); return [toSrgb(c.r), toSrgb(c.g), toSrgb(c.b)]; };
  const _lin3 = [0, 0, 0];
  // Writes (in place, into `out` Color) the working-space colour that, after ACES +
  // sRGB at the given exposure, displays as a display-space mix of the base and fog.
  function hazeOut(out, r, g, b, haze, fogS, exposure) {
    const d = acesDisp(r, g, b, exposure);
    invAces3(_lin3, fromSrgb(d[0] + (fogS[0] - d[0]) * haze), fromSrgb(d[1] + (fogS[1] - d[1]) * haze), fromSrgb(d[2] + (fogS[2] - d[2]) * haze), exposure);
    out.setRGB(_lin3[0], _lin3[1], _lin3[2]);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Moods. sunDir points from the paddock toward the sun.
  // ---------------------------------------------------------------------------
  const MOODS = {
    golden: {
      label: 'Golden Hour', sub: 'Low sun, long shadows',
      sunDir: [-0.80, 0.36, -0.48], sunColor: '#ffdcb8', sunIntensity: 3.0,
      hemiSky: '#d3dcf2', hemiGround: '#9a8860', hemiIntensity: 0.95,
      ambient: '#ffe6d4', ambientIntensity: 0.22,
      skyTop: '#174b9f', skyHorizon: '#ffb15e', skyMid: '#ef8468', skyBottom: '#5b4a48',
      sunGlow: '#ffd49a', sunDisc: '#fff3d6',
      cloudLit: '#ffd7b8', cloudShade: '#a58cba', cloudAmount: 0.285, cloudScale: 1.05,
      fog: '#efc19a', fogDensity: 0.0078,
      exposure: 1.1, bloomStrength: 0.17, bloomRadius: 0.55, bloomThreshold: 0.93,
      stars: 0, moon: 0, fireflies: 0, lamp: 0,
      grassTint: '#fff4e4', grassEmissive: '#000000', skyEnv: 0.8,
      windDir: [0.45, -0.25], windStrength: 0.55, pollen: 0.9, pollenColor: '#ffe2b0',
      grassTint2: '#e8c27c', shadowOpacity: 0.12, vignette: 0.2, sat: 0.08, temp: 0.04, warmUI: true,
      fillColor: '#ffdcc2', fillIntensity: 1.7
    },
    morning: {
      label: 'Morning Mist', sub: 'Cool dew & pale gold',
      sunDir: [0.5, 0.38, 0.78], sunColor: '#fff1d8', sunIntensity: 2.5,
      hemiSky: '#d6e6ff', hemiGround: '#7c8c6c', hemiIntensity: 0.88,
      ambient: '#e6f0ff', ambientIntensity: 0.2,
      skyTop: '#2a6fc8', skyHorizon: '#ffe2b8', skyMid: '#9cc8ee', skyBottom: '#9aa79f',
      sunGlow: '#fff0d0', sunDisc: '#ffffff',
      cloudLit: '#fff7ec', cloudShade: '#a9bcd8', cloudAmount: 0.38, cloudScale: 1.15,
      fog: '#e2eae8', fogDensity: 0.0048,
      exposure: 1.04, bloomStrength: 0.13, bloomRadius: 0.6, bloomThreshold: 0.94,
      stars: 0.0, moon: 0.0, fireflies: 0.0, lamp: 0.05,
      grassTint: '#f2f8ff', grassEmissive: '#000000', skyEnv: 1.0,
      windDir: [0.35, 0.4], windStrength: 0.55, pollen: 0.5, pollenColor: '#ffffff',
      grassTint2: '#bcd8c4', shadowOpacity: 0.09, vignette: 0.18, sat: 0.04, temp: -0.02, warmUI: false, fillColor: '#eef3ff', fillIntensity: 0.8
    },
    noon: {
      label: 'High Noon', sub: 'Clear sky, bright meadow',
      sunDir: [0.18, 0.94, 0.28], sunColor: '#fffaf0', sunIntensity: 3.0,
      hemiSky: '#8fb8f5', hemiGround: '#6f7c48', hemiIntensity: 0.85,
      ambient: '#ffffff', ambientIntensity: 0.12,
      skyTop: '#1c66cf', skyHorizon: '#a6d2f4', skyMid: '#5aa0e8', skyBottom: '#7f9aa8',
      sunGlow: '#ffffff', sunDisc: '#ffffff',
      cloudLit: '#ffffff', cloudShade: '#b4c6de', cloudAmount: 0.4, cloudScale: 1.5,
      fog: '#c2dcf1', fogDensity: 0.0056,
      exposure: 0.98, bloomStrength: 0.1, bloomRadius: 0.5, bloomThreshold: 0.95,
      stars: 0.0, moon: 0.0, fireflies: 0.0, lamp: 0.0,
      grassTint: '#ffffff', grassEmissive: '#000000', skyEnv: 0.9,
      windDir: [0.55, 0.25], windStrength: 0.85, pollen: 0.5, pollenColor: '#ffffff',
      grassTint2: '#c9e08a', shadowOpacity: 0.16, vignette: 0.16, sat: 0.06, temp: 0.0, warmUI: false, fillColor: '#f2f4ff', fillIntensity: 0.42
    },
    dusk: {
      label: 'Dusk', sub: 'Lantern glow & fireflies',
      sunDir: [-0.42, 0.09, -0.9], sunColor: '#ff9870', sunIntensity: 1.55,
      hemiSky: '#7c88d0', hemiGround: '#463a58', hemiIntensity: 1.3,
      ambient: '#a89ce8', ambientIntensity: 0.5,
      skyTop: '#121a46', skyHorizon: '#e5786a', skyMid: '#744e8c', skyBottom: '#221c36',
      sunGlow: '#ff9c7a', sunDisc: '#ffd9b8',
      cloudLit: '#f29c8c', cloudShade: '#3d3664', cloudAmount: 0.46, cloudScale: 1.45,
      fog: '#675480', fogDensity: 0.0105,
      exposure: 1.4, bloomStrength: 0.55, bloomRadius: 0.72, bloomThreshold: 0.72,
      stars: 0.9, moon: 1.0, fireflies: 1.0, lamp: 1.0,
      grassTint: '#bcbcf0', grassEmissive: '#000000', skyEnv: 0.95,
      windDir: [0.42, -0.3], windStrength: 0.6, pollen: 0.25, pollenColor: '#ffd9a6',
      grassTint2: '#8a86c2', shadowOpacity: 0.2, vignette: 0.3, sat: 0.05, temp: -0.04, warmUI: true, fillColor: '#aaa6f0', fillIntensity: 1.45
    }
  };

  // ---------------------------------------------------------------------------
  // Sky shader
  // ---------------------------------------------------------------------------
  const SKY_VERT = `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
    }`;
  const SKY_FRAG = `
    precision highp float;
    varying vec3 vDir;
    uniform vec3 uTop, uHorizon, uMid, uBottom, uSunColor, uSunGlow, uSunDir, uCloudLit, uCloudShade, uMoonDir;
    uniform float uTime, uCloudAmount, uCloudScale, uStars, uMoon, uDiscSize;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float a = 0.5, s = 0.0;
      for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.3, 9.1); a *= 0.5; }
      return s;
    }
    float hash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
    void main() {
      vec3 d = normalize(vDir);
      float h = d.y;
      // gradient: horizon -> mid -> top
      float t1 = smoothstep(-0.012, 0.048, h);
      float t2 = smoothstep(0.012, 0.11, h);
      float t3 = smoothstep(0.085, 0.44, h);
      vec3 col = mix(uHorizon, uMid, t1);
      col = mix(col, uTop, t2);
      col = mix(col, uTop * 0.72, t3 * 0.55);
      col = mix(col, uBottom, smoothstep(0.0, -0.25, h));
      // sun
      float sd = max(dot(d, normalize(uSunDir)), 0.0);
      float horizonBand = exp(-abs(h) * 5.0);
      col += uSunGlow * (pow(sd, 5.0) * 0.28 * (0.5 + horizonBand) + pow(sd, 42.0) * 0.45 + pow(sd, 380.0) * 0.9);
      float disc = smoothstep(0.99935, 0.99975, sd);
      col = mix(col, uSunColor, disc * 0.95);
      // moon
      if (uMoon > 0.001) {
        vec3 md = normalize(uMoonDir);
        float mdot = max(dot(d, md), 0.0);
        float m = smoothstep(0.99962, 0.99974, mdot);
        float halo = pow(mdot, 900.0) * 0.38 + pow(mdot, 90.0) * 0.11 + pow(mdot, 14.0) * 0.05;
        col += vec3(0.78, 0.84, 1.0) * halo * uMoon;
        col = mix(col, vec3(0.98, 0.96, 0.9), m * uMoon);
      }
      // stars
      if (uStars > 0.001 && h > -0.02) {
        vec3 sp = d * 150.0;
        vec3 cell = floor(sp);
        float rnd = hash3(cell);
        float present = smoothstep(0.9905, 0.9995, rnd);
        vec3 jitter = vec3(hash3(cell + 1.7), hash3(cell + 4.3), hash3(cell + 9.1)) - 0.5;
        float dist = length(fract(sp) - 0.5 - jitter * 0.5);
        float core = smoothstep(0.17, 0.02, dist);
        float tw = 0.62 + 0.38 * sin(uTime * (1.6 + rnd * 2.4) + rnd * 60.0);
        col += vec3(0.82, 0.88, 1.0) * present * core * tw * uStars * smoothstep(-0.02, 0.22, h) * (1.2 + 1.8 * fract(rnd * 37.0));
      }
      // clouds — projected on a virtual dome plane
      if (h > 0.004) {
        vec2 uv = d.xz / (h + 0.20);
        vec2 cu = uv * uCloudScale * vec2(0.36, 0.62) + vec2(uTime * 0.0065, uTime * 0.0028);
        float warp = fbm(cu * 0.55 + vec2(3.7, 1.9));
        float n = fbm(cu + warp * 0.35);
        float thr = 0.95 - uCloudAmount * 0.66;
        float cover = smoothstep(thr, thr + 0.17, n);
        float band = smoothstep(0.008, 0.05, h) * (1.0 - smoothstep(0.55, 0.98, h) * 0.45);
        cover *= band;
        // fake self-shadowing: compare with noise sampled toward the sun
        vec2 sdir = normalize(uSunDir.xz + vec2(0.0001, 0.0001)) * 0.16;
        float ns = fbm(cu + sdir + warp * 0.35);
        float lit = clamp((n - ns) * 3.2 + 0.62, 0.0, 1.0);
        float sunSide = pow(max(dot(normalize(vec3(d.x, 0.18, d.z)), normalize(vec3(uSunDir.x, 0.25, uSunDir.z))), 0.0), 3.0);
        vec3 ccol = mix(uCloudShade, uCloudLit, clamp(lit * 0.7 + sunSide * 0.5, 0.0, 1.0));
        ccol += uSunGlow * (pow(sd, 5.0) * 0.35 + pow(sd, 24.0) * 0.4) * (1.0 - cover * 0.4);
        col = mix(col, ccol, clamp(cover * 0.9, 0.0, 0.9));
      }
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  function makeSkyMaterial(m, envOnly) {
    const sun = new T.Vector3(m.sunDir[0], m.sunDir[1], m.sunDir[2]).normalize();
    return new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      uniforms: {
        uTop: { value: C(m.skyTop) }, uHorizon: { value: C(m.skyHorizon) }, uMid: { value: C(m.skyMid) },
        uBottom: { value: C(m.skyBottom) }, uSunColor: { value: C(m.sunDisc) }, uSunGlow: { value: C(m.sunGlow) },
        uSunDir: { value: sun }, uMoonDir: { value: new T.Vector3(0.45, 0.42, 0.78).normalize() },
        uCloudLit: { value: C(m.cloudLit) }, uCloudShade: { value: C(m.cloudShade) },
        uTime: { value: envOnly ? 3.0 : 0 }, uCloudAmount: { value: envOnly ? 0.0 : m.cloudAmount },
        uCloudScale: { value: m.cloudScale }, uStars: { value: envOnly ? 0 : m.stars }, uMoon: { value: envOnly ? 0 : m.moon },
        uDiscSize: { value: 1 }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Small texture factories
  // ---------------------------------------------------------------------------
  function softDotTexture(size, inner, outer) {
    const cv = document.createElement('canvas'); cv.width = cv.height = size;
    const cx = cv.getContext('2d');
    const g = cx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, inner); g.addColorStop(outer || 0.45, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, size, size);
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.needsUpdate = true;
    return t;
  }
  function heartTexture() {
    const s = 128, cv = document.createElement('canvas'); cv.width = cv.height = s;
    const cx = cv.getContext('2d');
    cx.translate(s / 2, s / 2 + 6);
    cx.shadowColor = 'rgba(255,90,120,0.9)'; cx.shadowBlur = 14;
    const g = cx.createLinearGradient(0, -40, 0, 44);
    g.addColorStop(0, '#ff9db2'); g.addColorStop(0.5, '#ff5c7e'); g.addColorStop(1, '#e8365f');
    cx.fillStyle = g;
    cx.beginPath();
    cx.moveTo(0, 34);
    cx.bezierCurveTo(-52, 2, -40, -46, -14, -30);
    cx.bezierCurveTo(-6, -25, -1, -19, 0, -13);
    cx.bezierCurveTo(1, -19, 6, -25, 14, -30);
    cx.bezierCurveTo(40, -46, 52, 2, 0, 34);
    cx.fill();
    cx.shadowBlur = 0;
    const hl = cx.createRadialGradient(-14, -20, 0, -14, -20, 16);
    hl.addColorStop(0, 'rgba(255,255,255,0.75)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    cx.fillStyle = hl; cx.beginPath(); cx.arc(-14, -20, 16, 0, TAU); cx.fill();
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.needsUpdate = true;
    return t;
  }
  function cloudyTexture(seed, base, spots) {
    const s = 512, rnd = mulberry32(seed), cv = document.createElement('canvas'); cv.width = cv.height = s;
    const cx = cv.getContext('2d');
    cx.fillStyle = base; cx.fillRect(0, 0, s, s);
    for (let i = 0; i < spots; i++) {
      const x = rnd() * s, y = rnd() * s, r = 20 + rnd() * 110;
      const g = cx.createRadialGradient(x, y, 0, x, y, r);
      const dark = rnd() < 0.5;
      g.addColorStop(0, dark ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      cx.fillStyle = g;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) { cx.save(); cx.translate(ox, oy); cx.beginPath(); cx.arc(x, y, r, 0, TAU); cx.fill(); cx.restore(); }
    }
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.needsUpdate = true;
    return t;
  }
  function woodTexture(seed) {
    const w = 256, h = 256, rnd = mulberry32(seed), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#8a6a4a'; cx.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const y = rnd() * h, len = 40 + rnd() * 200, x = rnd() * w;
      cx.strokeStyle = `rgba(${rnd() < 0.5 ? '45,28,16' : '200,170,130'},${0.06 + rnd() * 0.12})`;
      cx.lineWidth = 0.6 + rnd() * 1.8;
      cx.beginPath(); cx.moveTo(x, y); cx.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * 7, x + len * 0.6, y + (rnd() - 0.5) * 7, x + len, y + (rnd() - 0.5) * 4); cx.stroke();
    }
    for (let i = 0; i < 5; i++) {
      const x = rnd() * w, y = rnd() * h;
      cx.strokeStyle = 'rgba(40,24,14,0.28)'; cx.lineWidth = 1.2; cx.beginPath(); cx.ellipse(x, y, 4 + rnd() * 5, 2 + rnd() * 3, rnd(), 0, TAU); cx.stroke();
    }
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.needsUpdate = true;
    return t;
  }
  function barkTexture() {
    const w = 128, h = 256, rnd = mulberry32(77), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#5a4636'; cx.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      cx.strokeStyle = `rgba(${rnd() < 0.6 ? '22,15,10' : '140,115,88'},${0.12 + rnd() * 0.2})`;
      cx.lineWidth = 1 + rnd() * 3; const x = rnd() * w;
      cx.beginPath(); cx.moveTo(x, rnd() * h); cx.lineTo(x + (rnd() - 0.5) * 14, rnd() * h); cx.stroke();
    }
    const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.needsUpdate = true;
    return t;
  }

  // ===========================================================================
  class EquusWorld {
    constructor(renderer, scene) {
      this.renderer = renderer;
      this.scene = scene;
      this.time = 0;
      this.rnd = mulberry32(20261218);
      this.moodKey = 'golden';
      this.group = new T.Group(); scene.add(this.group);
      this.windDir = new T.Vector2(0.72, -0.35).normalize();
      this.windStrength = 0.75;
      this.fenceR = 20;
      this._buildSky();
      this._buildLights();
      this._buildTerrain();
      this._buildMountains();
      this._buildGrass();
      this._buildFlowers();
      this._buildFence();
      this._buildTrees();
      this._buildProps();
      this._buildParticles();
      this._envRT = null;
      this.setMood('golden');
    }

    // ----- sky & lights ------------------------------------------------------
    _buildSky() {
      this.skyMat = makeSkyMaterial(MOODS.golden, false);
      this.sky = new T.Mesh(new T.SphereGeometry(420, 48, 24), this.skyMat);
      this.sky.frustumCulled = false; this.sky.renderOrder = -10;
      this.scene.add(this.sky);
      // tiny env scene for PMREM reflections
      this.envScene = new T.Scene();
      const eg = new T.SphereGeometry(20, 24, 12);
      const em = new T.MeshBasicMaterial({ color: 0xffffff, side: T.BackSide });
      this.envSkyMat = makeSkyMaterial(MOODS.golden, true);
      this.envScene.add(new T.Mesh(eg, this.envSkyMat));
      const gr = new T.Mesh(new T.CircleGeometry(19, 24), new T.MeshBasicMaterial({ color: 0x4c5a36 }));
      gr.rotation.x = -Math.PI / 2; gr.position.y = -0.6; this.envScene.add(gr);
      this.pmrem = new T.PMREMGenerator(this.renderer);
    }
    _buildLights() {
      this.hemi = new T.HemisphereLight(0xffffff, 0x444444, 0.6); this.scene.add(this.hemi);
      this.sun = new T.DirectionalLight(0xffffff, 3); this.sun.castShadow = true;
      const sc = this.sun.shadow;
      sc.mapSize.set(2048, 2048);
      sc.camera.left = -24; sc.camera.right = 24; sc.camera.top = 24; sc.camera.bottom = -24;
      sc.camera.near = 1; sc.camera.far = 120;
      sc.bias = -0.00035; sc.normalBias = 0.035; sc.radius = 3.2; sc.blurSamples = 12;
      this.sun.target.position.set(0, 0, 0);
      this.scene.add(this.sun, this.sun.target);
      this.ambient = new T.AmbientLight(0xffffff, 0.15); this.scene.add(this.ambient);
      // soft cool bounce from the opposite side
      this.fill = new T.DirectionalLight(0xaac4ff, 0.35); this.fill.position.set(6, 5, 8); this.scene.add(this.fill);
    }

    // ----- terrain -----------------------------------------------------------
    _heightAt(x, z) {
      const r = Math.hypot(x, z);
      const t = sstep(25, 90, r);
      if (t <= 0) return 0;
      const h = 1.1 + 1.7 * Math.sin(x * 0.035 + 0.8) * Math.cos(z * 0.03 - 0.4)
        + 1.3 * Math.sin(x * 0.071 - 1.2) * Math.sin(z * 0.064 + 0.3)
        + 0.9 * Math.sin((x + z) * 0.045 + 2.0);
      return t * Math.max(-0.8, h + 0.4);
    }
    _buildTerrain() {
      const size = 280, seg = 150;
      const g = new T.PlaneGeometry(size, size, seg, seg);
      g.rotateX(-Math.PI / 2);
      const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
      const cA = C('#6b9a3a'), cB = C('#8fb24a'), cC = C('#507f36'), cD = C('#b89c62'), tmp = new T.Color();
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), r = Math.hypot(x, z);
        pos.setY(i, this._heightAt(x, z));
        const n1 = Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09 - 0.6) * 0.5 + 0.5;
        const n2 = Math.sin(x * 0.31 + z * 0.23) * 0.5 + 0.5;
        const n3 = Math.sin(x * 0.041 - 0.5) * Math.sin(z * 0.047 + 1.1) * 0.5 + 0.5;
        tmp.copy(cA).lerp(cB, n1 * 0.65 + n2 * 0.15).lerp(cC, n3 * 0.45);
        // worn centre of the paddock & around gate
        const worn = (1 - sstep(2.0, 11, r)) * 0.14 + (1 - sstep(0.6, 2.8, Math.hypot(x, z + 17.6))) * 0.30;
        tmp.lerp(cD, clamp(worn + n2 * 0.05, 0, 0.45));
        // fade far hills toward hazy blue-green
        const far = sstep(60, 135, r);
        tmp.lerp(C('#7d9a6a'), far * 0.45);
        col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
      }
      this.terrainBase = new Float32Array(col);
      this.terrainDist = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) this.terrainDist[i] = Math.hypot(pos.getX(i), pos.getZ(i));
      g.setAttribute('color', new T.BufferAttribute(col, 3));
      this.terrainAttr = g.attributes.color;
      g.computeVertexNormals();
      const tex = cloudyTexture(11, '#c9c9c9', 260); tex.wrapS = tex.wrapT = T.RepeatWrapping; tex.repeat.set(22, 22);
      const mat = new T.MeshLambertMaterial({ vertexColors: true, map: tex, color: 0xffffff, emissive: 0x101c08, emissiveIntensity: 0.55 });
      this.terrainTex = tex;
      this.terrain = new T.Mesh(g, mat); this.terrain.receiveShadow = true; this.terrain.name = 'terrain';
      this.group.add(this.terrain);
    }
    _buildMountains() {
      this.mountainMats = [];
      this.mountainLayers = [];
      const layers = [
        { R: 175, h: 14, base: 1.7, seed: 3.1, col: '#6b7da8' },
        { R: 236, h: 23, base: 2.6, seed: 8.7, col: '#8896bf' }
      ];
      layers.forEach((L, li) => {
        const N = 220, verts = [], cols = [], idx = [];
        const colTop = C(L.col), colBot = C(L.col);
        const bot = [colBot.r, colBot.g, colBot.b];
        const top = [colTop.r * 1.14, colTop.g * 1.10, colTop.b * 1.06];
        for (let i = 0; i <= N; i++) {
          const a = (i / N) * TAU;
          const ridge = Math.pow(Math.abs(Math.sin(a * 3 + L.seed)), 1.6) * 0.52
            + Math.pow(Math.abs(Math.sin(a * 7 + L.seed * 2.3)), 1.3) * 0.27
            + Math.abs(Math.sin(a * 15 + L.seed * 4.1)) * 0.13
            + Math.abs(Math.sin(a * 31 + L.seed)) * 0.06;
          const H = L.base + L.h * (0.18 + 0.82 * ridge);
          const x = Math.cos(a) * L.R, z = Math.sin(a) * L.R;
          verts.push(x, -2, z, x, H, z);
          cols.push(bot[0], bot[1], bot[2], top[0], top[1], top[2]);
          if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
        }
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
        g.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
        g.setIndex(idx);
        const attr = g.attributes.color;
        const m = new T.MeshBasicMaterial({ vertexColors: true, fog: false, side: T.DoubleSide, depthWrite: true });
        const mesh = new T.Mesh(g, m); mesh.renderOrder = -5 + li; mesh.frustumCulled = false;
        this.group.add(mesh);
        this.mountainMats.push(m);
        this.mountainLayers.push({ attr, R: L.R, bot, top });
      });
    }

    // ----- grass -------------------------------------------------------------
    _buildGrass() {
      // A single tuft = 3 tapered blades fanned out. Wind + lean are done in the vertex shader.
      const blades = 4, rows = 2, verts = [], idx = [], attr = [];
      for (let b = 0; b < blades; b++) {
        const ang = (b / blades) * TAU + 0.5, w = 0.0115, h = 0.115 + b * 0.034, bend = 0.055 + b * 0.022;
        const dx = Math.cos(ang), dz = Math.sin(ang);
        const px = Math.sin(ang) * 0.05, pz = Math.cos(ang) * 0.05;
        const base = verts.length / 3;
        for (let r = 0; r <= rows; r++) {
          const t = r / rows, ww = w * (1 - t * 0.86), off = bend * t * t + 0.02 * t;
          // two verts per row, ribbon faces perpendicular-ish to view via fan orientation
          verts.push(px - dz * ww + dx * off, h * t, pz + dx * ww + dz * off, px + dz * ww + dx * off, h * t, pz - dx * ww + dz * off);
          attr.push(t, t);
        }
        for (let r = 0; r < rows; r++) {
          const k = base + r * 2;
          idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
      g.setAttribute('aT', new T.Float32BufferAttribute(attr, 1));
      g.setIndex(idx);
      g.computeVertexNormals();
      // normals pointing mostly up for soft, even lighting
      const nrm = g.attributes.normal; for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, nrm.getX(i) * 0.25, 1, nrm.getZ(i) * 0.25);
      const mat = new T.MeshLambertMaterial({ color: 0xffffff, side: T.DoubleSide });
      this.grassUniforms = {
        uTime: { value: 0 }, uWind: { value: this.windDir.clone() }, uGust: { value: 0.5 },
        uTintA: { value: C('#5a8733') }, uTintB: { value: C('#93aa4b') }, uTintC: { value: C('#d8c273') }
      };
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, this.grassUniforms);
        sh.vertexShader = 'attribute float aT;\nuniform float uTime; uniform vec2 uWind; uniform float uGust;\nvarying float vT; varying float vRnd;\n' + sh.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vT = aT;
           #ifdef USE_INSTANCING
             vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
             float ph = iw.x * 0.37 + iw.z * 0.29;
           #else
             float ph = 0.0;
           #endif
           vRnd = fract(sin(ph * 12.9898 + 4.1) * 43758.5453);
           float sway = sin(uTime * 1.9 + ph * 1.7) * 0.55 + sin(uTime * 3.7 + ph * 3.1) * 0.25 + uGust * 0.6;
           float k = aT * aT;
           transformed.x += uWind.x * sway * 0.22 * k;
           transformed.z += uWind.y * sway * 0.22 * k;
           transformed.y -= abs(sway) * 0.05 * k;`
        );
        sh.fragmentShader = 'varying float vT; varying float vRnd; uniform vec3 uTintA; uniform vec3 uTintB; uniform vec3 uTintC;\n' + sh.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 gcol = mix(uTintA, uTintB, clamp(vRnd * 1.15 + (vT - 0.5) * 0.35, 0.0, 1.0));
           gcol = mix(gcol, uTintC, smoothstep(0.55, 1.0, vRnd * 0.6 + vT * 0.5) * 0.55);
           gcol *= 0.78 + 0.46 * vT;
           diffuseColor.rgb *= gcol;`
        );
      };
      const count = 24000;
      const inst = new T.InstancedMesh(g, mat, count);
      const dummy = new T.Object3D(), col = new T.Color();
      let n = 0, guard = 0;
      while (n < count && guard < count * 8) {
        guard++;
        const r = Math.pow(this.rnd(), 0.92) * 31, a = this.rnd() * TAU;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        // sparser worn centre near the gate
        const gateDist = Math.hypot(x, z + 17.6);
        if (gateDist < 2.0 && this.rnd() < 0.8) continue;
        // keep hoof/starting spot mostly clear so the horse reads well
        if (r < 1.1 && this.rnd() < 0.7) continue;
        dummy.position.set(x, this._heightAt(x, z), z);
        dummy.rotation.set(0, this.rnd() * TAU, 0);
        const near = r < 11;
        const sc = (near ? 0.8 + this.rnd() * 0.6 : 1.0 + this.rnd() * 0.8);
        dummy.scale.set(sc, sc * (0.78 + this.rnd() * 0.38) * (near ? 1.0 : 1.16), sc);
        dummy.updateMatrix();
        inst.setMatrixAt(n, dummy.matrix);
        n++;
      }
      inst.count = n;
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false; inst.receiveShadow = true; inst.castShadow = false;
      this.grass = inst; this.grassCount = n;
      this.group.add(inst);
    }

    // ----- wildflowers -------------------------------------------------------
    _buildFlowers() {
      const cols = ['#fff1d4', '#ffe07a', '#f4a8c0', '#b9a6f2', '#ffbf8a'];
      const N = 1700;
      // flower head: tiny 5-petal fan + stem; keep it light: a crossed pair of quads + dot-like petals
      const g = new T.BufferGeometry();
      const P = [], Cc = [], idx = [];
      const addQuad = (cx, cy, cz, ux, uy, uz, vx, vy, vz, s, col, tilt) => {
        const b = P.length / 3;
        for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          P.push(cx + (ux * du + vx * dv) * s, cy + (uy * du + vy * dv) * s + tilt * du * 0.01, cz + (uz * du + vz * dv) * s);
          Cc.push(col.r, col.g, col.b);
        }
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      };
      // Build geometry in local space: one stem (green) and a small flower head (white; coloured per instance)
      const addTri = (a, b, c, col) => { const k = P.length / 3; P.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) Cc.push(col.r, col.g, col.b); idx.push(k, k + 1, k + 2); };
      const green = C('#5c8a3a'), green2 = C('#7aa045'), white = C('#ffffff'), yellow = C('#ffd24a');
      const h = 0.21;
      const addStem = (ang) => {
        const dx = Math.cos(ang) * 0.008, dz = Math.sin(ang) * 0.008;
        addTri([-dx, 0, -dz], [dx, 0, dz], [dx * 0.5, h * 0.6, dz * 0.5], green);
        addTri([-dx, 0, -dz], [dx * 0.5, h * 0.6, dz * 0.5], [-dx * 0.5, h * 0.6, -dz * 0.5], green2);
        addTri([-dx * 0.5, h * 0.6, -dz * 0.5], [dx * 0.5, h * 0.6, dz * 0.5], [0, h, 0], green);
      };
      addStem(0.3); addStem(1.9);
      // petals: 6 around
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU, a2 = a + 0.42, a0 = a - 0.42;
        const r = 0.038;
        addTri([0, h + 0.008, 0], [Math.cos(a0) * r, h + 0.022, Math.sin(a0) * r], [Math.cos(a) * r, h + 0.03, Math.sin(a) * r], white);
        addTri([0, h + 0.008, 0], [Math.cos(a) * r, h + 0.03, Math.sin(a) * r], [Math.cos(a2) * r, h + 0.022, Math.sin(a2) * r], white);
      }
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        addTri([0, h + 0.03, 0], [Math.cos(a) * 0.013, h + 0.018, Math.sin(a) * 0.013], [Math.cos(a + 1.2) * 0.013, h + 0.018, Math.sin(a + 1.2) * 0.013], yellow);
      }
      g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(Cc, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const mat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
      this.flowerMat = mat;
      // Per-instance colour multiplies vertex colour: whites in the head become the petal tint; yellow/green shift slightly. Acceptable and cheap.
      const inst = new T.InstancedMesh(g, mat, N);
      const dummy = new T.Object3D(), col = new T.Color();
      let n = 0, guard = 0;
      while (n < N && guard < N * 6) {
        guard++;
        const r = Math.sqrt(this.rnd()) * 28, a = this.rnd() * TAU;
        const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
        if (Math.hypot(cx, cz + 17.4) < 2.5) continue;
        // flowers grow in loose drifts
        const drift = Math.sin(cx * 0.30 + 0.7) * Math.cos(cz * 0.27 - 1.1) + 0.15 * Math.sin(cx * 0.9 + cz * 0.6);
        if (drift < 0.08 && this.rnd() < 0.85) continue;
        dummy.position.set(cx, 0, cz);
        dummy.rotation.set(0, this.rnd() * TAU, 0);
        const s = 0.62 + this.rnd() * 0.5;
        dummy.scale.setScalar(s);
        dummy.updateMatrix();
        inst.setMatrixAt(n, dummy.matrix);
        col.set(cols[Math.floor(this.rnd() * cols.length)]);
        col.lerp(C('#ffffff'), 0.12);
        inst.setColorAt(n, col);
        n++;
      }
      inst.count = n;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.frustumCulled = false;
      this.flowers = inst;
      this.group.add(inst);
    }

    // ----- fence, gate & lanterns -------------------------------------------
    _buildFence() {
      const R = this.fenceR, N = 52, step = TAU / N, gateIdx = 39; // 39 * step = 3π/2 → (0, -R)
      const woodTex = woodTexture(5);
      const wood = new T.MeshStandardMaterial({ map: woodTex, color: 0xd8bc9c, roughness: 0.84, metalness: 0 });
      this.woodMat = wood;
      const postGeo = new T.BoxGeometry(0.15, 1, 0.15);
      const posts = new T.InstancedMesh(postGeo, wood, N - 1);
      posts.castShadow = true; posts.receiveShadow = true;
      const dummy = new T.Object3D();
      const postPos = [];
      let pi = 0;
      for (let i = 0; i < N; i++) {
        if (i === gateIdx) continue;
        const a = i * step, x = Math.cos(a) * R, z = Math.sin(a) * R;
        const lanternPost = (i === gateIdx - 1 || i === gateIdx + 1);
        const h = lanternPost ? 1.95 : 1.26 + (this.rnd() - 0.5) * 0.06;
        dummy.position.set(x, h / 2, z);
        dummy.rotation.set((this.rnd() - 0.5) * 0.03, -a + (this.rnd() - 0.5) * 0.08, (this.rnd() - 0.5) * 0.03);
        dummy.scale.set(1.05, h, 1.05);
        dummy.updateMatrix();
        posts.setMatrixAt(pi++, dummy.matrix);
        postPos[i] = new T.Vector3(x, 0, z);
      }
      posts.count = pi; posts.instanceMatrix.needsUpdate = true;
      posts.frustumCulled = false;
      this.group.add(posts);

      // rails: 3 rows between consecutive posts, skipping the gate opening
      const rails = [];
      const chord = 2 * R * Math.sin(step / 2), midR = R * Math.cos(step / 2);
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        if (i === gateIdx || j === gateIdx) continue;
        for (let r = 0; r < 3; r++) {
          const a = (i + 0.5) * step, x = Math.cos(a) * midR, z = Math.sin(a) * midR;
          // tangent direction
          const yaw = -(a + Math.PI / 2);
          const y = 0.34 + r * 0.34 + (this.rnd() - 0.5) * 0.025;
          dummy.position.set(x, y, z);
          dummy.rotation.set(0, yaw + (this.rnd() - 0.5) * 0.012, (this.rnd() - 0.5) * 0.02);
          dummy.scale.set(chord + 0.1, 0.105, 0.062);
          dummy.updateMatrix();
          rails.push(dummy.matrix.clone());
        }
      }
      const railMesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), wood, rails.length);
      rails.forEach((m, i) => railMesh.setMatrixAt(i, m));
      railMesh.instanceMatrix.needsUpdate = true; railMesh.castShadow = true; railMesh.receiveShadow = true; railMesh.frustumCulled = false;
      this.group.add(railMesh);

      // gate: hinges at post positions adjacent to the opening; both leaves built with boxes
      const gate = new T.Group();
      const gA = postPos[gateIdx - 1], gB = postPos[gateIdx + 1];
      const halfW = gA.distanceTo(gB) / 2 - 0.06;
      const leaf = (mirror) => {
        const lg = new T.Group();
        const addBox = (w, h, d, x, y, z) => {
          const m = new T.Mesh(new T.BoxGeometry(w, h, d), wood); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; lg.add(m);
          return m;
        };
        // horizontal rails + diagonal + vertical slats, local +X runs from hinge toward centre
        for (const y of [0.3, 0.86, 1.16]) addBox(halfW, 0.09, 0.055, halfW / 2, y, 0);
        addBox(Math.hypot(halfW, 0.8), 0.075, 0.05, halfW / 2, 0.73, 0.012).rotation.z = Math.atan2(0.8, halfW) * (mirror ? 1 : -1);
        for (let k = 0; k < 6; k++) {
          const x = 0.24 + k * (halfW - 0.42) / 5;
          addBox(0.085, 0.98, 0.032, x, 0.72, 0.028);
        }
        if (mirror) lg.scale.x = -1;
        return lg;
      };
      const leafA = leaf(false), leafB = leaf(true);
      // orient both leaves along the gate line (tangent at gate = ±X)
      leafA.position.set(gA.x, 0, gA.z);
      leafB.position.set(gB.x, 0, gB.z);
      gate.add(leafA, leafB);
      this.gateLeaves = [leafA, leafB];
      this.group.add(gate);

      // lantern heads on the two gate posts
      this.lanternMat = new T.MeshStandardMaterial({ color: 0x2a2018, emissive: 0xffab52, emissiveIntensity: 0.1, roughness: 0.5 });
      this.lanternGlassMat = new T.MeshStandardMaterial({ color: 0xffe0b0, emissive: 0xffb45e, emissiveIntensity: 0.3, roughness: 0.3, transparent: true, opacity: 0.92 });
      this.lanternLights = [];
      [gateIdx - 1, gateIdx + 1].forEach((idx) => {
        const p = postPos[idx];
        const inward = new T.Vector3(-p.x, 0, -p.z).normalize();
        const g = new T.Group();
        g.position.set(p.x, 1.95, p.z);
        // bracket arm pointing toward the opening
        const arm = new T.Mesh(new T.BoxGeometry(0.06, 0.06, 0.42), wood);
        arm.position.set(0, 0.02, 0.16); g.add(arm);
        const hook = new T.Mesh(new T.BoxGeometry(0.025, 0.14, 0.025), this.lanternMat); hook.position.set(0, -0.05, 0.32); g.add(hook);
        const cap = new T.Mesh(new T.ConeGeometry(0.15, 0.11, 4), this.lanternMat); cap.position.set(0, -0.10, 0.32); cap.rotation.y = Math.PI / 4; g.add(cap);
        const cage = new T.Mesh(new T.BoxGeometry(0.15, 0.22, 0.15), this.lanternMat); cage.position.set(0, -0.24, 0.32); g.add(cage);
        const glass = new T.Mesh(new T.BoxGeometry(0.125, 0.19, 0.125), this.lanternGlassMat); glass.position.set(0, -0.24, 0.32); g.add(glass);
        const base = new T.Mesh(new T.BoxGeometry(0.17, 0.03, 0.17), this.lanternMat); base.position.set(0, -0.36, 0.32); g.add(base);
        // orient so local +Z points toward the gate centre (tangent)
        const yaw = -Math.atan2(p.x, p.z) + Math.PI / 2;
        g.rotation.y = (idx === gateIdx - 1) ? Math.atan2(1, 0) : Math.atan2(-1, 0);
        this.group.add(g);
        const light = new T.PointLight(0xffb060, 0, 16, 1.9);
        light.position.set(p.x * (1 - 0.3 / 20), 1.72, p.z * (1 - 0.3 / 20)); this.group.add(light);
        this.lanternLights.push(light);
      });
    }

    // ----- trees -------------------------------------------------------------
    _buildTrees() {
      const rnd = this.rnd;
      const bark = barkTexture();
      bark.repeat.set(2, 3);
      const trunkMat = new T.MeshStandardMaterial({ map: bark, color: 0xb09a82, roughness: 0.95 });
      const leafMat = new T.MeshLambertMaterial({ color: 0xffffff, emissive: 0x0c1808, emissiveIntensity: 0.7 });
      const leafFarMat = new T.MeshBasicMaterial({ color: 0xffffff });
      const trees = [];
      const addTree = (x, z, h, r) => trees.push({ x, z, h, r, y: this._heightAt(x, z) });
      // ring of meadow-edge trees, leaving the gate vista wedge open
      for (let i = 0; i < 260 && trees.length < 36; i++) {
        const a = rnd() * TAU;
        const toGate = Math.abs(Math.atan2(Math.sin(a + Math.PI / 2), Math.cos(a + Math.PI / 2)));
        if (toGate < 0.36) continue;
        const d = 42 + rnd() * 23;
        const h = 6.2 + rnd() * 2.6, r = 2.2 + rnd() * 1.4;
        addTree(Math.cos(a) * d, Math.sin(a) * d, h, r);
        if (rnd() < 0.4 && trees.length < 36) {
          const a2 = a + (rnd() - 0.5) * 0.10, d2 = d + 3.5 + rnd() * 4;
          addTree(Math.cos(a2) * d2, Math.sin(a2) * d2, h * (0.78 + rnd() * 0.18), r * (0.76 + rnd() * 0.2));
        }
      }
      // hero trees framing the vista, outside the fence
      addTree(-25.5, -27.0, 9.2, 4.4);
      addTree(27.5, -28.0, 8.4, 3.8);
      addTree(-31.0, -4.0, 7.8, 3.3);
      addTree(31.5, 2.0, 7.4, 3.1);
      addTree(-30.0, 17.0, 7.2, 3.1);
      addTree(29.0, 18.0, 7.0, 2.9);

      const trunkGeo = new T.CylinderGeometry(0.15, 0.34, 1, 9, 3);
      const trunkInst = new T.InstancedMesh(trunkGeo, trunkMat, trees.length);
      trunkInst.castShadow = true; trunkInst.receiveShadow = true;
      const blobGeo = new T.SphereGeometry(1, 16, 12);
      {
        const p = blobGeo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const k = 1 + 0.055 * Math.sin(x * 3.6 + y * 2.9) * Math.cos(z * 3.2 + y * 1.7) + 0.03 * Math.sin(x * 6.4 + z * 5.6 + 1.0);
          p.setXYZ(i, x * k, y * k * 0.94, z * k);
        }
        blobGeo.computeVertexNormals();
      }
      const nearBlobs = [], farBlobs = [];
      const palette = [C('#3d6b2f'), C('#4b7b34'), C('#58883a'), C('#66933f'), C('#507e38'), C('#72a046')];
      const dummy = new T.Object3D();
      let ti = 0;
      trees.forEach((t) => {
        const hero = t.h > 7.6;
        const trunkH = hero ? t.h * 0.6 : t.h * 0.52;
        dummy.position.set(t.x, t.y + trunkH / 2, t.z);
        dummy.rotation.set((rnd() - 0.5) * 0.05, rnd() * TAU, (rnd() - 0.5) * 0.07);
        const tr = 0.72 + t.r * 0.2;
        dummy.scale.set(tr, trunkH, tr);
        dummy.updateMatrix(); trunkInst.setMatrixAt(ti++, dummy.matrix);
        const cy = t.y + trunkH + t.r * 0.5;            // canopy centre height
        const nB = hero ? 11 : 7;
        for (let b = 0; b < nB; b++) {
          const isCore = b === 0;
          const ang = (b / (nB - 1)) * TAU + rnd() * 0.7;
          const rad = isCore ? 0 : t.r * (0.42 + rnd() * 0.28);
          const yy = isCore ? cy + t.r * 0.42 : cy + (rnd() - 0.42) * t.r * 0.62;
          const rr = isCore ? t.r * 0.84 : t.r * (0.44 + rnd() * 0.18);
          const c = palette[Math.floor(rnd() * palette.length)].clone();
          if (!isCore && yy < cy + t.r * 0.15) c.multiplyScalar(0.86);
          c.offsetHSL((rnd() - 0.5) * 0.015, (rnd() - 0.5) * 0.06, (rnd() - 0.5) * 0.05);
          nearBlobs.push({
            x: t.x + Math.cos(ang) * rad, y: yy, z: t.z + Math.sin(ang) * rad,
            sx: rr * (0.94 + rnd() * 0.2), sy: rr * (0.8 + rnd() * 0.2), sz: rr * (0.94 + rnd() * 0.2),
            ry: rnd() * TAU, col: c
          });
        }
      });
      trunkInst.count = ti; trunkInst.instanceMatrix.needsUpdate = true; trunkInst.frustumCulled = false;
      this.group.add(trunkInst);

      // distant treeline (unlit silhouettes, hazed per mood)
      for (let i = 0; i < 320; i++) {
        const a = rnd() * TAU, d = 88 + rnd() * 46;
        const toGate = Math.abs(Math.atan2(Math.sin(a + Math.PI / 2), Math.cos(a + Math.PI / 2)));
        if (toGate < 0.30) continue;
        const x = Math.cos(a) * d, z = Math.sin(a) * d, y = this._heightAt(x, z);
        const rr = 1.9 + rnd() * 1.5;
        const c = C('#2f4f3a').lerp(C('#44644c'), rnd() * 0.55);
        farBlobs.push({ x, y: y + rr * 0.75 + 0.5, z, sx: rr * (1 + rnd() * 0.45), sy: rr * (0.9 + rnd() * 0.35), sz: rr * (1 + rnd() * 0.45), ry: rnd() * TAU, col: c });
      }

      this.canopySets = [];
      const buildCanopy = (list, mat, unlit) => {
        const inst = new T.InstancedMesh(blobGeo, mat, list.length);
        inst.castShadow = false; inst.receiveShadow = false;
        const base = new Float32Array(list.length * 3), dist = new Float32Array(list.length), col = new T.Color();
        list.forEach((b, i) => {
          dummy.position.set(b.x, b.y, b.z);
          dummy.rotation.set(0, b.ry, 0);
          dummy.scale.set(b.sx, b.sy, b.sz);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix); inst.setColorAt(i, b.col);
          base[i * 3] = b.col.r; base[i * 3 + 1] = b.col.g; base[i * 3 + 2] = b.col.b;
          dist[i] = Math.hypot(b.x, b.z);
        });
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.frustumCulled = false;
        this.group.add(inst);
        this.canopySets.push({ inst, base, dist, unlit });
      };
      buildCanopy(nearBlobs, leafMat, false);
      buildCanopy(farBlobs, leafFarMat, true);
      this.treeCount = trees.length;
    }

    // ----- props: trough, hay, rocks -----------------------------------------
    _buildProps() {
      const wood = this.woodMat, rnd = this.rnd;
      const props = new T.Group(); this.group.add(props);
      // water trough
      const tr = new T.Group();
      const troughWood = new T.MeshStandardMaterial({ map: wood.map, color: 0x9c8062, roughness: 0.88 });
      const mk = (w, h, d, x, y, z, mat) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat || troughWood); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; tr.add(m); return m; };
      mk(2.3, 0.12, 0.78, 0, 0.16, 0);           // bottom
      mk(2.3, 0.44, 0.08, 0, 0.42, 0.36);       // front
      mk(2.3, 0.44, 0.08, 0, 0.42, -0.36);      // back
      mk(0.08, 0.44, 0.78, 1.13, 0.42, 0);       // ends
      mk(0.08, 0.44, 0.78, -1.13, 0.42, 0);
      mk(0.14, 0.2, 0.86, 0.95, 0.1, 0); mk(0.14, 0.2, 0.86, -0.95, 0.1, 0);
      const water = new T.Mesh(new T.PlaneGeometry(2.18, 0.66), new T.MeshPhysicalMaterial({
        color: 0x24454e, roughness: 0.06, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.6
      }));
      water.rotation.x = -Math.PI / 2; water.position.y = 0.56; tr.add(water);
      this.water = water;
      tr.position.set(-7.6, 0, -1.0); tr.rotation.y = 0.55;
      props.add(tr);

      // hay bales
      const hayTex = cloudyTexture(23, '#c9a25c', 420); hayTex.wrapS = hayTex.wrapT = T.RepeatWrapping; hayTex.repeat.set(2, 2);
      const hayMat = new T.MeshStandardMaterial({ map: hayTex, color: 0xe0c07a, roughness: 1 });
      const bale = (x, y, z, ry, tint) => {
        const m = new T.Mesh(new T.BoxGeometry(1.14, 0.56, 0.64), hayMat.clone());
        m.material.color.multiplyScalar(tint || 1);
        m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; props.add(m); return m;
      };
      bale(8.6, 0.28, -8.4, 0.32, 0.98); bale(9.75, 0.28, -8.72, 0.28, 0.9);
      bale(9.15, 0.84, -8.56, 0.42, 1.04); bale(7.2, 0.28, -9.6, 1.35, 0.94);

      // rocks
      const rockMat = new T.MeshStandardMaterial({ color: 0x9a958c, roughness: 0.95, flatShading: true });
      const rockGeo = new T.DodecahedronGeometry(1, 0);
      const rockPos = [[12.5, -6.2, 0.32], [-13.4, -3.0, 0.42], [-12.8, -3.7, 0.2], [5.6, 9.8, 0.26], [-4.2, 12.2, 0.22], [15.6, 2.4, 0.38], [-14.8, 5.5, 0.3]];
      rockPos.forEach(([x, z, s]) => {
        const m = new T.Mesh(rockGeo, rockMat); m.position.set(x, s * 0.35, z); m.scale.set(s * 1.25, s * 0.8, s); m.rotation.set(rnd(), rnd() * 3, rnd());
        m.castShadow = true; m.receiveShadow = true; props.add(m);
      });

      // a simple wooden signpost outside the gate
      const sign = new T.Group();
      const pole = new T.Mesh(new T.CylinderGeometry(0.055, 0.07, 1.8, 8), wood); pole.position.y = 0.9; pole.castShadow = true; sign.add(pole);
      const board = new T.Mesh(new T.BoxGeometry(0.86, 0.42, 0.05), wood); board.position.set(0, 1.52, 0.05); board.rotation.z = -0.04; board.castShadow = true; sign.add(board);
      const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
      const sx = cv.getContext('2d'); sx.fillStyle = '#6b4f35'; sx.fillRect(0, 0, 512, 256);
      sx.strokeStyle = 'rgba(240,220,190,0.85)'; sx.lineWidth = 6; sx.strokeRect(14, 14, 484, 228);
      sx.fillStyle = '#f3e4c8'; sx.textAlign = 'center'; sx.font = '600 82px Georgia, serif'; sx.fillText('EQUUS', 256, 118);
      sx.font = 'italic 42px Georgia, serif'; sx.fillStyle = 'rgba(243,228,200,0.8)'; sx.fillText('Willow Meadow', 256, 192);
      const st = new T.CanvasTexture(cv); st.colorSpace = T.SRGBColorSpace;
      const face = new T.Mesh(new T.PlaneGeometry(0.8, 0.38), new T.MeshStandardMaterial({ map: st, roughness: 0.85 }));
      face.position.set(0, 1.52, 0.079); face.rotation.z = -0.04; sign.add(face);
      sign.position.set(2.6, 0, -21.2); sign.rotation.y = Math.PI * 0.04;
      props.add(sign);
    }

    // ----- particles: pollen, fireflies, dust, hearts -------------------------
    _buildParticles() {
      const rnd = mulberry32(909);
      const P_VERT = `
        attribute float aPhase; attribute float aSize;
        uniform float uTime, uPx, uMode; uniform vec2 uWind;
        varying float vA;
        void main() {
          vec3 p = position;
          float ph = aPhase * 6.2831853;
          if (uMode < 0.5) {
            // pollen drifting on the breeze, wrapped in a 40 m box
            p.x += (uTime * 0.55 * uWind.x + sin(uTime * 0.23 + ph * 3.0) * 1.2 + sin(uTime * 0.61 + ph) * 0.35);
            p.z += (uTime * 0.55 * uWind.y + cos(uTime * 0.19 + ph * 2.3) * 1.2);
            p.y += sin(uTime * 0.37 + ph * 2.0) * 0.55 + sin(uTime * 0.83 + ph * 5.0) * 0.18;
            p.x = mod(p.x + 20.0, 40.0) - 20.0;
            p.z = mod(p.z + 20.0, 40.0) - 20.0;
            vA = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 1.3 + ph * 7.0));
          } else {
            // fireflies hovering low over the grass
            p.x += sin(uTime * 0.53 + ph * 2.0) * 0.9 + sin(uTime * 1.1 + ph) * 0.25;
            p.z += cos(uTime * 0.41 + ph * 1.6) * 0.9;
            p.y += sin(uTime * 0.77 + ph * 3.0) * 0.32;
            float blink = sin(uTime * 1.55 + ph * 9.0);
            vA = smoothstep(0.15, 0.95, blink);
          }
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uPx * (1.0 / max(0.1, -mv.z));
        }`;
      const P_FRAG = `
        precision highp float;
        uniform vec3 uColor; uniform float uOpacity;
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.04, d);
          a = a * a * vA * uOpacity;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`;
      // pollen
      const NP = 260, pp = new Float32Array(NP * 3), pA = new Float32Array(NP), pS = new Float32Array(NP);
      for (let i = 0; i < NP; i++) {
        pp[i * 3] = (rnd() - 0.5) * 40; pp[i * 3 + 1] = 0.25 + rnd() * 4.2; pp[i * 3 + 2] = (rnd() - 0.5) * 40;
        pA[i] = rnd(); pS[i] = 14 + rnd() * 26;
      }
      const pg = new T.BufferGeometry();
      pg.setAttribute('position', new T.BufferAttribute(pp, 3));
      pg.setAttribute('aPhase', new T.BufferAttribute(pA, 1));
      pg.setAttribute('aSize', new T.BufferAttribute(pS, 1));
      this.pollenUniforms = { uTime: { value: 0 }, uPx: { value: 1 }, uMode: { value: 0 }, uWind: { value: new T.Vector2(0.72, -0.35) }, uColor: { value: C('#ffe6b0') }, uOpacity: { value: 0.7 } };
      const pmat = new T.ShaderMaterial({ uniforms: this.pollenUniforms, vertexShader: P_VERT, fragmentShader: P_FRAG, transparent: true, depthWrite: false, blending: T.AdditiveBlending });
      this.pollen = new T.Points(pg, pmat); this.pollen.frustumCulled = false; this.group.add(this.pollen);

      // fireflies
      const NF = 110, fp = new Float32Array(NF * 3), fA = new Float32Array(NF), fS = new Float32Array(NF);
      for (let i = 0; i < NF; i++) {
        const a = rnd() * TAU, r = 2.5 + rnd() * 15.5;
        fp[i * 3] = Math.cos(a) * r; fp[i * 3 + 1] = 0.3 + rnd() * 1.5; fp[i * 3 + 2] = Math.sin(a) * r;
        fA[i] = rnd(); fS[i] = 60 + rnd() * 55;
      }
      const fg = new T.BufferGeometry();
      fg.setAttribute('position', new T.BufferAttribute(fp, 3));
      fg.setAttribute('aPhase', new T.BufferAttribute(fA, 1));
      fg.setAttribute('aSize', new T.BufferAttribute(fS, 1));
      this.fireflyUniforms = { uTime: { value: 0 }, uPx: { value: 1 }, uMode: { value: 1 }, uWind: { value: new T.Vector2(0, 0) }, uColor: { value: C('#e2ff96') }, uOpacity: { value: 0 } };
      const fmat = new T.ShaderMaterial({ uniforms: this.fireflyUniforms, vertexShader: P_VERT, fragmentShader: P_FRAG, transparent: true, depthWrite: false, blending: T.AdditiveBlending });
      this.fireflies = new T.Points(fg, fmat); this.fireflies.frustumCulled = false; this.fireflies.visible = false; this.group.add(this.fireflies);

      // dust puffs
      const dustTex = softDotTexture(64, 'rgba(255,255,255,0.9)', 0.5);
      this.dust = [];
      for (let i = 0; i < 30; i++) {
        const mat = new T.SpriteMaterial({ map: dustTex, color: 0xe3c696, transparent: true, opacity: 0, depthWrite: false });
        const sp = new T.Sprite(mat); sp.visible = false; sp.renderOrder = 3; this.group.add(sp);
        this.dust.push({ sp, mat, life: 0, max: 1, vel: new T.Vector3(), s0: 0.2, s1: 1, op: 0.3 });
      }
      this.dustNext = 0;
      // hearts
      const heartTex = heartTexture();
      this.hearts = [];
      for (let i = 0; i < 8; i++) {
        const mat = new T.SpriteMaterial({ map: heartTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, depthTest: true });
        const sp = new T.Sprite(mat); sp.visible = false; sp.renderOrder = 4; this.group.add(sp);
        this.hearts.push({ sp, mat, life: 0, max: 1.9, vel: new T.Vector3(), phase: 0, size: 0.32 });
      }
      this.heartNext = 0;
    }

    spawnDust(pos, strength) {
      const n = strength > 0.75 ? 3 : 2;
      for (let k = 0; k < n; k++) {
        const d = this.dust[this.dustNext]; this.dustNext = (this.dustNext + 1) % this.dust.length;
        d.life = 0.0001; d.max = 0.7 + Math.random() * 0.5 + strength * 0.3;
        d.sp.position.set(pos.x + (Math.random() - 0.5) * 0.22, 0.06 + Math.random() * 0.06, pos.z + (Math.random() - 0.5) * 0.22);
        d.vel.set((Math.random() - 0.5) * 0.55 + this.windDir.x * 0.25, 0.28 + Math.random() * 0.4 * (0.5 + strength), (Math.random() - 0.5) * 0.55 + this.windDir.y * 0.25);
        d.s0 = 0.16 + strength * 0.12; d.s1 = 0.8 + strength * 0.9 + Math.random() * 0.3;
        d.op = 0.16 + strength * 0.24;
        d.sp.visible = true;
      }
    }
    spawnHeart(pos) {
      const h = this.hearts[this.heartNext]; this.heartNext = (this.heartNext + 1) % this.hearts.length;
      h.life = 0.0001; h.max = 1.7 + Math.random() * 0.5;
      h.sp.position.copy(pos);
      h.vel.set((Math.random() - 0.5) * 0.25, 0.62 + Math.random() * 0.25, (Math.random() - 0.5) * 0.25);
      h.phase = Math.random() * TAU; h.size = 0.27 + Math.random() * 0.12;
      h.sp.visible = true;
    }

    // ----- mood --------------------------------------------------------------
    setMood(key) {
      const m = MOODS[key] || MOODS.golden;
      this.moodKey = key; this.mood = m;
      const sunDir = new T.Vector3(m.sunDir[0], m.sunDir[1], m.sunDir[2]).normalize();
      this.sunDir = sunDir;
      this.sun.position.copy(sunDir).multiplyScalar(58);
      this.sun.color.set(m.sunColor); this.sun.intensity = m.sunIntensity;
      this.hemi.color.set(m.hemiSky); this.hemi.groundColor.set(m.hemiGround); this.hemi.intensity = m.hemiIntensity;
      this.ambient.color.set(m.ambient); this.ambient.intensity = m.ambientIntensity;
      this.fill.position.set(7, 5.5, 10); this.fill.color.set(m.fillColor || '#ffd9bd'); this.fill.intensity = (m.fillIntensity !== undefined ? m.fillIntensity : 1.25);

      const setSky = (mat) => {
        const u = mat.uniforms;
        u.uTop.value.set(m.skyTop); u.uHorizon.value.set(m.skyHorizon); u.uMid.value.set(m.skyMid); u.uBottom.value.set(m.skyBottom);
        u.uSunColor.value.set(m.sunDisc); u.uSunGlow.value.set(m.sunGlow); u.uSunDir.value.copy(sunDir);
        u.uCloudLit.value.set(m.cloudLit); u.uCloudShade.value.set(m.cloudShade);
        u.uCloudAmount.value = m.cloudAmount; u.uCloudScale.value = m.cloudScale; u.uStars.value = m.stars; u.uMoon.value = m.moon;
      };
      setSky(this.skyMat); setSky(this.envSkyMat);
      // moon sits opposite-ish to the sun, so it is visible when looking past the horse toward the gate
      const moonDir = new T.Vector3(0.32, 0.10, -0.94).normalize();
      this.skyMat.uniforms.uMoonDir.value.copy(moonDir); this.envSkyMat.uniforms.uMoonDir.value.copy(moonDir);

      this.scene.fog = null;
      this._applyHaze(m);
      // grass palette
      const g = this.grassUniforms;
      const tint = C(m.grassTint);
      g.uTintA.value.set('#5c8a34').multiply(tint); g.uTintB.value.set('#97ae4e').multiply(tint);
      g.uTintC.value.set('#dfcb7c').lerp(C(m.grassTint2), 0.5).multiply(tint);
      const flowerMat = this.flowerMat;
      if (flowerMat) flowerMat.color.copy(C(m.grassTint).lerp(C('#ffffff'), 0.4)).multiplyScalar(key === 'dusk' ? 0.62 : 1);
      this.pollenUniforms.uColor.value.set(m.pollenColor); this.pollenVisible = m.pollen > 0.01;
      this.pollen.visible = this.pollenVisible;
      this.fireflies.visible = m.fireflies > 0.01; this.fireflyOpacity = m.fireflies;
      // lanterns
      const lamp = m.lamp;
      this.lanternLights.forEach((l) => { l.intensity = lamp * 34; });
      this.lanternGlassMat.emissiveIntensity = 0.25 + lamp * 6.5;
      this.lanternMat.emissiveIntensity = 0.05 + lamp * 1.1;
      // environment for PBR reflections
      const rt = this.pmrem.fromScene(this.envScene, 0.035, 0.1, 100);
      if (this._envRT) this._envRT.dispose();
      this._envRT = rt;
      this.scene.environment = rt.texture;
      this.scene.environmentIntensity = m.skyEnv;
      if (this.onMood) this.onMood(key, m);
    }

    _applyHaze(m) {
      const fogS = hexSrgb(m.fog), exp = m.exposure, D = m.fogDensity, tmp = new T.Color();
      const hz = (r) => 0.58 * (1 - Math.exp(-(D * r) * (D * r)));
      // terrain — vertex colours
      const ta = this.terrainAttr.array, tb = this.terrainBase, td = this.terrainDist;
      for (let i = 0, n = td.length; i < n; i++) {
        const h = hz(td[i]), j = i * 3;
        hazeOut(tmp, tb[j], tb[j + 1], tb[j + 2], h, fogS, exp);
        ta[j] = tmp.r; ta[j + 1] = tmp.g; ta[j + 2] = tmp.b;
      }
      this.terrainAttr.needsUpdate = true;
      // mountain silhouettes — unlit vertex colours
      this.mountainLayers.forEach((L) => {
        const h = Math.min(0.72, hz(L.R) * 1.15), arr = L.attr.array;
        hazeOut(tmp, L.bot[0], L.bot[1], L.bot[2], h, fogS, exp);
        const bx = tmp.r, by = tmp.g, bz = tmp.b;
        hazeOut(tmp, L.top[0], L.top[1], L.top[2], h, fogS, exp);
        for (let i = 0, n = arr.length / 3; i < n; i += 2) {
          arr[i * 3] = bx; arr[i * 3 + 1] = by; arr[i * 3 + 2] = bz;
          arr[i * 3 + 3] = tmp.r; arr[i * 3 + 4] = tmp.g; arr[i * 3 + 5] = tmp.b;
        }
        L.attr.needsUpdate = true;
      });
      // tree canopies — per-instance haze (near trees are lit, far treeline is unlit)
      this.canopySets.forEach((set) => {
        const icol = set.inst.instanceColor; if (!icol) return;
        const arr = icol.array, base = set.base, dist = set.dist;
        for (let i = 0, n = dist.length; i < n; i++) {
          const h = set.unlit ? Math.min(0.62, hz(dist[i]) * 1.15) : 0.0;
          const j = i * 3;
          hazeOut(tmp, base[j], base[j + 1], base[j + 2], h, fogS, exp);
          arr[j] = tmp.r; arr[j + 1] = tmp.g; arr[j + 2] = tmp.b;
        }
        icol.needsUpdate = true;
      });
    }

    // ----- per-frame update ---------------------------------------------------
    update(dt, t, camera) {
      this.time = t;
      const m = this.mood;
      // gusty breeze
      const gust = 0.42 + 0.34 * Math.sin(t * 0.31) + 0.16 * Math.sin(t * 0.83 + 1.4) + 0.08 * Math.sin(t * 1.9 + 0.3);
      this.gust = clamp(gust, 0, 1);
      const wa = Math.atan2(m.windDir[1], m.windDir[0]) + 0.16 * Math.sin(t * 0.07);
      this.windDir.set(Math.cos(wa), Math.sin(wa));
      this.windStrength = m.windStrength;
      if (camera) { this.sky.position.copy(camera.position); }
      this.skyMat.uniforms.uTime.value = t;
      // grass
      const gu = this.grassUniforms;
      gu.uTime.value = t; gu.uWind.value.copy(this.windDir); gu.uGust.value = this.gust * m.windStrength;
      // flowers lean with the same breeze (cheap: rotate the whole instanced mesh a hair)
      if (this.flowers) this.flowers.rotation.set(Math.sin(t * 0.9) * 0.006 * m.windStrength * this.windDir.y, 0, -Math.sin(t * 0.9) * 0.008 * m.windStrength * this.windDir.x);
      // particles
      const px = this.renderer.getPixelRatio() * (window.innerHeight || 800) / 800;
      for (const u of [this.pollenUniforms, this.fireflyUniforms]) {
        u.uTime.value = t; u.uPx.value = px * 0.7;
      }
      this.pollenUniforms.uWind.value.copy(this.windDir).multiplyScalar(0.5 + m.windStrength * 0.6);
      this.pollenUniforms.uOpacity.value = m.pollen * (0.55 + 0.25 * this.gust);
      if (this.fireflies.visible) {
        this.fireflyUniforms.uOpacity.value = this.fireflyOpacity;
        this.fireflyUniforms.uMode.value = 1;
      }
      // dust
      for (const d of this.dust) {
        if (d.life <= 0) continue;
        d.life += dt;
        const k = d.life / d.max;
        if (k >= 1) { d.life = 0; d.sp.visible = false; continue; }
        d.sp.position.addScaledVector(d.vel, dt);
        d.vel.multiplyScalar(Math.exp(-1.6 * dt)); d.vel.x += this.windDir.x * 0.25 * dt; d.vel.z += this.windDir.y * 0.25 * dt;
        const s = lerp(d.s0, d.s1, Math.sqrt(k));
        d.sp.scale.set(s, s * 0.82, 1);
        d.mat.opacity = d.op * Math.sin(Math.PI * Math.min(1, k * 1.15)) * (1 - k * 0.35);
      }
      // hearts
      for (const h of this.hearts) {
        if (h.life <= 0) continue;
        h.life += dt;
        const k = h.life / h.max;
        if (k >= 1) { h.life = 0; h.sp.visible = false; continue; }
        h.sp.position.addScaledVector(h.vel, dt * (1 - k * 0.5));
        h.sp.position.x += Math.cos(h.phase + h.life * 2.4) * 0.32 * dt;
        const s = h.size * (0.5 + 0.65 * Math.min(1, k * 3.2)) * (1 + 0.08 * Math.sin(h.life * 6.0 + h.phase));
        h.sp.scale.set(s, s, 1);
        h.mat.opacity = Math.min(1, k * 5) * (1 - sstep(0.62, 1.0, k));
      }
      // lantern flicker
      if (m.lamp > 0.05) {
        const fl = 1 + 0.06 * Math.sin(t * 11.3) + 0.04 * Math.sin(t * 23.7 + 1.0);
        this.lanternLights.forEach((l) => { l.intensity = m.lamp * 26 * fl; });
        this.lanternGlassMat.emissiveIntensity = 0.25 + m.lamp * 6.5 * fl;
      }
      // subtle water shimmer
      if (this.water) {
        this.water.material.roughness = 0.055 + 0.02 * Math.sin(t * 1.7);
      }
    }
  }

  window.EquusWorld = EquusWorld;
  window.EQUUS_MOODS = MOODS;
})();
