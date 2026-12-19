/* EQUUS — application: renderer, camera, input, UI wiring, sound events. */
(function () {
  'use strict';
  const T = THREE;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const damp = (cur, target, lambda, dt) => lerp(cur, target, 1 - Math.exp(-lambda * dt));
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const params = new URLSearchParams(location.search);

  const GAIT_SEQ = ['stand', 'walk', 'trot', 'canter', 'gallop'];
  const MOOD_SEQ = ['golden', 'morning', 'noon', 'dusk'];
  const CAM_SEQ = ['portrait', 'profile', 'closeup', 'pasture'];
  const CAMS = {
    portrait: { label: 'Portrait', az: 0.54, el: 0.105, dist: 6.2, fov: 31, targetH: 1.04, ahead: 0.16, mode: 'horse', bias: 0.24 },
    profile: { label: 'Profile', az: 1.36, el: 0.06, dist: 6.3, fov: 31, targetH: 1.0, ahead: 0.1, mode: 'horse', bias: 0.42 },
    closeup: { label: 'Close-up', az: 0.6, el: 0.045, dist: 2.55, fov: 27, targetH: 1.5, ahead: 0.0, mode: 'head', bias: 0.0 },
    pasture: { label: 'Pasture', az: 0.44, el: 0.235, dist: 12.8, fov: 36, targetH: 1.3, ahead: 0.45, mode: 'horse', bias: 0.25 }
  };
  const BOND = {
    thresholds: [0, 20, 45, 70, 90],
    names: ['Curious', 'Friendly', 'Trusting', 'Devoted', 'Kindred'],
    notes: [
      'Click Juniper to pet her, or offer a carrot.',
      'She leans into your hand now. Try a carrot.',
      'Her ears soften whenever you come near.',
      'She watches you from across the meadow.',
      'Two hearts, one meadow. She is completely at ease.'
    ]
  };
  const ICONS = {
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20.6c-4.8-3.4-8.4-6.1-8.4-10A4.85 4.85 0 0 1 12 7.5a4.85 4.85 0 0 1 8.4 3.1c0 3.9-3.6 6.6-8.4 10z"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="6" width="17" height="13" rx="3"/><circle cx="12" cy="12.5" r="3.2"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    palette: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5c-4.8 0-8.5 3.7-8.5 8.4 0 4.7 3.7 8.6 8.5 8.6 1.3 0 2-.8 2-1.7 0-.5-.2-.9-.4-1.2-.2-.4-.4-.7-.4-1.2 0-.9.7-1.6 1.6-1.6h1.7c2.2 0 3.9-1.7 3.9-4.1 0-4.2-3.7-7.2-8.4-7.2z"/><circle cx="8" cy="11" r="1" fill="currentColor"/><circle cx="11.5" cy="8" r="1" fill="currentColor"/><circle cx="15.6" cy="9.8" r="1" fill="currentColor"/></svg>'
  };

  class EquusApp {
    constructor() {
      this.canvas = $('#scene');
      this.state = {
        gait: 'stand', coat: 'chestnut', mood: 'golden', preset: 'portrait',
        sound: true, uiHidden: false, bond: 0, bondLevel: 1, helpOpen: false,
        sheetOpen: false
      };
      this.keys = new Set();
      this.touchSteer = 0;
      this.paused = false;
      this.simTime = 0;
      this.frame = 0;
      this.last = performance.now();
      this.idleTime = 0;
      this.perfAcc = 0; this.perfN = 0; this.perfAdjusted = 0;
      this.toastTimer = 0;
      this.pointers = new Map();
      this.drag = null;
      this.pinch = null;
      this.hoverActive = false;
      this.lastHover = 0;
      this.shake = 0;
      this.tmpV = new T.Vector3(); this.tmpV2 = new T.Vector3(); this.tmpV3 = new T.Vector3();
      this.ray = new T.Raycaster();
      this._bindUI();
    }

    // =========================================================================
    // Boot
    // =========================================================================
    async boot() {
      const bar = $('#loaderBar'), step = $('#loaderStep');
      const setProgress = (p, msg) => { bar.style.width = p + '%'; if (msg) step.textContent = msg; };
      const nextFrame = () => new Promise((res) => requestAnimationFrame(() => setTimeout(res, 30)));
      this.setProgress = setProgress;
      try {
        setProgress(8, 'Waking the meadow…');
        await nextFrame();
        // ---- renderer
        const renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
        this.renderer = renderer;
        renderer.outputColorSpace = T.SRGBColorSpace;
        renderer.toneMapping = T.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.02;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = T.PCFSoftShadowMap;
        let gpuName = '';
        try {
          const gl = renderer.getContext();
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          gpuName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
        } catch (e) { /* ignore */ }
        this.isSoftware = /swiftshader|llvmpipe|software|basic render/i.test(gpuName);
        this.isMobile = matchMedia('(max-width: 860px)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
        this.dpr = params.get('dpr') ? +params.get('dpr') : Math.min(window.devicePixelRatio || 1, this.isSoftware ? 1 : (this.isMobile ? 1.7 : 2));
        renderer.setPixelRatio(this.dpr);
        this.scene = new T.Scene();
        this.camera = new T.PerspectiveCamera(32, innerWidth / innerHeight, 0.08, 950);
        this.camera.position.set(3.6, 2.0, 6.0);
        setProgress(22, 'Grooming Juniper…');
        await nextFrame();

        // ---- horse
        this.horse = await EquusHorse.create(renderer);
        this.scene.add(this.horse.group);
        setProgress(48, 'Painting the evening sky…');
        await nextFrame();

        // ---- world
        this.world = new EquusWorld(renderer, this.scene);
        this.world.onMood = null;
        setProgress(72, 'Tuning the light…');
        await nextFrame();

        // ---- post-processing
        this.setupPost();
        this.onResize();
        addEventListener('resize', () => this.onResize());
        window.visualViewport && visualViewport.addEventListener('resize', () => this.onResize());

        // ---- audio
        this.audio = new EquusAudio();
        this.audio.setMood(this.state.mood, true);

        // ---- camera start
        this.applyCam(this.state.preset, true);
        this.cam.az = this.cam.tAz; this.cam.el = this.cam.tEl; this.cam.dist = this.cam.tDist; this.cam.fov = this.cam.tFov;
        this.cam.target.set(0, 1.03, 0);
        this.updateCamera(0.016, true);

        // ---- UI sync
        this.buildHearts();
        this.syncBondUI(false);
        this.applyMoodVisuals(this.state.mood);

        // ---- fonts & warm-up render
        setProgress(86, 'Letting Juniper out…');
        try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]); } catch (e) { /* ignore */ }
        await nextFrame();
        if (this.horse.setPose && params.get('pose')) {
          const [g, ph] = params.get('pose').split(':');
          this.horse.autoGraze = false; this.horse.setPose(g, +(ph || 0));
          if (params.get('cam')) this.applyCam(params.get('cam'), true);
        }
        this.update(0.016);
        this.render();
        await nextFrame();
        setProgress(100, 'Welcome to Willow Meadow');
        await new Promise((r) => setTimeout(r, 260));
        $('#loader').classList.add('done');
        document.body.classList.add('ready');
        this.ready = true;
        this.last = performance.now();
        this._loop = this._loop.bind(this);
        requestAnimationFrame(this._loop);
        this.exposeDebug();
      } catch (err) {
        console.error('[EQUUS] startup failed', err);
        this._bootError = err;
        this.showFallback();
      }
    }
    showFallback() {
      const l = $('#loader'); if (l) l.classList.add('done');
      const f = $('#fallback'); if (f) f.classList.add('show');
      window.EQUUS = window.EQUUS || {}; window.EQUUS.error = String((this._bootError && this._bootError.message) || 'startup failed');
    }

    setupPost() {
      const wantPost = params.get('post');
      this.usePost = wantPost === '1' || (wantPost !== '0' && !this.isSoftware);
      this.composer = null; this.bloomPass = null;
      if (!this.usePost || typeof T.EffectComposer !== 'function') { this.usePost = false; return; }
      try {
        const w = Math.floor(innerWidth * this.dpr), h = Math.floor(innerHeight * this.dpr);
        const rt = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, samples: 4, depthBuffer: true });
        const composer = new T.EffectComposer(this.renderer, rt);
        const renderPass = new T.RenderPass(this.scene, this.camera);
        const bloom = new T.UnrealBloomPass(new T.Vector2(w, h), 0.3, 0.62, 0.86);
        const output = new T.OutputPass();
        composer.addPass(renderPass); composer.addPass(bloom); composer.addPass(output);
        this.composer = composer; this.bloomPass = bloom; this.renderPass = renderPass;
        const m = this.world.mood;
        bloom.strength = m.bloomStrength; bloom.radius = m.bloomRadius; bloom.threshold = m.bloomThreshold;
      } catch (e) {
        console.warn('[EQUUS] post-processing unavailable, falling back to direct render', e);
        this.usePost = false; this.composer = null; this.bloomPass = null;
      }
    }
    onResize() {
      const w = innerWidth, h = innerHeight;
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      // widen lens a little in portrait orientation so Juniper stays in frame
      this.camera.updateProjectionMatrix();
      if (this.composer) {
        this.composer.setPixelRatio(this.dpr);
        this.composer.setSize(w, h);
      }
      if (this.world && this.world.pollenUniforms) {
        this.pxScale = this.dpr * h / 800;
      }
    }
    _loop(now) {
      requestAnimationFrame(this._loop);
      const raw = (now - this.last) / 1000;
      this.last = now;
      if (this.paused) return;
      const dt = clamp(isFinite(raw) ? raw : 0.016, 0.001, 0.05);
      this.update(dt);
      this.render();
      // adaptive quality: if the device struggles, drop post-processing / DPR once
      this.perfAcc += raw; this.perfN++;
      if (this.perfN >= 100) {
        const avg = this.perfAcc / this.perfN; this.perfAcc = 0; this.perfN = 0;
        if (avg > 0.044 && this.perfAdjusted < 2 && !params.get('post')) {
          this.perfAdjusted++;
          if (this.usePost) {
            this.usePost = false; this.composer = null; this.bloomPass = null;
          } else if (this.dpr > 1.05) {
            this.dpr = 1; this.onResize();
          }
        }
      }
    }
    render() {
      if (this.usePost && this.composer) this.composer.render();
      else this.renderer.render(this.scene, this.camera);
    }

    // =========================================================================
    // Simulation step
    // =========================================================================
    update(dt) {
      const h = this.horse, w = this.world;
      this.simTime += dt;
      this.frame++;
      if (this.idleTime < 1e6) this.idleTime += dt;
      // ---- steering (camera-relative left/right)
      let rawSteer = 0;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rawSteer -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rawSteer += 1;
      rawSteer += this.touchSteer;
      rawSteer = clamp(rawSteer, -1, 1);
      if (rawSteer !== 0 && h.gait === 'stand' && !h.jumping) this.setGait('walk', true);
      const camAz = this.cam.az;
      const tangentDot = Math.cos(h.yaw) * Math.cos(camAz) + Math.sin(h.yaw) * Math.sin(camAz);
      h.steerInput = rawSteer * (tangentDot >= 0 ? 1 : -1);

      // ---- wind on the horse's mane & tail
      h.wind.x = w.windDir.x * 0.72 * w.windStrength;
      h.wind.z = w.windDir.y * 0.72 * w.windStrength;
      h.wind.gust = w.gust === undefined ? 0.5 : w.gust;
      h.wind.gustGain = 1;

      // ---- advance horse
      h.update(dt);
      this._handleEvents();
      // ---- camera, world
      this.updateCamera(dt, false);
      w.update(dt, this.simTime, this.camera);
      if (this.audio) this.audio.update(dt);
      // ---- UI readouts
      const kmh = Math.round(h.getSpeedKmh());
      if (kmh !== this._lastKmh) { this._lastKmh = kmh; const el = $('#speedVal'); if (el) el.textContent = String(kmh); }
      if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) $('#toast').classList.remove('show'); }
    }

    _handleEvents() {
      const h = this.horse, w = this.world, a = this.audio;
      if (!h.events.length) return;
      const evs = h.events.splice(0, h.events.length);
      for (const ev of evs) {
        switch (ev.type) {
          case 'hoof': {
            if (a) a.hoof(ev.strength, false);
            if (ev.strength > 0.5 && !h.jumping) {
              h.getHoofWorld(ev.leg, this.tmpV);
              w.spawnDust(this.tmpV, ev.strength);
            }
            break;
          }
          case 'nicker': if (a) a.nicker(!!ev.soft); break;
          case 'chew': if (a) a.crunch(); break;
          case 'treat_done': {
            this.addBond(14);
            this.showToast('Juniper loved that carrot', 'heart');
            break;
          }
          case 'jump': if (a) a.jump(); break;
          case 'landed': {
            if (a) a.landed(ev.strength || 0.8);
            const p = this.tmpV.set(h.pos.x, 0.05, h.pos.z + 0.2);
            w.spawnDust(p, 0.8); w.spawnDust(this.tmpV2.set(h.pos.x + 0.3, 0.05, h.pos.z - 0.2), 0.6);
            w.spawnDust(this.tmpV3.set(h.pos.x - 0.3, 0.05, h.pos.z + 0.1), 0.6);
            this.shake = Math.max(this.shake, 0.05);
            break;
          }
          case 'snort': if (a) a.snort(); break;
          default: break;
        }
      }
    }

    // =========================================================================
    // Camera
    // =========================================================================
    applyCam(key, silent) {
      const c = CAMS[key]; if (!c) return;
      if (!this.cam) {
        this.cam = { az: c.az, el: c.el, dist: c.dist, fov: c.fov, targetH: c.targetH, ahead: c.ahead, mode: c.mode, bias: c.bias,
          tAz: c.az, tEl: c.el, tDist: c.dist, tFov: c.fov, tTargetH: c.targetH, tAhead: c.ahead, tMode: c.mode, tBias: c.bias,
          target: new T.Vector3(0, c.targetH, 0), preset: key, free: false };
      } else {
        const cam = this.cam;
        cam.preset = key; cam.free = false;
        const az = cam.az;
        // keep the current azimuth as the base for smooth relative travel, aiming for the nearest equivalent angle
        let d = ((c.az - az + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        cam.tAz = az + d; cam.tEl = c.el; cam.tDist = c.dist; cam.tFov = c.fov; cam.tTargetH = c.targetH; cam.tAhead = c.ahead; cam.tMode = c.mode; cam.tBias = c.bias;
        if (key === 'closeup' || cam.mode === 'head') cam.tDist = c.dist;
      }
      this.state.preset = key;
      this.syncCamUI();
      if (!silent) {
        this.showToast(c.label + ' view', 'camera');
        if (this.audio) this.audio.click();
      }
    }
    cycleCam(dir) {
      const cur = this.cam.preset || 'portrait';
      const i = CAM_SEQ.indexOf(cur);
      this.applyCam(CAM_SEQ[(i + (dir || 1) + CAM_SEQ.length) % CAM_SEQ.length]);
    }
    setFree() {
      const cam = this.cam;
      if (cam.preset !== null) {
        cam.preset = null; cam.free = true;
        this.state.preset = null;
        this.syncCamUI();
      }
    }
    updateCamera(dt, snap) {
      const cam = this.cam, h = this.horse;
      const lam = snap ? 1000 : 5.2;
      // when a preset requests a target mode change, damp it
      cam.mode = this._dampMode(cam.mode, cam.tMode, dt, snap);
      cam.az = damp(cam.az, cam.tAz, snap ? 1000 : 3.2, dt);
      cam.el = damp(cam.el, cam.tEl, snap ? 1000 : 3.2, dt);
      cam.dist = damp(cam.dist, cam.tDist, snap ? 1000 : 3.4, dt);
      cam.fov = damp(cam.fov, cam.tFov, snap ? 1000 : 3.4, dt);
      cam.targetH = damp(cam.targetH, cam.tTargetH, snap ? 1000 : 3.0, dt);
      cam.ahead = damp(cam.ahead, cam.tAhead, snap ? 1000 : 3.0, dt);
      cam.bias = damp(cam.bias, cam.tBias, snap ? 1000 : 3.0, dt);
      // desired focus
      const fwdX = Math.sin(h.yaw), fwdZ = Math.cos(h.yaw);
      const aheadK = cam.mode === 'head' ? 0 : cam.ahead * (0.35 + 0.65 * h.move);
      this.tmpV.set(h.pos.x + fwdX * aheadK, cam.mode === 'head' ? 1.45 : (cam.targetH - 0.5 + 0.5) + (this.horse.pos.y || 0), h.pos.z + fwdZ * aheadK);
      if (cam.mode === 'head') {
        h.getHeadWorld(this.tmpV2);
        this.tmpV.set(this.tmpV2.x, this.tmpV2.y - 0.1, this.tmpV2.z + 0.08);
      } else {
        this.tmpV.y = cam.targetH + (this.horse._jumpY || 0) * 0.35;
      }
      cam.target.x = damp(cam.target.x, this.tmpV.x, snap ? 1000 : (cam.mode === 'head' ? 9 : 4.6), dt);
      cam.target.y = damp(cam.target.y, this.tmpV.y, snap ? 1000 : (cam.mode === 'head' ? 9 : 4.6), dt);
      cam.target.z = damp(cam.target.z, this.tmpV.z, snap ? 1000 : (cam.mode === 'head' ? 9 : 4.6), dt);
      // gentle drift when idle so the scene never feels static
      const drift = (this.idleTime > 5 && cam.preset) ? Math.sin(this.simTime * 0.09) * 0.045 * Math.min(1, (this.idleTime - 5) / 6) : 0;
      const az = cam.az + drift, el = cam.el;
      const aspect = innerWidth / Math.max(1, innerHeight);
      const widthScale = clamp(innerWidth, 320, 1600);
      const mob = innerWidth <= 860;
      const bias = cam.mode === 'head' ? 0 : (mob ? 0.0 : cam.bias * clamp((widthScale - 760) / 700, 0.25, 1));
      const rx = Math.cos(az), rz = -Math.sin(az);
      const distScale = cam.mode === 'head' ? 1 : (aspect < 1.25 ? clamp(1.2 / aspect, 1, 1.55) : 1);
      const dist = cam.dist * distScale;
      const dirX = Math.sin(az) * Math.cos(el), dirY = Math.sin(el), dirZ = Math.cos(az) * Math.cos(el);
      const lx = cam.target.x + rx * bias, ly = cam.target.y, lz = cam.target.z + rz * bias;
      let cx = lx + dirX * dist, cy = ly + dirY * dist, cz = lz + dirZ * dist;
      // never let the camera sink under the meadow
      cy = Math.max(cy, 0.22);
      if (this.shake > 0.001) {
        const s = this.shake;
        cx += Math.sin(this.simTime * 71) * s; cy += Math.sin(this.simTime * 93 + 1) * s; cz += Math.cos(this.simTime * 57) * s;
        this.shake *= Math.exp(-7 * dt);
      }
      this.camera.position.set(cx, cy, cz);
      if (Math.abs(this.camera.fov - cam.fov) > 0.01) { this.camera.fov = cam.fov; this.camera.updateProjectionMatrix(); }
      this.camera.lookAt(lx, ly, lz);
    }
    _dampMode(cur, target, dt, snap) {
      // modes only switch instantly (horse <-> head); the target damping hides the cut
      return target;
    }
    applyPreset(key) { this.applyCam(key); }

    // =========================================================================
    // Mood / coat / gait
    // =========================================================================
    applyMoodVisuals(key, announce) {
      const m = this.world.mood;
      this.renderer.toneMappingExposure = m.exposure;
      if (this.bloomPass) { this.bloomPass.strength = m.bloomStrength; this.bloomPass.radius = m.bloomRadius; this.bloomPass.threshold = m.bloomThreshold; }
      document.documentElement.style.setProperty('--vig', clamp(m.vignette * 2.4, 0.45, 1).toFixed(2));
      this.state.mood = key;
      $$('#moods .chip').forEach((b) => b.classList.toggle('active', b.dataset.mood === key));
      const mn = $('#moodName'); if (mn) mn.textContent = m.label;
      document.body.dataset.mood = key;
      if (this.audio) this.audio.setMood(key);
    }
    setMood(key, announce) {
      if (!key || key === this.state.mood) return;
      this.world.setMood(key);
      this.applyMoodVisuals(key);
      if (this.audio) this.audio.click();
      if (announce !== false) this.showToast(this.world.mood.label + ' · ' + this.world.mood.sub, 'sun');
    }
    cycleMood(dir) {
      const i = MOOD_SEQ.indexOf(this.state.mood);
      this.setMood(MOOD_SEQ[(i + (dir || 1) + MOOD_SEQ.length) % MOOD_SEQ.length]);
    }
    setCoat(key, silent) {
      const pal = window.EQUUS_COATS[key]; if (!pal) return;
      this.horse.setCoat(key);
      this.state.coat = key;
      $$('#swatches .swatch').forEach((b) => b.classList.toggle('active', b.dataset.coat === key));
      const cn = $('#coatName'); if (cn) cn.textContent = pal.label;
      if (this.audio && !silent) this.audio.click();
    }
    setGait(name, silent) {
      if (!GAIT_SEQ.includes(name)) return;
      const changed = this.horse.setGait(name);
      this.state.gait = name;
      $$('#gaitBtns .gait-btn').forEach((b) => b.classList.toggle('active', b.dataset.gait === name));
      if (this.audio && !silent && changed) this.audio.click();
    }
    stepGait(dir) {
      const i = GAIT_SEQ.indexOf(this.horse.gait);
      const next = GAIT_SEQ[clamp(i + dir, 0, GAIT_SEQ.length - 1)];
      if (next !== this.horse.gait) this.setGait(next);
    }
    resetAll() {
      this.horse.reset();
      this.setGait('stand', true);
      this.applyCam('portrait', true);
      this.idleTime = 0;
      this.showToast('Back at the gate', 'check');
    }

    // =========================================================================
    // Bond / hearts
    // =========================================================================
    buildHearts() {
      const box = $('#hearts'); box.innerHTML = '';
      for (let i = 0; i < 5; i++) {
        const s = document.createElement('span'); s.className = 'heart';
        s.innerHTML = '<svg viewBox="0 0 24 24"><path class="fill" d="M12 20.6c-4.8-3.4-8.4-6.1-8.4-10A4.85 4.85 0 0 1 12 7.5a4.85 4.85 0 0 1 8.4 3.1c0 3.9-3.6 6.6-8.4 10z" fill="currentColor" fill-opacity="0.14"/></svg>';
        box.appendChild(s);
      }
    }
    bondLevelFor(pts) {
      let lv = 1;
      for (let i = 0; i < BOND.thresholds.length; i++) if (pts >= BOND.thresholds[i]) lv = i + 1;
      return lv;
    }
    addBond(pts) {
      const prevLevel = this.state.bondLevel;
      this.state.bond = clamp(this.state.bond + pts, 0, 100);
      const lv = this.bondLevelFor(this.state.bond);
      this.state.bondLevel = lv;
      this.syncBondUI(lv > prevLevel, true);
      if (lv > prevLevel) {
        this.showToast('Bond level ' + lv + ' · ' + BOND.names[lv - 1], 'heart');
        if (this.audio) this.audio.chime(lv);
        this.spawnHearts(5);
        const hEls = $$('#hearts .heart'); hEls.forEach((el, i) => { if (i < lv) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); } });
      }
    }
    syncBondUI(pop, bump) {
      const lv = this.state.bondLevel, pts = this.state.bond;
      const lo = BOND.thresholds[lv - 1], hi = lv < 5 ? BOND.thresholds[lv] : 100;
      const frac = lv >= 5 ? 1 : clamp((pts - lo) / (hi - lo), 0, 1);
      $$('#hearts .heart').forEach((el, i) => {
        const f = el.querySelector('.fill');
        const fill = i < lv - 1 ? 1 : i === lv - 1 ? 0.14 + 0.86 * Math.max(frac, 0.0) : 0.14;
        f.setAttribute('fill-opacity', fill.toFixed(2));
        el.style.opacity = i < lv ? '1' : '0.55';
        if (pop && i === lv - 1) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
      });
      $('#bondLevel').textContent = 'Level ' + lv + ' · ' + BOND.names[lv - 1];
      $('#bondNote').textContent = BOND.notes[lv - 1];
    }
    spawnHearts(n) {
      const h = this.horse, w = this.world;
      h.getHeartOriginWorld(this.tmpV);
      const base = this.tmpV.clone();
      for (let i = 0; i < n; i++) {
        w.spawnHeart(this.tmpV2.set(base.x + (Math.random() - 0.5) * 0.5, base.y + Math.random() * 0.25, base.z + (Math.random() - 0.5) * 0.5));
        const hrt = w.hearts[(w.heartNext - 1 + w.hearts.length) % w.hearts.length];
        hrt.vel.x += (Math.random() - 0.5) * 0.35;
      }
    }

    // =========================================================================
    // Actions
    // =========================================================================
    doPet(fromClick) {
      if (!this.horse.pet(this.camera.position)) return false;
      this.addBond(7);
      this.spawnHearts(fromClick ? 3 : 4);
      if (fromClick && this.audio) this.audio.click();
      const btn = fromClick ? null : $('#btnPet');
      if (btn) { btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse'); }
      this.idleTime = Math.min(this.idleTime, 1);
      return true;
    }
    doTreat() {
      if (!this.horse.treat(this.camera.position)) return false;
      const btn = $('#btnTreat');
      if (btn) { btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse'); }
      this.idleTime = Math.min(this.idleTime, 1);
      return true;
    }
    doJump() {
      if (!this.horse.jump()) return false;
      const btn = $('#btnJump');
      if (btn) { btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse'); }
      return true;
    }
    toggleSound(force) {
      const on = force !== undefined ? force : !this.state.sound;
      this.state.sound = on;
      if (this.audio) { this.audio.unlock(); this.audio.setEnabled(on); if (on) this.audio.resume(); }
      const b = $('#btnSound');
      b.classList.toggle('is-off', !on);
      b.dataset.tip = on ? 'Sound on · M' : 'Sound off · M';
      if (on) this.showToast('Sound on', 'sun'); else this.showToast('Sound off', 'sun');
    }
    toggleUI(force) {
      const hidden = force !== undefined ? force : !this.state.uiHidden;
      this.state.uiHidden = hidden;
      document.body.classList.toggle('ui-hidden', hidden);
      const ui = $('#ui'); if (ui) ui.classList.toggle('ui-hidden', hidden);
      if (hidden) { this.state.sheetOpen = false; document.body.classList.remove('sheet-open'); this.hideTip(); }
    }
    openHelp(open) {
      this.state.helpOpen = open;
      $('#helpModal').classList.toggle('open', open);
      if (open) { this.hideTip(); if (this.audio) this.audio.click(); }
    }
    toggleSheet(force) {
      this.state.sheetOpen = force !== undefined ? force : !this.state.sheetOpen;
      document.body.classList.toggle('sheet-open', this.state.sheetOpen);
      if (this.audio) this.audio.click();
    }

    // =========================================================================
    // Toasts & tooltips
    // =========================================================================
    showToast(msg, icon) {
      const el = $('#toast');
      $('#toastMsg').textContent = msg;
      $('#toastIco').innerHTML = ICONS[icon] || ICONS.check;
      el.classList.add('show');
      this.toastTimer = 2.7;
    }
    tipShow(text, x, y) {
      const tip = $('#tooltip');
      if (this._tipText !== text) {
        this._tipText = text;
        tip.innerHTML = '<span class="dot"></span><span>' + text + '</span>';
      }
      tip.style.left = Math.round(x) + 'px';
      tip.style.top = Math.round(y) + 'px';
      tip.classList.add('show');
      this._tipShown = true;
    }
    hideTip() {
      const tip = $('#tooltip');
      if (this._tipShown) { tip.classList.remove('show'); this._tipShown = false; }
    }

    // =========================================================================
    // Input
    // =========================================================================
    _bindUI() {
      // gait dock
      $$('#gaitBtns .gait-btn').forEach((b) => b.addEventListener('click', () => { this.setGait(b.dataset.gait); this.idleTime = 0; }));
      // coats
      $$('#swatches .swatch').forEach((b) => b.addEventListener('click', () => { this.setCoat(b.dataset.coat); this.idleTime = 0; }));
      // moods
      $$('#moods .chip').forEach((b) => b.addEventListener('click', () => { this.setMood(b.dataset.mood); this.idleTime = 0; }));
      // cameras
      $$('#cams .chip').forEach((b) => b.addEventListener('click', () => { this.applyCam(b.dataset.cam); this.idleTime = 0; }));
      // top buttons
      $('#btnSound').addEventListener('click', () => this.toggleSound());
      $('#btnHide').addEventListener('click', () => this.toggleUI(true));
      $('#btnHelp').addEventListener('click', () => this.openHelp(true));
      $('#helpClose').addEventListener('click', () => this.openHelp(false));
      $('#helpModal').addEventListener('pointerdown', (e) => { if (e.target === $('#helpModal')) this.openHelp(false); });
      $('#restoreUI').addEventListener('click', () => this.toggleUI(false));
      // actions
      $('#btnPet').addEventListener('click', () => this.doPet(false));
      $('#btnTreat').addEventListener('click', () => this.doTreat());
      $('#btnJump').addEventListener('click', () => this.doJump());
      // mobile sheet
      const sheetToggle = () => this.toggleSheet();
      $('#btnSheet').addEventListener('click', sheetToggle);
      $('#btnSheet2').addEventListener('click', sheetToggle);
      $('#btnSheetClose').addEventListener('click', () => this.toggleSheet(false));
      // mobile controls
      const hold = (el, on, off) => {
        el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.classList.add('pressed'); on(); try { el.setPointerCapture(e.pointerId); } catch (err) { /* */ } });
        const up = () => { el.classList.remove('pressed'); off(); };
        el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
      };
      hold($('#mLeft'), () => { this.touchSteer = -1; this.idleTime = 0; }, () => { if (this.touchSteer === -1) this.touchSteer = 0; });
      hold($('#mRight'), () => { this.touchSteer = 1; this.idleTime = 0; }, () => { if (this.touchSteer === 1) this.touchSteer = 0; });
      $('#mPet').addEventListener('click', () => this.doPet(false));
      $('#mTreat').addEventListener('click', () => this.doTreat());
      $('#mJump').addEventListener('click', () => this.doJump());

      // data-tip hover tooltips
      document.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        const t = e.target.closest && e.target.closest('[data-tip]');
        if (t) {
          this.tipFromEl = t;
          const r = t.getBoundingClientRect();
          const x = clamp(r.left + r.width / 2, 70, innerWidth - 70);
          this.tipShow(t.dataset.tip, x, t.dataset.tipY === 'below' ? r.bottom + 54 : r.top - 4);
          this.hoverActive = false; this.hoverTarget = null;
        }
      });
      document.addEventListener('pointerout', (e) => {
        const t = e.target.closest && e.target.closest('[data-tip]');
        if (t && this.tipFromEl === t) { this.tipFromEl = null; this.hideTip(); }
      });
      // let elements near the top show their tip below
      ['#btnSound', '#btnHide', '#btnHelp', '#btnSheet'].forEach((s) => { const el = $(s); if (el) el.dataset.tipY = 'below'; });

      // global gesture unlock for audio
      const unlock = () => { if (this.audio && !this.audio.started) { this.audio.unlock(); this.audio.setEnabled(this.state.sound); } };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });

      // keyboard
      window.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const code = e.code;
        if (code === 'Escape') { if (this.state.helpOpen) this.openHelp(false); else if (this.state.sheetOpen) this.toggleSheet(false); else if (this.state.uiHidden) this.toggleUI(false); return; }
        if (this.state.helpOpen) return;
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) e.preventDefault();
        if (e.repeat && !['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'].includes(code)) return;
        this.keys.add(code);
        this.idleTime = 0;
        switch (code) {
          case 'KeyW': case 'ArrowUp': this.stepGait(1); break;
          case 'KeyS': case 'ArrowDown': this.stepGait(-1); break;
          case 'Digit1': this.setGait('stand'); break;
          case 'Digit2': this.setGait('walk'); break;
          case 'Digit3': this.setGait('trot'); break;
          case 'Digit4': this.setGait('canter'); break;
          case 'Digit5': this.setGait('gallop'); break;
          case 'Space': this.doJump(); break;
          case 'KeyF': this.doTreat(); break;
          case 'KeyP': this.doPet(false); break;
          case 'KeyC': this.cycleCam(e.shiftKey ? -1 : 1); break;
          case 'KeyT': this.cycleMood(e.shiftKey ? -1 : 1); break;
          case 'KeyH': this.toggleUI(); break;
          case 'KeyM': this.toggleSound(); break;
          case 'KeyR': this.resetAll(); break;
          case 'Slash': this.openHelp(true); break;
          default: break;
        }
      });
      window.addEventListener('keyup', (e) => { this.keys.delete(e.code); });
      window.addEventListener('blur', () => { this.keys.clear(); this.touchSteer = 0; });

      // canvas pointer controls
      const cv = this.canvas;
      cv.addEventListener('contextmenu', (e) => e.preventDefault());
      cv.addEventListener('pointerdown', (e) => {
        this.idleTime = 0;
        this.hideTip();
        if (this.state.sheetOpen) { this.toggleSheet(false); return; }
        if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        try { cv.setPointerCapture(e.pointerId); } catch (err) { /* */ }
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 1) {
          this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: false };
        } else if (this.pointers.size === 2) {
          const pts = Array.from(this.pointers.values());
          this.pinch = { d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), dist: this.cam.tDist, cx: (pts[0].x + pts[1].x) / 2 };
          if (this.drag) this.drag.moved = true;
        }
      });
      cv.addEventListener('pointermove', (e) => {
        if (this.pointers.has(e.pointerId)) {
          this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (this.pinch && this.pointers.size >= 2) {
            const pts = Array.from(this.pointers.values());
            const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            const cx = (pts[0].x + pts[1].x) / 2;
            this.cam.tDist = clamp(this.pinch.dist * (this.pinch.d / Math.max(20, d)), 1.8, 17);
            this.cam.tAz -= (cx - this.pinch.cx) * 0.004;
            this.pinch.cx = cx; this.pinch.d = d;
            this.setFree();
            return;
          }
          if (this.drag && this.drag.id === e.pointerId) {
            const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
            if (!this.drag.moved && Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 4) {
              this.drag.moved = true; cv.classList.add('dragging'); this.setFree();
            }
            if (this.drag.moved) {
              this.cam.tAz -= dx * 0.0052;
              this.cam.tEl = clamp(this.cam.tEl + dy * 0.0042, -0.015, 1.02);
              this.drag.x = e.clientX; this.drag.y = e.clientY;
            }
          }
          return;
        }
        // hover: raycast onto the horse (throttled)
        if (e.pointerType !== 'touch' && !this.drag) {
          const now = performance.now();
          if (now - this.lastHover > 70) {
            this.lastHover = now;
            const hit = this._pickHorse(e.clientX, e.clientY);
            cv.classList.toggle('pointing', hit);
            if (hit) { this.hoverActive = true; this.tipShow('Pet Juniper', e.clientX, e.clientY - 10); }
            else if (this.hoverActive) { this.hoverActive = false; this.hideTip(); }
          }
        }
      });
      const endPointer = (e) => {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) this.pinch = null;
        if (this.drag && this.drag.id === e.pointerId) {
          const wasClick = !this.drag.moved && (performance.now() - this.drag.t) < 900;
          this.drag = null; cv.classList.remove('dragging');
          if (wasClick && e.type === 'pointerup') {
            if (this._pickHorse(e.clientX, e.clientY)) this.doPet(true);
          }
        }
      };
      cv.addEventListener('pointerup', endPointer);
      cv.addEventListener('pointercancel', endPointer);
      cv.addEventListener('pointerleave', () => { if (this.hoverActive) { this.hoverActive = false; this.hideTip(); } });
      cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        const k = Math.exp(clamp(e.deltaY, -120, 120) * 0.0014);
        this.cam.tDist = clamp(this.cam.tDist * k, 1.8, 17);
        this.setFree();
        this.idleTime = 0;
      }, { passive: false });
      // Safari gesture events (trackpad pinch)
      cv.addEventListener('gesturestart', (e) => { e.preventDefault(); });
    }
    _pickHorse(cx, cy) {
      if (!this.horse) return false;
      const r = this.canvas.getBoundingClientRect();
      const nx = ((cx - r.left) / r.width) * 2 - 1, ny = -((cy - r.top) / r.height) * 2 + 1;
      this.ray.setFromCamera({ x: nx, y: ny }, this.camera);
      const hits = this.ray.intersectObjects(this.horse.hitMeshes, false);
      return hits.length > 0 && hits[0].distance < 40;
    }

    // =========================================================================
    // UI sync + debug hooks
    // =========================================================================
    syncCamUI() {
      const key = this.cam && this.cam.preset;
      $$('#cams .chip').forEach((b) => b.classList.toggle('active', b.dataset.cam === key));
      const cn = $('#camName');
      if (cn) cn.textContent = key ? CAMS[key].label : 'Free orbit';
    }
    exposeDebug() {
      const app = this;
      window.EQUUS = {
        app, horse: this.horse, world: this.world, audio: this.audio, camera: this.camera, renderer: this.renderer, scene: this.scene,
        ready: true,
        pause() { app.paused = true; },
        resume() { app.paused = false; app.last = performance.now(); },
        render() { app.updateCamera(0.016, true); app.world.update(0.016, app.simTime, app.camera); app.render(); },
        step(n, dt) {
          app.paused = true; const d = dt || 1 / 60; n = n || 1;
          for (let i = 0; i < n; i++) app.update(d);
          app.world.update(d, app.simTime, app.camera);
          app.render();
          return { t: app.simTime, pos: app.horse.pos.toArray().map((v) => +v.toFixed(2)), yaw: +app.horse.yaw.toFixed(2), speed: +app.horse.getSpeedKmh().toFixed(1), gait: app.horse.gait };
        },
        setGait(n) { app.setGait(n); app.updateCamera(0.016, true); app.world.update(0.016, app.simTime, app.camera); app.render(); },
        setCoat(k) { app.setCoat(k); app.render(); },
        setMood(k) { app.setMood(k, false); app.updateCamera(0.016, true); app.world.update(0.016, app.simTime, app.camera); app.render(); },
        setCam(k, snap) { app.applyCam(k, true); app.updateCamera(0.016, true); app.world.update(0.016, app.simTime, app.camera); app.render(); },
        pose(gait, phase) {
          app.paused = true;
          const h = app.horse;
          h.petW = 0; h.treatW = 0; h.grazeW = 0; h.jumping = false; h._jumpY = 0;
          h.setPose(gait, phase);
          app.world.update(0.016, app.simTime, app.camera); app.render();
          return { speed: +h.getSpeedKmh().toFixed(1) };
        },
        bond(n) { app.addBond(n); app.render(); },
        reset() { app.resetAll(); app.updateCamera(0.016, true); app.world.update(0.016, app.simTime, app.camera); app.render(); }
      };
    }
  }

  // ---- go
  const app = new EquusApp();
  app.boot().catch((err) => { console.error('[EQUUS] boot error', err); app.showFallback(); });
  window.addEventListener('error', (e) => { if (!app.ready) console.error('[EQUUS] uncaught', e.message); });
})();
