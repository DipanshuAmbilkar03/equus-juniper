/* EQUUS — the horse: CPU-skinned rig, analytic leg IK, procedural gaits & behaviour.
   Geometry & textures are derived from the CC0 "Realtime Rancher's 3D Model Pack"
   horse by Lyndon Daniels (see README). Everything runs offline. */
(function () {
  'use strict';
  const T = THREE;
  const A = window.HORSE_ASSETS;
  if (!A) throw new Error('Horse asset data failed to load.');

  // ---------------------------------------------------------------------------
  // Small math helpers
  // ---------------------------------------------------------------------------
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const fract = (x) => x - Math.floor(x);
  const wrapAngle = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
  const damp = (cur, target, lambda, dt) => lerp(cur, target, 1 - Math.exp(-lambda * dt));
  const dampAngle = (cur, target, lambda, dt) => cur + wrapAngle(target - cur) * (1 - Math.exp(-lambda * dt));
  const pulse = (t, inT, holdT, outT) => {
    if (t <= 0) return 0;
    if (t < inT) { const k = t / inT; return k * k * (3 - 2 * k); }
    if (t < holdT) return 1;
    if (t < holdT + outT) { const k = 1 - (t - holdT) / outT; return k * k * (3 - 2 * k); }
    return 0;
  };
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Cubic Hermite swing path: leaves the ground with the stance velocity (-v)
  // and touches down with the same backward velocity, so hooves never pop.
  function hermiteSwing(s, a, duty) {
    const m = -2 * a * (1 - duty) / duty;
    const s2 = s * s, s3 = s2 * s;
    return -a * (2 * s3 - 3 * s2 + 1) + a * (-2 * s3 + 3 * s2) + m * (2 * s3 - 3 * s2 + s);
  }
  const smoothBlink = (b) => sstep(0.04, 0.96, b);
  function hexToRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  // ---------------------------------------------------------------------------
  // Coats — sRGB stops [shadow, mid, highlight] for coat and mane/tail
  // ---------------------------------------------------------------------------
  const COATS = {
    chestnut: {
      label: 'Chestnut', swatch: '#9a522e', original: true,
      stops: ['#4a2414', '#9a522e', '#c98450'], sheen: '#e6ad7a', roughness: 0.57,
      hairStops: ['#6e4c2e', '#c49a62'], hairSheen: '#efd193', lid: '#66361f'
    },
    bay: {
      label: 'Bay', swatch: '#6b371d',
      stops: ['#1c0d08', '#5c2f1a', '#965633'], sheen: '#d08e5c', roughness: 0.55,
      hairStops: ['#17100c', '#3a281a'], hairSheen: '#8a6a4a', lid: '#3a1d10'
    },
    black: {
      label: 'Black', swatch: '#1f1d1c',
      stops: ['#09090a', '#1c1b1c', '#3d3936'], sheen: '#a9a6a0', roughness: 0.5,
      hairStops: ['#0a0a0b', '#2c2927'], hairSheen: '#77726c', lid: '#171514'
    },
    grey: {
      label: 'Grey', swatch: '#b8b5ae',
      stops: ['#727479', '#b8b7b3', '#eee9df'], sheen: '#ffffff', roughness: 0.53,
      hairStops: ['#2c2b2e', '#8e8a86'], hairSheen: '#d8d4cd', lid: '#837f7a'
    },
    palomino: {
      label: 'Palomino', swatch: '#d8a44c',
      stops: ['#8a5723', '#d5a04a', '#f6d98f'], sheen: '#fff0c9', roughness: 0.53,
      hairStops: ['#b69058', '#f5e3bb'], hairSheen: '#fff3d6', lid: '#92622f'
    }
  };

  // ---------------------------------------------------------------------------
  // Gait parameters. Offsets: touchdown moment of each foot within the stride.
  // ---------------------------------------------------------------------------
  const GAIT_ORDER = ['walk', 'trot', 'canter', 'gallop'];
  const GAITS = {
    walk: {
      label: 'Walk', T: 1.18, duty: 0.63, a: 0.35, lift: 0.115, liftH: 0.85, hoofFlex: 0.30, drop: 0.018,
      off: { LF: 0.25, RF: 0.75, LH: 0.0, RH: 0.5 },
      bob1: 0, bob1p: 0, bob2: 0.016, bob2p: 0.35, pitchBase: 0, pitch1: 0, pitch1p: 0, pitch2: 0.009, pitch2p: 0.2,
      roll1: 0.012, roll1p: 0.0, roll2: 0.0, roll2p: 0, sway1: 0.012, sway1p: 0.3,
      neck1: 0.045, neck2: 0.02, head: 0.025, neckYaw: 0.028, neckYawP: 0.2, headNod2: 0.05, headNod2p: 0.1,
      tailLift: 0.12, tailSwing: 0.14, tailPh: 0.0, earBack: 0.06
    },
    trot: {
      label: 'Trot', T: 0.71, duty: 0.46, a: 0.39, lift: 0.20, liftH: 0.9, hoofFlex: 0.45, drop: 0.034,
      off: { LF: 0.0, RF: 0.5, LH: 0.5, RH: 0.0 },
      bob1: 0, bob1p: 0, bob2: 0.034, bob2p: 0.5, pitchBase: -0.005, pitch1: 0, pitch1p: 0, pitch2: 0.012, pitch2p: 0.35,
      roll1: 0.012, roll1p: 0.2, roll2: 0.012, roll2p: 0, sway1: 0.006, sway1p: 0.2,
      neck1: 0.0, neck2: 0.025, head: 0.055, neckYaw: 0.012, neckYawP: 0.1, headNod2: 0.032, headNod2p: 0.4,
      tailLift: 0.26, tailSwing: 0.09, tailPh: 0.2, earBack: 0.14
    },
    canter: {
      label: 'Canter', T: 0.64, duty: 0.36, a: 0.49, lift: 0.265, liftH: 0.86, hoofFlex: 0.5, drop: 0.058,
      off: { LF: 0.31, RF: 0.56, LH: 0.0, RH: 0.28 },
      bob1: 0.032, bob1p: 0.2, bob2: 0.014, bob2p: 0.1, pitchBase: 0.005, pitch1: 0.055, pitch1p: 1.6, pitch2: 0.012, pitch2p: 0,
      roll1: 0.028, roll1p: 0.5, roll2: 0.0, roll2p: 0, sway1: 0.01, sway1p: 0.3,
      neck1: 0.10, neck2: 0.045, head: 0.025, neckYaw: 0.012, neckYawP: 0.0, headNod1: 0.045, headNod1p: 2.2, headNod2: 0.012,
      tailLift: 0.42, tailSwing: 0.11, tailPh: 0.4, earBack: 0.24
    },
    gallop: {
      label: 'Gallop', T: 0.475, duty: 0.275, a: 0.492, lift: 0.315, liftH: 0.86, hoofFlex: 0.55, drop: 0.088,
      off: { LF: 0.34, RF: 0.455, LH: 0.0, RH: 0.11 },
      bob1: 0.055, bob1p: 0.35, bob2: 0.02, bob2p: 0.15, pitchBase: 0.01, pitch1: 0.085, pitch1p: 1.85, pitch2: 0.016, pitch2p: 0.1,
      roll1: 0.022, roll1p: 0.7, roll2: 0.0, roll2p: 0, sway1: 0.008, sway1p: 0.4,
      neck1: 0.20, neck2: 0.055, head: -0.075, neckYaw: 0.008, neckYawP: 0.0, headNod1: 0.065, headNod1p: 2.5, headNod2: 0.015,
      tailLift: 0.66, tailSwing: 0.10, tailPh: 0.6, earBack: 0.44
    }
  };
  const GAIT_INDEX = { stand: 0, walk: 1, trot: 2, canter: 3, gallop: 4 };
  const LEG_KEYS = ['LF', 'RF', 'LH', 'RH'];
  const LEG_DEFS = [
    { key: 'LF', pos: 0, upper: 'foreUpperL', lower: 'foreLowerL', hoof: 'foreHoofL', parent: 'chest', front: true, x: 0.234 },
    { key: 'RF', pos: 1, upper: 'foreUpperR', lower: 'foreLowerR', hoof: 'foreHoofR', parent: 'chest', front: true, x: -0.234 },
    { key: 'LH', pos: 2, upper: 'hindUpperL', lower: 'hindLowerL', hoof: 'hindHoofL', parent: 'body', front: false, x: 0.18 },
    { key: 'RH', pos: 3, upper: 'hindUpperR', lower: 'hindLowerR', hoof: 'hindHoofR', parent: 'body', front: false, x: -0.18 }
  ];

  // ---------------------------------------------------------------------------
  // Skeleton tables
  // ---------------------------------------------------------------------------
  const BONE = {};
  A.bones.forEach((b, i) => { BONE[b.n] = i; });
  const NB = A.bones.length;
  const REST = A.bones.map((b) => new T.Vector3(b.h[0], b.h[1], b.h[2]));
  const PARENT = A.bones.map((b) => b.p);

  // ---------------------------------------------------------------------------
  // Texture helpers
  // ---------------------------------------------------------------------------
  function makeCanvasTexture(canvas, colorSpace, anisotropy, repeat) {
    const tex = new T.CanvasTexture(canvas);
    tex.colorSpace = colorSpace;
    tex.anisotropy = anisotropy;
    tex.wrapS = tex.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }
  function gradientStops(stops, t) {
    t = clamp(t, 0, 1);
    if (t < 0.5) {
      const k = sstep(0, 1, t / 0.5);
      return [lerp(stops[0][0], stops[1][0], k), lerp(stops[0][1], stops[1][1], k), lerp(stops[0][2], stops[1][2], k)];
    }
    const k = sstep(0, 1, (t - 0.5) / 0.5);
    return [lerp(stops[1][0], stops[2][0], k), lerp(stops[1][1], stops[2][1], k), lerp(stops[1][2], stops[2][2], k)];
  }

  class EquusHorse {
    constructor(textures, opts = {}) {
      this.opts = opts;
      this.anisotropy = opts.anisotropy || 4;
      this.tex = textures;
      this.time = 0;
      this.group = new T.Group();
      this.group.name = 'Juniper';
      this.events = [];
      this.emit = (type, data) => { this.events.push(Object.assign({ type }, data || {})); };

      // ----- world / locomotion state -----
      this.pos = new T.Vector3(0, 0, 0);
      this.yaw = 0;
      this.speed = 0;
      this.steerInput = 0;
      this.gait = 'stand';
      this.lastMoveGait = 'walk';
      this.gw = [1, 0, 0, 0];          // weights over GAIT_ORDER
      this.move = 0;                    // 0 standing .. 1 moving
      this.cycle = 0.0;
      this.phase = { duty: 0.63, off: { LF: 0.25, RF: 0.75, LH: 0, RH: 0.5 } };
      this.legState = LEG_DEFS.map(() => ({ stance: true, lift: 0, hoof: 0 }));
      this.arena = { limit: 16.6, assistStart: 10.6 };
      this.autoSteer = 0;
      this.jumping = false;
      this.turnRateNow = 0;
      // ----- behaviour state -----
      this.standTime = 0;
      this.grazeActive = false;
      this.grazeTimer = 0;
      this.grazeCooldown = 5;
      this.grazeW = 0;
      this.petTimer = 0;
      this.petW = 0;
      this.petLocal = new T.Vector3(2.2, 1.4, 2.8);
      this.petCooldown = 0;
      this.treatTimer = 0;
      this.treatW = 0;
      this.treatChewNext = 0;
      this.jumpT = 0;
      this.jumpDur = 0.82;
      this.jumpH = 0;
      this.jumpLift = 0;
      this.pitchJump = 0;
      this.blinkT = 2.2 + Math.random() * 2;
      this.blink = 0;
      this.blinkDir = 0;
      this.earFlick = [{ t: 0, delay: 0 }, { t: 0, delay: 0 }];
      this.earNext = [2.4 + Math.random() * 4, 3.5 + Math.random() * 4];
      this.tailSwish = 0;
      this.tailSwishT = 0;
      this.tailNext = 3 + Math.random() * 3;
      this.snortNext = 14 + Math.random() * 12;
      this.idleSeed = Math.random() * 10;
      this.headPos = new T.Vector3();
      this.mouthPos = new T.Vector3();
      this.petLookYaw = 0; this.petLookPitch = 0.04; this.treatLookYaw = 0; this.treatLookPitch = 0.04; this.grazeYaw = 0;
      this.yawRate = 0; this.gwTarget = [0, 0, 0, 0]; this.autoGraze = true;
      this.wind = { x: 0.65, y: 0, z: 0.25, gust: 0.5, gustGain: 1 };
      this._prevStance = [true, true, true, true];
      this._setupRig();
      this._setupMeshes();
      this._setupLids();
      this._setupCarrot();
      this.setCoat('chestnut');
      this._blendGait();
      this._updatePose(0.016);
      this._skinAll(0.016);
      this._stepLids();
    }

    // =========================================================================
    // Construction
    // =========================================================================
    _setupRig() {
      this.P = A.bones.map(() => new T.Matrix4());
      this.skinM = new Float32Array(NB * 12);
      this.q = A.bones.map(() => new T.Quaternion());
      this.rel = A.bones.map((b, i) => {
        const v = REST[i].clone();
        if (b.p >= 0) v.sub(REST[b.p]);
        return v;
      });
      this.children = A.bones.map(() => []);
      PARENT.forEach((p, i) => { if (p >= 0) this.children[p].push(i); });
      this.trunk = [];
      const trunkRoots = [BONE.root];
      const walk = (i) => { this.trunk.push(i); for (const c of this.children[i]) { if (LEG_BONES.has(c)) continue; walk(c); } };
      const LEG_BONES = new Set(LEG_DEFS.flatMap((l) => [BONE[l.upper], BONE[l.lower], BONE[BONE[l.hoof] ? l.hoof : l.hoof]]));
      walk(BONE.root);
      // leg rest geometry
      this.legs = LEG_DEFS.map((def) => {
        const S = REST[BONE[def.upper]], K = REST[BONE[def.lower]], F = REST[BONE[def.hoof]];
        const u = { y: K.y - S.y, z: K.z - S.z }, l = { y: F.y - K.y, z: F.z - K.z };
        return {
          def,
          parentBone: BONE[def.parent],
          upper: BONE[def.upper], lower: BONE[def.lower], hoof: BONE[def.hoof],
          S, K, F, restUpper: S.clone(), restLower: K.clone(), restHoof: F.clone(),
          L1: Math.hypot(u.y, u.z), L2: Math.hypot(l.y, l.z),
          phi1: Math.atan2(u.z, u.y), phi2: Math.atan2(l.z, l.y),
          bend: def.front ? -1 : 1,
          restT: new T.Vector3(F.x, F.y, F.z)
        };
      });
      this._m = new T.Matrix4();
      this._m2 = new T.Matrix4();
      this._m3 = new T.Matrix4();
      this._v = new T.Vector3();
      this._q1 = new T.Quaternion();
      this._q2 = new T.Quaternion();
      this._e = new T.Euler();
      this._one = new T.Vector3(1, 1, 1);
      this._xAxis = new T.Vector3(1, 0, 0);
      this._yAxis = new T.Vector3(0, 1, 0);
      this._zAxis = new T.Vector3(0, 0, 1);
    }

    _setupMeshes() {
      this.meshes = [];
      this.materials = {};
      const tx = this.tex;
      const common = { aoMapIntensity: 1.0, normalScale: new T.Vector2(1.05, 1.05), envMapIntensity: 0.76 };
      const coatMat = new T.MeshPhysicalMaterial(Object.assign({
        map: tx.coatColor, normalMap: tx.coatNormal, aoMap: tx.coatAO, roughness: 0.52, metalness: 0,
        sheen: 0.5, sheenRoughness: 0.68, sheenColor: new T.Color('#e6ad7a'),
        clearcoat: 0.035, clearcoatRoughness: 0.6
      }, common));
      const hairMat = new T.MeshPhysicalMaterial({
        map: tx.hairColor, normalMap: tx.hairNormal, alphaTest: 0.055, side: T.DoubleSide, roughness: 0.6, metalness: 0,
        sheen: 0.5, sheenRoughness: 0.5, sheenColor: new T.Color('#efd193'), normalScale: new T.Vector2(0.75, 0.75)
      });
      hairMat.alphaToCoverage = true;
      const strandMat = new T.MeshPhysicalMaterial({
        vertexColors: true, roughness: 0.58, metalness: 0, sheen: 0.45, sheenRoughness: 0.45, sheenColor: new T.Color('#e9c88e')
      });
      const eyeMat = new T.MeshPhysicalMaterial({
        map: tx.eye, roughness: 0.08, metalness: 0, clearcoat: 1.0, clearcoatRoughness: 0.03, envMapIntensity: 1.6
      });
      this.materials = { coat: coatMat, hair: hairMat, strands: strandMat, eyes: eyeMat };

      const makeGeom = (name, withAo) => {
        const m = A.meshes[name];
        const g = new T.BufferGeometry();
        const pos = new Float32Array(m.positions), nrm = new Float32Array(m.normals), uv = new Float32Array(m.uvs), flow = new Float32Array(m.flow);
        g.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
        g.setAttribute('normal', new T.BufferAttribute(nrm, 3).setUsage(T.DynamicDrawUsage));
        g.setAttribute('uv', new T.BufferAttribute(uv, 2));
        if (withAo) g.setAttribute('uv1', new T.BufferAttribute(uv, 2));
        if (name === 'strands') {
          const col = new Float32Array(m.colors);
          g.setAttribute('color', new T.BufferAttribute(col, 3).setUsage(T.DynamicDrawUsage));
        }
        g.setIndex(m.indices);
        g.boundingSphere = new T.Sphere(new T.Vector3(0, 0.9, 0.3), 2.2);
        return g;
      };
      const add = (name, material, opts = {}) => {
        const m = A.meshes[name];
        const g = makeGeom(name, opts.ao);
        const mesh = new T.Mesh(g, material);
        mesh.name = name;
        mesh.castShadow = opts.shadow !== false;
        mesh.receiveShadow = opts.receive !== false;
        mesh.frustumCulled = false;
        if (opts.depthMap) {
          const dm = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: opts.depthMap, alphaTest: 0.055, side: T.DoubleSide });
          mesh.customDepthMaterial = dm;
        }
        this.group.add(mesh);
        const md = {
          name, mesh, geom: g, material,
          restPos: new Float32Array(m.positions), restNrm: new Float32Array(m.normals),
          pos: pos0(g), nrm: nrm0(g), flow: opts.flowName ? new Float32Array(A.meshes[opts.flowName].flow) : new Float32Array(m.flow || []),
          si: new Uint8Array(m.skinIndices), sw: new Float32Array(m.skinWeights), count: m.positions.length / 3,
          hair: !!opts.hair, colors: opts.colors || null, isStrands: name === 'strands'
        };
        function pos0(gg) { return gg.attributes.position.array; }
        function nrm0(gg) { return gg.attributes.normal.array; }
        this.meshes.push(md);
        return md;
      };
      add('body', coatMat, { ao: true, flowName: null });
      add('mane', hairMat, { hair: true, depthMap: tx.hairColor, flowMap: 'mane' });
      add('mane2', hairMat, { hair: true, depthMap: tx.hairColor });
      add('tail', hairMat, { hair: true, depthMap: tx.hairColor });
      add('strands', strandMat, { hair: true, colors: true, shadow: true });
      add('eyes', eyeMat, { shadow: false, receive: false });
      // hit-test meshes
      this.hitMeshes = this.meshes.filter((m) => ['body', 'strands', 'tail', 'mane', 'mane2'].includes(m.name)).map((m) => m.mesh);

      // base copies of texture pixels for coat recolouring
      this._pixelCache = {};
    }

    _setupLids() {
      // Little upper eyelids (spherical caps) that rotate over the eyes to blink.
      const outL = new T.Vector3(0.92, 0.1, 0.38).normalize(), outR = new T.Vector3(-0.92, 0.1, 0.38).normalize();
      const eyeRest = [
        { bone: 'head', out: outL, restEye: REST[BONE.eyeL].clone().addScaledVector(outL, 0.0061) },
        { bone: 'head', out: outR, restEye: REST[BONE.eyeR].clone().addScaledVector(outR, 0.0061) }
      ];
      const mat = new T.MeshStandardMaterial({ color: 0x66361f, roughness: 0.86, metalness: 0, envMapIntensity: 0.35 });
      this.materials.lid = mat;
      const geo = new T.SphereGeometry(0.0402, 20, 10, 0, TAU, 0, Math.PI * 0.385);
      this.lids = eyeRest.map((e) => {
        const mesh = new T.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.castShadow = false;
        mesh.renderOrder = 2;
        const up = new T.Vector3(0, 1, 0);
        const openDir = e.out.clone().multiplyScalar(0.11).add(new T.Vector3(0, 1.0, 0)).normalize();
        const qOpen = new T.Quaternion().setFromUnitVectors(up, openDir);
        const qClosed = new T.Quaternion().setFromUnitVectors(up, e.out.clone().normalize());
        mesh.userData = { e, qOpen, qClosed };
        this.group.add(mesh);
        return mesh;
      });
    }

    _setupCarrot() {
      const g = new T.Group();
      const bodyMat = new T.MeshStandardMaterial({ color: 0xe8792a, roughness: 0.62, emissive: 0x3a1402, emissiveIntensity: 0.25 });
      const leafMat = new T.MeshStandardMaterial({ color: 0x5d8a3a, roughness: 0.8, side: T.DoubleSide });
      const root = new T.Mesh(new T.ConeGeometry(0.022, 0.2, 10, 3), bodyMat);
      root.rotation.x = -Math.PI / 2; root.position.z = 0.01; root.castShadow = true;
      // bump rings
      const tip = new T.Mesh(new T.ConeGeometry(0.011, 0.09, 8), bodyMat);
      tip.rotation.x = -Math.PI / 2; tip.position.z = 0.15;
      g.add(root, tip);
      for (let i = 0; i < 5; i++) {
        const leaf = new T.Mesh(new T.PlaneGeometry(0.02, 0.11, 1, 3), leafMat);
        leaf.position.set((i - 2) * 0.008, 0.025, -0.14);
        leaf.rotation.set(-0.5 + i * 0.15, 0.4 * (i - 2), (i - 2) * 0.22);
        g.add(leaf);
      }
      g.visible = false;
      this.carrot = g;
      this.carrotScale = 0;
      this.group.add(g);
    }

    // =========================================================================
    // Coat colours (repainted through a canvas, keeping the white markings)
    // =========================================================================
    setCoat(key) {
      const pal = COATS[key] || COATS.chestnut;
      this.coatKey = key;
      const coatMat = this.materials.coat, hairMat = this.materials.hair;
      if (pal.original) {
        coatMat.map = this.tex.coatColor;
        hairMat.map = this.tex.hairColor;
      } else {
        if (!this._coatCache) this._coatCache = {};
        if (!this._coatCache[key]) this._coatCache[key] = this._buildCoatTextures(key, pal);
        const t = this._coatCache[key];
        coatMat.map = t.coat; hairMat.map = t.hair;
      }
      coatMat.sheenColor.set(pal.sheen);
      coatMat.roughness = pal.roughness;
      coatMat.needsUpdate = true;
      hairMat.sheenColor.set(pal.hairSheen);
      hairMat.needsUpdate = true;
      this.materials.lid.color.set(pal.lid);
      this.materials.strands.sheenColor.set(pal.hairSheen);
      // re-tint the fine strands (vertex colours)
      const strandMesh = this.meshes.find((m) => m.isStrands);
      if (strandMesh) {
        const colAttr = strandMesh.geom.attributes.color;
        const colors = colAttr.array, flow = strandMesh.flow;
        const cRoot = hexToRgb(pal.hairStops[0]).map((v) => v / 255);
        const cTip = hexToRgb(pal.hairStops[1]).map((v) => v / 255);
        // to linear-ish for vertex colours (material treats vertex colors as linear)
        const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
        const r0 = cRoot.map(toLin), r1 = cTip.map(toLin);
        for (let i = 0, n = strandMesh.count; i < n; i++) {
          const f = flow[i] || 0;
          const t = Math.pow(f, 0.8);
          const shade = 0.80 + 0.20 * Math.pow(t, 0.5) + 0.05 * Math.sin(i * 12.9898) * Math.sin(i * 4.1414);
          colors[i * 3] = clamp(lerp(r0[0], r1[0], t) * 0.96 * shade, 0, 1);
          colors[i * 3 + 1] = clamp(lerp(r0[1], r1[1], t) * 0.94 * shade, 0, 1);
          colors[i * 3 + 2] = clamp(lerp(r0[2], r1[2], t) * 0.90 * shade, 0, 1);
        }
        colAttr.needsUpdate = true;
      }
    }

    _buildCoatTextures(key, pal) {
      const src = this.tex.coatColor.image;
      const w = 1024, h = 1024;
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(src, 0, 0, w, h);
      const img = cx.getImageData(0, 0, w, h);
      const d = img.data;
      const stops = pal.stops.map(hexToRgb);
      const dapple = key === 'grey' ? 0.085 : 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const sat = mx > 0.001 ? (mx - mn) / mx : 0;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          // how much this pixel looks like the reddish-brown coat (vs. white socks / grey hooves)
          const coatness = sstep(0.13, 0.30, sat);
          if (coatness > 0.001) {
            let t = clamp((lum - 0.055) / 0.60, 0, 1);
            t = Math.pow(t, 0.92);
            if (dapple) {
              const dx = x / w, dy = y / h;
              const blot = Math.sin(dx * 150 + Math.sin(dy * 40) * 1.7) * Math.sin(dy * 128 + Math.cos(dx * 33) * 1.3);
              t = clamp(t - 0.035 + dapple * blot * (0.35 + t), 0, 1);
            }
            const c = gradientStops(stops, t);
            d[i] = clamp(r * 255 * (1 - coatness) + c[0] * coatness, 0, 255);
            d[i + 1] = clamp(g * 255 * (1 - coatness) + c[1] * coatness, 0, 255);
            d[i + 2] = clamp(b * 255 * (1 - coatness) + c[2] * coatness, 0, 255);
          }
        }
      }
      cx.putImageData(img, 0, 0);
      const coatTex = makeCanvasTexture(cv, T.SRGBColorSpace, this.anisotropy, true);

      // mane & tail texture
      const hsrc = this.tex.hairColor.image;
      const hw = 1024, hh = 1024;
      const hc = document.createElement('canvas'); hc.width = hw; hc.height = hh;
      const hx = hc.getContext('2d', { willReadFrequently: true });
      hx.drawImage(hsrc, 0, 0, hw, hh);
      const himg = hx.getImageData(0, 0, hw, hh);
      const hd = himg.data;
      const hs = pal.hairStops.map(hexToRgb);
      for (let i = 0; i < hd.length; i += 4) {
        if (hd[i + 3] === 0) continue;
        const r = hd[i] / 255, g = hd[i + 1] / 255, b = hd[i + 2] / 255;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        let t = clamp((lum - 0.045) / 0.40, 0, 1);
        t = Math.pow(t, 0.9);
        const k = sstep(0, 1, t);
        hd[i] = clamp(lerp(hs[0][0], hs[1][0], k) * (0.94 + 0.10 * t), 0, 255);
        hd[i + 1] = clamp(lerp(hs[0][1], hs[1][1], k) * (0.94 + 0.10 * t), 0, 255);
        hd[i + 2] = clamp(lerp(hs[0][2], hs[1][2], k) * (0.94 + 0.10 * t), 0, 255);
      }
      hx.putImageData(himg, 0, 0);
      const hairTex = makeCanvasTexture(hc, T.SRGBColorSpace, this.anisotropy, false);
      return { coat: coatTex, hair: hairTex };
    }

    // =========================================================================
    // Pose: gait blending, trunk FK, analytic leg IK
    // =========================================================================
    _blendGait() {
      const gw = this.gw;
      let B = { duty: 0, a: 0, lift: 0, liftH: 0, hoofFlex: 0, drop: 0, T: 0,
        offLF: 0, offRF: 0, offLH: 0, offRH: 0,
        bob1: 0, bob1p: 0, bob2: 0, bob2p: 0, pitchBase: 0, pitch1: 0, pitch1p: 0, pitch2: 0, pitch2p: 0,
        roll1: 0, roll1p: 0, roll2: 0, roll2p: 0, sway1: 0, sway1p: 0,
        neck1: 0, neck2: 0, head: 0, neckYaw: 0, neckYawP: 0, headNod1: 0, headNod1p: 0, headNod2: 0, headNod2p: 0,
        tailLift: 0, tailSwing: 0, tailPh: 0, earBack: 0 };
      for (let gi = 0; gi < 4; gi++) {
        const w = gw[gi]; if (w < 1e-5) continue;
        const cfg = GAITS[GAIT_ORDER[gi]];
        for (const k in B) {
          if (k === 'offLF' || k === 'offRF' || k === 'offLH' || k === 'offRH') {
            B[k] += w * cfg.off[k.slice(3)];
          } else {
            const v = cfg[k] !== undefined ? cfg[k] : 0;
            B[k] += w * v;
          }
        }
      }
      this.B = B;
    }

    _updatePose(dt) {
      const t = this.time, B = this.B, mv = this.move, g = this.cycle;
      const w1 = TAU * g, w2 = 2 * w1;
      const idleW = 1 - sstep(0.04, 0.42, mv);
      const grazeW = this.grazeW, petW = this.petW, treatW = this.treatW;
      const jumping = this.jumping;
      const jt = jumping ? clamp(this.jumpT / this.jumpDur, 0, 1) : 0;
      const airEnv = jumping ? Math.sin(Math.PI * clamp((jt - 0.02) / 0.9, 0, 1)) : 0;
      const jumpW = jumping ? sstep(0.0, 0.13, jt) * (1 - sstep(0.83, 1.0, jt)) : 0;
      const H = jumping ? 4 * jt * (1 - jt) * this.jumpH : 0;
      this._airEnv = airEnv; this._jumpW = jumpW; this._jumpY = H;

      // ----- idle rhythms -----
      const breath = Math.sin(t * 1.35) * 0.0034 + Math.sin(t * 0.61 + 1.0) * 0.0014;
      const shift = idleW * (0.65 * Math.sin(t * 0.19 + 0.6) + 0.35 * Math.sin(t * 0.11 + 2.0));
      const chew = treatW * pulse(this.treatTimer, 0.32, 0.75, 0.28) * Math.sin(t * 21.0);
      const munch = grazeW * (0.65 + 0.35 * Math.sin(t * 0.7)) * Math.sin(t * 12.5);

      // ----- body -----
      const swayX = mv * B.sway1 * Math.cos(w1 + B.sway1p) + shift * 0.034;
      const bob = mv * (B.bob1 * Math.cos(w1 + B.bob1p) + B.bob2 * Math.cos(w2 + B.bob2p));
      const bodyY = -mv * B.drop + bob + breath + H;
      let bodyPitch = mv * (B.pitchBase + B.pitch1 * Math.cos(w1 + B.pitch1p) + B.pitch2 * Math.cos(w2 + B.pitch2p));
      let bodyRoll = mv * (B.roll1 * Math.cos(w1 + B.roll1p) + B.roll2 * Math.cos(w2 + B.roll2p))
        + shift * 0.026 - clamp(this.yawRate * 0.06, -0.06, 0.06) * mv;
      if (jumping) bodyPitch -= 0.15 * airEnv;
      bodyPitch += treatW * 0.022 + petW * 0.006 + grazeW * 0.028;

      const q = this.q;
      q[BONE.root].identity();
      this.q[BONE.body].setFromEuler(this._e.set(bodyPitch, 0, bodyRoll, 'XYZ'));
      this.q[BONE.spine].setFromEuler(this._e.set(-bodyPitch * 0.22 + mv * B.pitch2 * 0.4 * Math.sin(w2 + 1.0), 0, -bodyRoll * 0.25, 'XYZ'));
      this.q[BONE.chest].setFromEuler(this._e.set(-bodyPitch * 0.30 + grazeW * 0.04, mv * B.neckYaw * 0.25 * Math.sin(w1 + B.neckYawP), -bodyRoll * 0.2, 'XYZ'));

      // ----- neck & head -----
      const lookYaw = petW * this.petLookYaw + treatW * this.treatLookYaw;
      const lookPitch = petW * this.petLookPitch + treatW * this.treatLookPitch;
      const scanYaw = idleW * (0.115 * Math.sin(t * 0.23 + 0.4) + 0.06 * Math.sin(t * 0.137 + 2.1));
      const scanPitch = idleW * (0.022 * Math.sin(t * 0.31 + 1.1) + 0.012 * Math.sin(t * 0.77));
      let neckYawTotal = mv * B.neckYaw * Math.sin(w1 + B.neckYawP) + scanYaw + lookYaw * 0.42
        + grazeW * 0.16 * Math.sin(t * 0.27 + 0.5) + grazeW * this.grazeYaw * 0.4;
      let neck1X = mv * B.neck1 + scanPitch - bodyPitch * 0.42 + lookPitch * 0.5
        + petW * (-0.075) + treatW * (0.14 + chew * 0.012) + grazeW * (0.74 + munch * 0.012)
        + breath * 1.4 - airEnv * 0.11;
      let neck2X = mv * B.neck2 + lookPitch * 0.3 + petW * (-0.035) + treatW * (0.10 + chew * 0.022)
        + grazeW * (0.50 + munch * 0.024) - airEnv * 0.07;
      let headX = mv * B.head + mv * (B.headNod1 * Math.cos(w1 + B.headNod1p) + B.headNod2 * Math.cos(w2 + B.headNod2p))
        - bodyPitch * 0.28 + lookPitch * 0.25 + petW * (-0.045) + treatW * (0.02 + chew * 0.05)
        + grazeW * (0.34 + munch * 0.038) + idleW * 0.018 * Math.sin(t * 0.41) + airEnv * 0.05;
      const neck2Yaw = neckYawTotal * 0.36;
      const headYaw = neckYawTotal * 0.22 + grazeW * this.grazeYaw * 0.25;
      const headRoll = petW * clamp(this.petLookYaw, -0.7, 0.7) * 0.16 + treatW * clamp(this.treatLookYaw, -0.6, 0.6) * 0.10
        + idleW * 0.025 * Math.sin(t * 0.27 + 0.8) + grazeW * 0.08 * Math.sin(t * 0.3);
      q[BONE.neck1].setFromEuler(this._e.set(neck1X, neckYawTotal * 0.42, 0, 'YXZ'));
      q[BONE.neck2].setFromEuler(this._e.set(neck2X, neck2Yaw, 0, 'YXZ'));
      q[BONE.head].setFromEuler(this._e.set(headX, headYaw, headRoll, 'YXZ'));

      // ----- ears -----
      const earBackBase = -(mv * B.earBack) * 0.95 - petW * 0.24 + treatW * 0.18 - airEnv * 0.18 - grazeW * 0.05;
      for (let s = 0; s < 2; s++) {
        const e = this.earFlick[s];
        const flick = pulse(e.t, 0.06, 0.08, 0.22);
        const sideSign = s === 0 ? 1 : -1;
        const alert = 0.05 * Math.sin(t * 0.37 + s * 1.3) * idleW;
        const ex = earBackBase + alert * 0.5 + flick * (s === 0 ? -0.10 : -0.04) + petW * 0.06 * Math.sin(t * 10 + s);
        const ez = sideSign * (0.02 + flick * 0.42 + grazeW * 0.12 + (s === 0 ? 0.02 : -0.02)) - sideSign * scanYaw * 0.25;
        q[s === 0 ? BONE.earL : BONE.earR].setFromEuler(this._e.set(ex, sideSign * flick * 0.12, ez, 'YXZ'));
      }
      q[BONE.eyeL].identity(); q[BONE.eyeR].identity();

      // ----- tail -----
      const swish = this.tailSwish;
      const tailBase = mv * B.tailLift;
      const wave = mv * B.tailSwing;
      const liftPulse = 0.05 * idleW * Math.sin(t * 0.47 + 0.3) + petW * 0.05 - grazeW * 0.03;
      const tx = [0.52 * tailBase + liftPulse * 0.6, 0.28 * tailBase + liftPulse * 0.3, 0.15 * tailBase + airEnv * 0.05, 0.05 * tailBase];
      for (let i = 0; i < 4; i++) {
        const lag = i * 0.55;
        const lat = wave * 0.62 * Math.sin(w1 + B.tailPh - lag)
          + swish * (0.14 + 0.12 * i) * Math.sin(t * 2.35 - lag)
          + idleW * 0.045 * Math.sin(t * 0.5 - lag * 0.6)
          + petW * 0.10 * Math.sin(t * 3.0 - lag) * (0.5 + 0.25 * i)
          + grazeW * 0.12 * Math.sin(t * 1.7 - lag) * (i === 0 ? 0.6 : 1.0);
        const px = tx[i] + mv * 0.035 * Math.sin(w1 + B.tailPh + 0.8 - lag) * (i === 0 ? 0.4 : 1.0);
        q[BONE.tail1 + i].setFromEuler(this._e.set(px, 0, lat, 'XYZ'));
      }

      // ----- trunk forward kinematics -----
      const rootMat = this.P[0];
      this._v.set(swayX, bodyY, 0);
      rootMat.compose(this._v, q[0], this._one);
      for (let k = 1; k < this.trunk.length; k++) {
        const i = this.trunk[k], p = PARENT[i];
        this.P[i].compose(this.rel[i], q[i], this._one);
        this.P[i].premultiply(this.P[p]);
      }

      // ----- legs -----
      const duty = clamp(B.duty, 0.18, 0.8);
      const aEff = B.a * mv;
      const liftEff = B.lift * mv;
      for (let j = 0; j < 4; j++) {
        const leg = this.legs[j], key = leg.def.key;
        const off = B['off' + key];
        const u = fract(g - off);
        const info = this.legState[j];
        let stanceNow, zoff, yoff = 0, hoofAng = 0;
        if (u < duty) {
          stanceNow = true;
          const s = u / duty;
          zoff = aEff * (1 - 2 * s);
        } else {
          stanceNow = false;
          const s = (u - duty) / (1 - duty);
          zoff = hermiteSwing(s, aEff, duty);
          const arc = Math.pow(Math.max(0, Math.sin(Math.PI * s)), 1.15);
          yoff = liftEff * arc * (leg.def.front ? 1 : B.liftH);
          hoofAng = B.hoofFlex * arc * (leg.def.front ? 1.0 : 0.72) * mv;
        }
        // grazing stance: forelegs spread a little
        if (grazeW > 0.001 && leg.def.front) zoff += grazeW * (j === 0 ? 0.115 : -0.085);
        // jump tuck
        if (jumpW > 0.001) {
          if (leg.def.front) {
            yoff += 0.37 * airEnv * jumpW; zoff += (-0.23 * airEnv + 0.05 * jt) * jumpW;
            hoofAng += 0.35 * airEnv * jumpW;
          } else {
            yoff += 0.24 * airEnv * jumpW; zoff += 0.23 * airEnv * jumpW;
            hoofAng += 0.22 * airEnv * jumpW;
          }
        }
        const ty = leg.restT.y + yoff + H * jumpW;
        const tz = leg.restT.z + zoff;
        info.stanceNow = stanceNow; info.lift = ty - leg.restT.y; info.hoof = hoofAng;
        info.z = tz; info.y = ty;
        this._solveLeg(leg, ty, tz, hoofAng);
        // hoof-fall event
        if (this._prevStance[j] === false && stanceNow === true && this.move > 0.15 && !jumping) {
          const strength = clamp(this.move * (0.42 + 0.58 * clamp(this.speed / 7.2, 0, 1)), 0, 1.2);
          this.emit('hoof', { leg: key, strength, front: leg.def.front, x: leg.def.x, z: tz });
        }
        this._prevStance[j] = stanceNow;
      }

      // ----- carrot prop follows the muzzle while treating -----
      if (treatW > 0.01 && !this._headMat) { this._headMat = new T.Matrix4(); }
      if (treatW > 0.01) {
        const targetScale = pulse(2.7 - this.treatTimer, 0.16, 0.68, 0.16);
        this.carrotScale = damp(this.carrotScale, targetScale, 10, dt || 0.016);
        this.carrot.visible = this.carrotScale > 0.01;
        this._mouthRest = this._mouthRest || new T.Vector3(0, 1.235, 1.605);
        this._v.copy(this._mouthRest).sub(REST[BONE.head]).applyMatrix4(this.P[BONE.head]);
        const hm = this._headMat.extractRotation(this.P[BONE.head]);
        const fwd = new T.Vector3(0, 0, 1).applyMatrix4(hm);
        this._carrotQ = this._carrotQ || new T.Quaternion();
        this._carrotQ.setFromRotationMatrix(hm);
        const bobC = Math.sin(t * 7.0) * 0.008;
        this.carrot.position.set(this._v.x + fwd.x * 0.105, this._v.y + fwd.y * 0.105 - 0.018 + bobC, this._v.z + fwd.z * 0.105);
        this.carrot.quaternion.copy(this._carrotQ);
        this.carrot.scale.setScalar(this.carrotScale);
      } else {
        this.carrotScale = damp(this.carrotScale, 0, 10, dt || 0.016);
        if (this.carrotScale < 0.02) this.carrot.visible = false; else this.carrot.scale.setScalar(this.carrotScale);
      }
    }

    _solveLeg(leg, ty, tz, hoofAng) {
      const P = this.P;
      // P[parent] maps the parent's rest origin to its posed joint, so the shoulder
      // is P[parent] applied to the rest offset (restUpper - restParent).
      const S = this._v.copy(leg.restUpper).sub(REST[leg.parentBone]).applyMatrix4(P[leg.parentBone]);
      const sx = S.x, sy = S.y, sz = S.z;
      let dy = ty - sy, dz = tz - sz;
      let d = Math.hypot(dy, dz);
      const soft = (leg.L1 + leg.L2) * 0.992;
      let k = 1;
      if (d > soft) k = Math.min(1.075, d / soft);
      const l1 = leg.L1 * k, l2 = leg.L2 * k;
      let dc = Math.min(d, (l1 + l2) * 0.9995);
      dc = Math.max(dc, Math.abs(l1 - l2) + 0.0005);
      const beta = Math.atan2(dz, dy);
      const cosA = clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1);
      const alpha = Math.acos(cosA);
      const psi1 = beta + leg.bend * alpha;
      const ky = sy + l1 * Math.cos(psi1), kz = sz + l1 * Math.sin(psi1);
      const fy = sy + dc * Math.cos(beta), fz = sz + dc * Math.sin(beta);
      const psi2 = Math.atan2(fz - kz, fy - ky);
      const th1 = psi1 - leg.phi1, th2 = psi2 - leg.phi2;
      // If the target was out of reach, the hoof still points along the chain
      this._setLegBone(leg.upper, sx, sy, sz, th1, k);
      this._setLegBone(leg.lower, sx, ky, kz, th2, k);
      this._setLegBone(leg.hoof, sx, fy, fz, hoofAng, k);
      leg.last = { sx, sy, sz, ky, kz, fy, fz, th1, th2, th3: hoofAng, k };
    }

    _setLegBone(bone, jx, jy, jz, theta, k) {
      const c = Math.cos(theta), s = Math.sin(theta);
      const e = this.P[bone].elements;
      // R = Rx(theta) * k, translation = joint
      e[0] = k; e[4] = 0; e[8] = 0; e[12] = jx;
      e[1] = 0; e[5] = k * c; e[9] = -k * s; e[13] = jy;
      e[2] = 0; e[6] = k * s; e[10] = k * c; e[14] = jz;
      e[3] = 0; e[7] = 0; e[11] = 0; e[15] = 1;
    }

    // =========================================================================
    // CPU skinning + procedural hair motion
    // =========================================================================
    _updateSkinMatrices() {
      const M = this.skinM;
      for (let i = 0; i < NB; i++) {
        const e = this.P[i].elements, r = REST[i];
        const r00 = e[0], r01 = e[4], r02 = e[8];
        const r10 = e[1], r11 = e[5], r12 = e[9];
        const r20 = e[2], r21 = e[6], r22 = e[10];
        const b = i * 12;
        M[b] = r00; M[b + 1] = r01; M[b + 2] = r02;
        M[b + 3] = e[12] - (r00 * r.x + r01 * r.y + r02 * r.z);
        M[b + 4] = r10; M[b + 5] = r11; M[b + 6] = r12;
        M[b + 7] = e[13] - (r10 * r.x + r11 * r.y + r12 * r.z);
        M[b + 8] = r20; M[b + 9] = r21; M[b + 10] = r22;
        M[b + 11] = e[14] - (r20 * r.x + r21 * r.y + r22 * r.z);
      }
    }

    _skinAll(dt) {
      this._updateSkinMatrices();
      const M = this.skinM;
      // wind in horse-local space
      const w = this.wind || { x: 0.65, z: 0.25, gust: 0.5 };
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
      const lwx = w.x * cy - w.z * sy;
      const lwz = w.x * sy + w.z * cy;
      const gust = w.gust !== undefined ? w.gust : 0.5;
      const stream = clamp(this.speed / 7.2, 0, 1.15);
      const t = this.time;
      for (let mi = 0; mi < this.meshes.length; mi++) {
        const md = this.meshes[mi];
        const rp = md.restPos, rn = md.restNrm, pos = md.pos, nrm = md.nrm;
        const si = md.si, sw = md.sw, count = md.count;
        for (let v = 0; v < count; v++) {
          const i3 = v * 3, i4 = v * 4;
          const x = rp[i3], y = rp[i3 + 1], z = rp[i3 + 2];
          const nx = rn[i3], ny = rn[i3 + 1], nz = rn[i3 + 2];
          let ox = 0, oy = 0, oz = 0, mx = 0, my = 0, mz = 0;
          for (let k = 0; k < 4; k++) {
            const wt = sw[i4 + k]; if (wt === 0) continue;
            const b = si[i4 + k] * 12;
            const r00 = M[b], r01 = M[b + 1], r02 = M[b + 2], tx = M[b + 3];
            const r10 = M[b + 4], r11 = M[b + 5], r12 = M[b + 6], ty = M[b + 7];
            const r20 = M[b + 8], r21 = M[b + 9], r22 = M[b + 10], tz = M[b + 11];
            ox += wt * (r00 * x + r01 * y + r02 * z + tx);
            oy += wt * (r10 * x + r11 * y + r12 * z + ty);
            oz += wt * (r20 * x + r21 * y + r22 * z + tz);
            mx += wt * (r00 * nx + r01 * ny + r02 * nz);
            my += wt * (r10 * nx + r11 * ny + r12 * nz);
            mz += wt * (r20 * nx + r21 * ny + r22 * nz);
          }
          if (md.hair && md.flow.length) {
            const f = md.flow[v];
            if (f > 0.002) {
              const amp = f * f;
              const fAmp = Math.sqrt(f);
              const ph = x * 2.1 + z * 1.3 + y * 0.7 + mi * 1.7;
              const sway = Math.sin(t * 2.05 + ph) * 0.62 + Math.sin(t * 3.6 + ph * 1.63) * 0.38;
              const side = Math.cos(t * 1.75 + ph * 0.8 + 0.6);
              const wx = lwx * w.gustGain;
              const wz = lwz * w.gustGain;
              ox += (wx * 0.095 * (0.55 + 0.55 * gust) + side * 0.024 + 0.035 * stream * f) * amp;
              oy += (Math.sin(t * 3.1 + ph * 1.27) * 0.02 + Math.abs(sway) * 0.014 * (0.4 + stream)) * amp + 0.018 * stream * amp * Math.sin(t * 8.5 + ph);
              oz += (wz * 0.095 * (0.55 + 0.55 * gust) + sway * 0.024 - 0.11 * stream * f) * amp;
              if (md.name === 'tail') {
                // tail streams further behind at speed, with a travelling ripple
                oz -= stream * 0.30 * amp * (0.75 + 0.25 * Math.sin(t * 5.2 + y * 2.2));
                oy += stream * 0.09 * amp + 0.035 * stream * amp * Math.sin(t * 6.0 + y * 2.4);
                ox += (0.05 * stream + 0.03) * amp * Math.sin(t * 3.4 + y * 1.9 + z);
              }
            }
          }
          pos[i3] = ox; pos[i3 + 1] = oy; pos[i3 + 2] = oz;
          const l = Math.hypot(mx, my, mz) || 1;
          nrm[i3] = mx / l; nrm[i3 + 1] = my / l; nrm[i3 + 2] = mz / l;
        }
        md.geom.attributes.position.needsUpdate = true;
        md.geom.attributes.normal.needsUpdate = true;
      }
    }

    _stepLids() {
      const ph = this.P[BONE.head];
      const qh = this._q1.setFromRotationMatrix(ph);
      for (let i = 0; i < 2; i++) {
        const mesh = this.lids[i], u = mesh.userData;
        this._v.copy(u.e.restEye).sub(REST[BONE.head]).applyMatrix4(ph);
        mesh.position.copy(this._v);
        const k = smoothBlink(this.blink);
        this._q2.copy(u.qOpen).slerp(u.qClosed, k);
        mesh.quaternion.copy(qh).multiply(this._q2);
      }
    }

    // =========================================================================
    // Behaviour, locomotion & public API
    // =========================================================================
    setGait(name) {
      if (!(name in GAIT_INDEX)) return false;
      if (this.gait === name) return false;
      this.gait = name;
      if (name !== 'stand') {
        this.lastMoveGait = name;
        this.gwTarget = GAIT_ORDER.map((g) => (g === name ? 1 : 0));
        this.standTime = 0;
      }
      return true;
    }

    nextGait(dir) {
      const order = ['stand', 'walk', 'trot', 'canter', 'gallop'];
      const idx = clamp(order.indexOf(this.gait) + dir, 0, order.length - 1);
      return this.setGait(order[idx]);
    }

    pet(cameraWorld) {
      if (this.petTimer > 0.55 || this.jumping) return false;
      this.petTimer = 1.9;
      this.autoGraze = this.autoGraze !== false;
      this.grazeActive = false;
      this.standTime = Math.min(this.standTime, 2.0);
      this._lookFromCamera(cameraWorld, false);
      this.emit('nicker');
      return true;
    }

    treat(cameraWorld) {
      if (this.treatTimer > 0.15 || this.jumping) return false;
      this.treatTimer = 2.7;
      this.grazeActive = false;
      this.standTime = 0;
      this._treatChewStep = 0;
      this._chewAt = [1.78, 1.46, 1.14, 0.82, 0.5];
      this._lookFromCamera(cameraWorld, true);
      this.emit('nicker', { soft: true });
      return true;
    }

    _lookFromCamera(cameraWorld, forTreat) {
      let lx = 1.4, lz = 2.2, ly = 0.2;
      if (cameraWorld) {
        const dx = cameraWorld.x - this.pos.x, dz = cameraWorld.z - this.pos.z;
        const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
        lx = dx * cy - dz * sy;
        lz = dx * sy + dz * cy;
        ly = cameraWorld.y - 1.5;
      }
      const yaw = clamp(Math.atan2(lx, Math.max(1.0, lz + 1.3)), -0.72, 0.72);
      if (forTreat) {
        this.treatLookYaw = yaw * 0.8;
        this.treatLookPitch = clamp(-ly * 0.10, -0.10, 0.16);
      } else {
        this.petLookYaw = yaw;
        this.petLookPitch = clamp(-ly * 0.16, -0.16, 0.14);
      }
    }

    jump() {
      if (this.jumping || this.treatTimer > 0.5) return false;
      this.jumping = true;
      this.jumpT = 0;
      this.jumpDur = 0.82;
      this.jumpH = 0.54;
      this.grazeActive = false;
      this.standTime = 0;
      this.emit('jump');
      return true;
    }

    reset() {
      this.pos.set(0, 0, 0); this.yaw = 0; this.yawRate = 0; this.speed = 0;
      this.gait = 'stand'; this.lastMoveGait = 'walk'; this.move = 0; this.mv = 0; this.cycle = 0;
      this.gw = [1, 0, 0, 0]; this.gwTarget = [0, 0, 0, 0];
      this.petTimer = 0; this.petW = 0; this.treatTimer = 0; this.treatW = 0; this.carrot.visible = false;
      this.jumping = false; this.jumpT = 0; this.jumpH = 0;
      this.grazeActive = false; this.grazeW = 0; this.grazeCooldown = 8; this.standTime = 0;
      this.steerInput = 0; this.autoSteer = 0; this.tailSwish = 0; this.swishAge = 0; this.swishClock = 3;
      this.blink = 0; this.blinkDir = 0; this.blinkT = 2.4;
      for (let j = 0; j < 4; j++) this._prevStance[j] = true;
      this._blendGait();
    }

    _stepBehaviour(dt, env) {
      const t = this.time;
      // ---- gait weights ----
      if (this.gait !== 'stand' && this.gwTarget) {
        for (let i = 0; i < 4; i++) this.gw[i] = damp(this.gw[i], this.gwTarget[i], 2.4, dt);
        const sum = this.gw[0] + this.gw[1] + this.gw[2] + this.gw[3] || 1;
        for (let i = 0; i < 4; i++) this.gw[i] /= sum;
      }
      const targetMove = this.gait === 'stand' ? 0 : 1;
      this.move = damp(this.move, targetMove, targetMove > this.move ? 2.9 : 2.5, dt);
      if (this.gait === 'stand' && this.move < 0.002) this.move = 0;
      this.mv = this.move;
      this._blendGait();
      if (this.gait !== 'stand' || this.move > 0.003) {
        this.cycle = fract(this.cycle + dt / Math.max(0.2, this.B.T));
      }
      this.speed = 2 * this.B.a * this.move / (this.B.duty * this.B.T);
      this.speedKmh = this.speed * 3.6;

      // ---- blink ----
      if (this.blinkDir === 0) {
        this.blinkT -= dt;
        if (this.blinkT <= 0) { this.blinkDir = 1; this.blink = 0; }
      } else if (this.blinkDir === 1) {
        this.blink += dt / 0.07;
        if (this.blink >= 1) { this.blink = 1; this.blinkDir = -1; this.blinkT = 0.045 + Math.random() * 0.035; }
      } else {
        this.blinkT -= dt;
        if (this.blinkT > 0) { this.blink = 1; }
        else {
          this.blink -= dt / 0.14;
          if (this.blink <= 0) {
            this.blink = 0; this.blinkDir = 0;
            this.blinkT = 2.1 + Math.random() * 4.3;
            if (Math.random() < 0.24) this.blinkT = 0.13;
          }
        }
      }

      // ---- ears ----
      for (let s = 0; s < 2; s++) {
        if (this.earFlick[s].t > 0) {
          this.earFlick[s].t += dt;
          if (this.earFlick[s].t > 0.42) this.earFlick[s].t = 0;
        }
        if (t > this.earNext[s]) {
          if (Math.random() < 0.72) this.earFlick[s].t = 0.001;
          this.earNext[s] = t + 2.2 + Math.random() * 4.8;
        }
      }

      // ---- tail swish ----
      if (this.swishAge > 0) {
        this.swishAge += dt;
        this.tailSwish = Math.sin(Math.PI * clamp(this.swishAge / this.swishClock, 0, 1));
        if (this.swishAge >= this.swishClock) {
          this.swishAge = 0; this.tailSwish = 0;
          this.swishClock = 3.2 + Math.random() * 4.2;
        }
      } else {
        this.swishClock -= dt;
        if (this.swishClock <= 0) {
          this.swishAge = 0.0001;
          this.swishClock = 1.25 + Math.random() * 0.9;
        }
      }

      // ---- petting ----
      if (this.petTimer > 0) this.petTimer = Math.max(0, this.petTimer - dt);
      this.petW = damp(this.petW, this.petTimer > 0 ? 1 : 0, this.petTimer > 0 ? 7.5 : 4.5, dt);
      if (this.petCooldown > 0) this.petCooldown -= dt;

      // ---- treating ----
      if (this.treatTimer > 0) {
        this.treatTimer -= dt;
        while (this._treatChewStep < this._chewAt.length && this.treatTimer < this._chewAt[this._treatChewStep]) {
          this._treatChewStep++;
          this.emit('chew', { index: this._treatChewStep });
        }
        if (this.treatTimer <= 0) {
          this.treatTimer = 0;
          this.emit('treat_done');
        }
      }
      const treatActive = this.treatTimer > 0.16 && this.treatTimer < 2.52;
      this.treatW = damp(this.treatW, treatActive ? 1 : 0, treatActive ? 7 : 5, dt);

      // ---- jump ----
      if (this.jumping) {
        this.jumpT += dt;
        if (this.jumpT >= this.jumpDur) {
          this.jumping = false;
          this.jumpT = 0;
          this.emit('landed', { strength: 0.9 });
        }
      }

      // ---- grazing ----
      const standing = this.gait === 'stand' && this.move < 0.05 && this.petTimer <= 0 && this.treatTimer <= 0 && !this.jumping;
      if (this.grazeActive) {
        if (!standing) {
          this.grazeActive = false;
          this.grazeCooldown = 4.5 + Math.random() * 4;
        } else {
          this.grazeTimer -= dt;
          if (this.grazeTimer <= 0) {
            this.grazeActive = false;
            this.grazeCooldown = 5 + Math.random() * 5;
            this.standTime = 1.5;
          }
        }
      } else if (standing && this.autoGraze !== false) {
        this.standTime += dt;
        if (this.grazeCooldown > 0) this.grazeCooldown -= dt;
        if (this.standTime > 6.2 && this.grazeCooldown <= 0) {
          this.grazeActive = true;
          this.grazeTimer = 5.2 + Math.random() * 3.2;
          this.grazeYaw = (Math.random() * 2 - 1) * 0.18;
          this.standTime = 2.0;
        }
      } else if (!standing) {
        this.standTime = 0;
      }
      this.grazeW = damp(this.grazeW, this.grazeActive ? 1 : 0, this.grazeActive ? 1.5 : 2.6, dt);

      // ---- occasional soft snort when idle ----
      if (standing && this.grazeW < 0.2) {
        this.snortNext -= dt;
        if (this.snortNext <= 0) { this.emit('snort'); this.snortNext = 16 + Math.random() * 20; }
      }
    }

    _stepMotion(dt, env) {
      const mv = this.move;
      const user = clamp(this.steerInput || 0, -1, 1);
      const r = Math.hypot(this.pos.x, this.pos.z);
      const lim = this.arena.limit;
      let assist = 0, prox = 0;
      if (mv > 0.02 && r > 1e-4) {
        prox = sstep(this.arena.assistStart, lim - 1.4, r);
        if (prox > 0.001) {
          const nx = this.pos.x / r, nz = this.pos.z / r;
          const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
          const tangComp = nx * fz - nz * fx;
          let sgn = tangComp >= 0 ? 1 : -1;
          if (Math.abs(tangComp) < 0.10) sgn = user !== 0 ? Math.sign(user) : 1;
          const tin = 0.20 + 0.85 * prox;
          const dx = -sgn * nz - tin * nx, dz = sgn * nx - tin * nz;
          const yd = Math.atan2(dx, dz);
          const diff = wrapAngle(yd - this.yaw);
          assist = clamp(diff * 2.3, -1, 1) * prox;
        }
      }
      this.autoSteer = assist;
      const steerEff = clamp(user * (1 - 0.78 * prox) + assist, -1, 1);
      const spdN = clamp(this.speed / 7.2, 0, 1);
      const turnRate = 1.55 + 0.5 * (1 - spdN);
      let yawTargetRate = 0;
      if (mv > 0.02 && !this.jumping) {
        yawTargetRate = steerEff * turnRate * clamp(mv * 1.6, 0, 1);
      } else if (mv > 0.02 && this.jumping) {
        yawTargetRate = steerEff * 0.35;
      }
      this.yawRate = damp(this.yawRate, yawTargetRate, 6.0, dt);
      this.yaw += this.yawRate * dt;
      // wrap yaw gently
      if (this.yaw > Math.PI) this.yaw -= TAU; else if (this.yaw < -Math.PI) this.yaw += TAU;

      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      this.pos.x += fx * this.speed * dt;
      this.pos.z += fz * this.speed * dt;

      // hard safety boundary — shoulder along the rail if we ever touch it
      const r2 = Math.hypot(this.pos.x, this.pos.z);
      if (r2 > lim) {
        this.pos.x *= lim / r2; this.pos.z *= lim / r2;
        const nx = this.pos.x / lim, nz = this.pos.z / lim;
        const radial = fx * nx + fz * nz;
        if (radial > 0.02) {
          const tangComp = nx * fz - nz * fx;
          const sgn = tangComp >= 0 ? 1 : -1;
          const yd = Math.atan2(-sgn * nz, sgn * nx);
          this.yaw = dampAngle(this.yaw, yd, 7, dt);
        }
      }
      this.group.position.set(this.pos.x, 0, this.pos.z);
      this.group.rotation.y = this.yaw;
      this.group.updateMatrixWorld(true);
    }

    update(dt, env) {
      dt = clamp(dt || 0.016, 0, 0.05);
      this.time += dt;
      this._stepBehaviour(dt, env);
      this._stepMotion(dt, env);
      this._updatePose(dt);
      this._skinAll(dt);
      this._stepLids();
    }

    // ----- helpers for the surrounding experience -----
    getMuzzleWorld(out) {
      const m = this._mouthRest || (this._mouthRest = new T.Vector3(0, 1.235, 1.605));
      out = out || new T.Vector3();
      out.copy(m).sub(REST[BONE.head]).applyMatrix4(this.P[BONE.head]);
      return this.group.localToWorld(out);
    }

    getHeadWorld(out) {
      out = out || new T.Vector3();
      out.set(0, 1.72, 1.27).sub(REST[BONE.head]).applyMatrix4(this.P[BONE.head]);
      return this.group.localToWorld(out);
    }

    getHeartOriginWorld(out) {
      out = out || new T.Vector3();
      out.set(0, 1.88, 1.30).sub(REST[BONE.head]).applyMatrix4(this.P[BONE.head]);
      return this.group.localToWorld(out);
    }

    getFocusWorld(out) {
      out = out || new T.Vector3();
      out.set(this.pos.x, 1.02, this.pos.z);
      return out;
    }

    getHoofWorld(legKey, out) {
      out = out || new T.Vector3();
      const j = LEG_KEYS.indexOf(legKey);
      const leg = this.legs[j < 0 ? 0 : j];
      const info = this.legState[j < 0 ? 0 : j];
      out.set(leg.def.x * 0.8, 0.02, info.z + (leg.def.front ? 0.07 : -0.06));
      return this.group.localToWorld(out);
    }

    getSpeedKmh() { return this.speed * 3.6; }

    // For offline rig snapshots / debugging: pose the horse at an exact gait phase.
    setPose(gait, phase, move) {
      const name = gait === 'stand' ? 'walk' : gait;
      const gi = GAIT_ORDER.indexOf(name);
      this.gw = [0, 0, 0, 0]; this.gw[Math.max(0, gi)] = 1;
      this.gait = gait; this.lastMoveGait = name;
      this.move = gait === 'stand' ? 0 : (move === undefined ? 1 : move);
      this.mv = this.move;
      this.cycle = phase || 0;
      this.B = null; this._blendGait();
      this.speed = 2 * this.B.a * this.move / (this.B.duty * this.B.T);
      this.group.position.set(this.pos.x, 0, this.pos.z);
      this.group.rotation.y = this.yaw;
      this.group.updateMatrixWorld(true);
      this._updatePose(0.016);
      this._skinAll(0.016);
      this._stepLids();
    }

    static async create(renderer) {
      const loader = new T.TextureLoader();
      const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      const keys = ['coatColor', 'coatNormal', 'coatAO', 'hairColor', 'hairNormal', 'eye'];
      const loaded = await Promise.all(keys.map(async (k) => {
        const tex = await loader.loadAsync(A.textures[k]);
        if (k === 'coatColor' || k === 'hairColor' || k === 'eye') tex.colorSpace = T.SRGBColorSpace;
        else tex.colorSpace = T.NoColorSpace;
        tex.anisotropy = anisotropy;
        tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        return [k, tex];
      }));
      const textures = {};
      loaded.forEach(([k, v]) => { textures[k] = v; });
      return new EquusHorse(textures, { anisotropy });
    }
  }

  window.EquusHorse = EquusHorse;
  window.EQUUS_COATS = COATS;
  window.EQUUS_GAITS = GAITS;
})();
