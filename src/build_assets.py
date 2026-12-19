"""Turn the raw horse scan/mesh into a compact, rigged, ready-for-three.js asset.

Coordinates: three.js space, metres, +Y up, +Z forward (the horse faces +Z).
Raw source coordinates are scaled by SCALE, lifted so the hooves rest at y=0,
and recentred so the barrel is over the origin.
"""
import base64, json, math, os
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'assets', 'horse_raw.npz')
OPT = os.path.join(ROOT, 'assets', 'source-textures')
OUT_JS = os.path.join(ROOT, 'assets', 'horse-data.js')

S = 0.18            # raw units -> metres (horse stands ~1.72 m at the ears, 1.51 m at the croup)
YOFF = 5.01         # raw hoof ground level
ZOFF = 0.70         # recentre along the body
d = np.load(RAW)

def to_m(p):
    p = np.asarray(p, dtype=np.float64)
    return np.stack([p[..., 0] * S, (p[..., 1] + YOFF) * S, (p[..., 2] + ZOFF) * S], axis=-1)

def ss(x, a, b):
    """Smoothstep from a to b (a may be greater than b for a reversed ramp)."""
    t = np.clip((np.asarray(x, dtype=np.float64) - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)

# ---------------------------------------------------------------------------
# Skeleton (raw landmark coordinates; converted to metres below)
# ---------------------------------------------------------------------------
# name, parent, raw head position
BONE_DEFS = [
    ('root',      None,       (0.0, -5.01, -0.70)),
    ('body',      'root',     (0.0, 1.30, -3.20)),
    ('spine',     'body',     (0.0, 0.90, -1.15)),
    ('chest',     'spine',    (0.0, 1.30,  1.05)),
    ('neck1',     'chest',    (0.0, 1.85,  2.05)),
    ('neck2',     'neck1',    (0.0, 3.35,  4.25)),
    ('head',      'neck2',    (0.0, 4.15,  6.35)),
    ('earL',      'head',     (0.56, 4.03, 6.95)),
    ('earR',      'head',     (-0.56, 4.03, 6.95)),
    ('eyeL',      'head',     (0.437, 3.122, 7.175)),
    ('eyeR',      'head',     (-0.437, 3.122, 7.175)),
    ('tail1',     'body',     (0.0, 2.55, -4.35)),
    ('tail2',     'tail1',    (0.0, 1.25, -4.85)),
    ('tail3',     'tail2',    (0.0, -0.45, -5.35)),
    ('tail4',     'tail3',    (0.0, -2.15, -5.55)),
    # fore legs (parent chest) -- virtual knee sits a little forward of the sculpted knee to give IK reach
    ('foreUpperL', 'chest',      (1.30, 1.05, 1.82)),
    ('foreLowerL', 'foreUpperL', (1.30, -2.20, 2.55)),
    ('foreHoofL',  'foreLowerL', (1.30, -4.03, 1.80)),
    ('foreUpperR', 'chest',      (-1.30, 1.05, 1.82)),
    ('foreLowerR', 'foreUpperR', (-1.30, -2.20, 2.55)),
    ('foreHoofR',  'foreLowerR', (-1.30, -4.03, 1.80)),
    # hind legs (parent body) -- virtual hock sits slightly behind the sculpted hock
    ('hindUpperL', 'body',       (1.00, 1.35, -3.10)),
    ('hindLowerL', 'hindUpperL', (1.00, -2.15, -3.42)),
    ('hindHoofL',  'hindLowerL', (1.00, -4.08, -2.64)),
    ('hindUpperR', 'body',       (-1.00, 1.35, -3.10)),
    ('hindLowerR', 'hindUpperR', (-1.00, -2.15, -3.42)),
    ('hindHoofR',  'hindLowerR', (-1.00, -4.08, -2.64)),
]
BONE_INDEX = {n: i for i, (n, _, _) in enumerate(BONE_DEFS)}
PARENTS = [BONE_INDEX[p] if p is not None else -1 for _, p, _ in BONE_DEFS]

# ---------------------------------------------------------------------------
# Axial chain weights (body, spine, chest, neck1, neck2, head)
# ---------------------------------------------------------------------------
AXIAL_PTS = [(1.30, -3.20), (0.90, -1.15), (1.30, 1.05), (1.85, 2.05), (3.35, 4.25), (4.15, 6.35), (2.35, 8.25)]
seg_len = [math.dist(AXIAL_PTS[i], AXIAL_PTS[i + 1]) for i in range(len(AXIAL_PTS) - 1)]
s_at = [0.0]
for l in seg_len: s_at.append(s_at[-1] + l)
s2, s3, s4, s5, s6 = s_at[2], s_at[3], s_at[4], s_at[5], s_at[6]
AXIAL_BONES = ['body', 'spine', 'chest', 'neck1', 'neck2', 'head']
AXIAL_CENTERS = [
    s_at[0] - 1.0,
    s_at[1],
    s2 + 0.15 * (s3 - s2),
    s3 + 0.38 * (s4 - s3),
    s4 + 0.45 * (s5 - s4),
    s5 + 0.55 * (s6 - s5),
]

def project_axial(y, z):
    """Arc-length coordinate of the nearest point on the (y,z) spine polyline."""
    best_d2, best_s = 1e18, 0.0
    for i in range(len(AXIAL_PTS) - 1):
        ay, az = AXIAL_PTS[i]; by, bz = AXIAL_PTS[i + 1]
        dy, dz = by - ay, bz - az
        L2 = dy * dy + dz * dz
        t = ((y - ay) * dy + (z - az) * dz) / L2
        t = min(1.0, max(0.0, t))
        py, pz = ay + dy * t, az + dz * t
        d2 = (y - py) ** 2 + (z - pz) ** 2
        if d2 < best_d2:
            best_d2, best_s = d2, s_at[i] + t * seg_len[i]
    return best_s

def axial_weights(y, z):
    s = project_axial(y, z)
    if s <= AXIAL_CENTERS[0]:
        return [('body', 1.0)]
    if s >= AXIAL_CENTERS[-1]:
        return [('head', 1.0)]
    for i in range(len(AXIAL_CENTERS) - 1):
        a, b = AXIAL_CENTERS[i], AXIAL_CENTERS[i + 1]
        if a <= s <= b:
            t = (s - a) / (b - a)
            t = t * t * (3 - 2 * t) * 0.65 + t * 0.35
            return [(AXIAL_BONES[i], 1 - t), (AXIAL_BONES[i + 1], t)]
    return [('head', 1.0)]

# ---------------------------------------------------------------------------
# Body weights
# ---------------------------------------------------------------------------
def body_weights(x, y, z):
    """Skin weights in raw source coordinates (x lateral, y up, z forward)."""
    ax = abs(x)
    side = 'L' if x >= 0 else 'R'
    ym = (y + YOFF) * S          # metres above ground, for intuitive vertical blends
    zm = (z + ZOFF) * S
    w = {}

    # ears
    w_ear = float(ss(z, 6.68, 7.02) * ss(y, 3.98, 4.24) * ss(ax, 0.55, 0.72))
    if w_ear > 0.001:
        w['ear' + side] = w_ear

    # forelegs: the limb follows the shoulder bone below the elbow, blending into
    # the chest between 0.80 m and 1.16 m above the ground.
    fore_top = float(ss(ym, 1.16, 0.80))
    fore_zm = float(ss(z, 0.95, 1.35) * (1.0 - ss(z, 3.15, 3.75)))
    fore_xm = float(ss(ax, 0.32, 0.80))
    w_fore = float(np.clip(fore_top * fore_zm * fore_xm * (1.0 - w_ear), 0.0, 1.0))
    if w_fore > 0.0005:
        lo = float(ss(y, -1.88, -2.66))
        ho = float(ss(y, -3.76, -4.36))
        w['foreUpper' + side] = w.get('foreUpper' + side, 0.0) + w_fore * (1 - lo)
        w['foreLower' + side] = w.get('foreLower' + side, 0.0) + w_fore * lo * (1 - ho)
        w['foreHoof' + side] = w.get('foreHoof' + side, 0.0) + w_fore * lo * ho

    # hind legs: a broad haunch follows the upper leg, fading into the croup above
    # ~1.14 m and into the flank towards the front; the cannon & hoof take over
    # smoothly around the hock and fetlock.
    lower = float(ss(y, 0.62, 0.08) * ss(ax, 0.30, 0.70) * (1.0 - ss(z, -1.35, -0.55)))
    haunch = float((1.0 - ss(y, 1.30, 2.40)) * (1.0 - ss(z, -1.35, -0.55)) * ss(z, -5.15, -4.45) * ss(ax, 0.25, 0.72))
    w_hind = float(np.clip(max(lower, haunch) * (1.0 - w_ear), 0.0, 1.0))
    if w_hind > 0.0005:
        lo = float(ss(y, -1.86, -2.62))
        ho = float(ss(y, -3.78, -4.38))
        w['hindUpper' + side] = w.get('hindUpper' + side, 0.0) + w_hind * (1 - lo)
        w['hindLower' + side] = w.get('hindLower' + side, 0.0) + w_hind * lo * (1 - ho)
        w['hindHoof' + side] = w.get('hindHoof' + side, 0.0) + w_hind * lo * ho

    # remaining influences come from the axial chain
    used = min(1.0, sum(w.values()))
    rest = max(0.0, 1.0 - used)
    if rest > 0.0005:
        for name, ww in axial_weights(y, z):
            w[name] = w.get(name, 0.0) + rest * ww
    items = sorted(((k, v) for k, v in w.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
    tot = sum(v for _, v in items)
    return [(BONE_INDEX[k], v / tot) for k, v in items]

# ---------------------------------------------------------------------------
# Hair weights
# ---------------------------------------------------------------------------
TAIL_Y_CENTERS = [(2.62, 'body'), (1.95, 'tail1'), (0.45, 'tail2'), (-1.15, 'tail3'), (-2.95, 'tail4')]
def tail_weights(x, y, z):
    if y >= TAIL_Y_CENTERS[0][0]:
        return [(BONE_INDEX['tail1'], 1.0)]
    if y <= TAIL_Y_CENTERS[-1][0]:
        return [(BONE_INDEX['tail4'], 1.0)]
    for i in range(len(TAIL_Y_CENTERS) - 1):
        ya, na = TAIL_Y_CENTERS[i]; yb, nb = TAIL_Y_CENTERS[i + 1]
        if yb <= y <= ya:
            t = (ya - y) / (ya - yb)
            t = t * t * (3 - 2 * t) * 0.5 + t * 0.5
            out = {}
            out[na] = out.get(na, 0.0) + (1 - t)
            out[nb] = out.get(nb, 0.0) + t
            return [(BONE_INDEX[k], v) for k, v in out.items() if v > 1e-4]
    return [(BONE_INDEX['tail4'], 1.0)]

def mane_weights(x, y, z):
    s = project_axial(y, z)
    # mana only needs chest / neck / head; fold any body & spine influence forward into chest
    if s <= AXIAL_CENTERS[2]:
        return [(BONE_INDEX['chest'], 1.0)]
    if s >= AXIAL_CENTERS[-1]:
        return [(BONE_INDEX['head'], 1.0)]
    out = {}
    for i in range(len(AXIAL_CENTERS) - 1):
        a, b = AXIAL_CENTERS[i], AXIAL_CENTERS[i + 1]
        if a <= s <= b:
            t = (s - a) / (b - a)
            na = AXIAL_BONES[i] if AXIAL_BONES[i] in ('chest', 'neck1', 'neck2', 'head') else 'chest'
            nb = AXIAL_BONES[i + 1]
            out[na] = out.get(na, 0.0) + (1 - t)
            out[nb] = out.get(nb, 0.0) + t
            break
    items = sorted(((k, v) for k, v in out.items() if v > 1e-4), key=lambda kv: -kv[1])[:4]
    tot = sum(v for _, v in items)
    return [(BONE_INDEX[k], v / tot) for k, v in items]

# ---------------------------------------------------------------------------
# Geometry assembly (dedupe by vertex + UV so seams work)
# ---------------------------------------------------------------------------
def build_mesh(vraw, tris, uvs, tnrm, weight_fn=None, uv_override=None, nrm_override=None, flow_fn=None):
    """tris: (T,3) indices into vraw; uvs: (T,3,2); tnrm: (T,3,3) corner normals.
    Corners are deduplicated by (vertex, uv, normal) so custom normals and UV seams survive."""
    key_to_new = {}
    corner_new = np.zeros((len(tris), 3), dtype=np.int64)
    orig_of_new, uv_of_new, nrm_of_new = [], [], []
    for ti in range(len(tris)):
        for k in range(3):
            vi = int(tris[ti, k])
            uv = uv_override[vi] if uv_override is not None else uvs[ti, k]
            uv = (round(float(uv[0]), 5), round(float(uv[1]), 5))
            nr = nrm_override[vi] if nrm_override is not None else tnrm[ti, k]
            nr = np.asarray(nr, dtype=np.float64)
            nr = nr / max(np.linalg.norm(nr), 1e-12)
            nk = (round(float(nr[0]), 3), round(float(nr[1]), 3), round(float(nr[2]), 3))
            key = (vi, uv, nk)
            ni = key_to_new.get(key)
            if ni is None:
                ni = len(orig_of_new)
                key_to_new[key] = ni
                orig_of_new.append(vi)
                uv_of_new.append(uv)
                nrm_of_new.append(nr)
            corner_new[ti, k] = ni
    orig_of_new = np.array(orig_of_new, dtype=np.int64)
    uv_of_new = np.array(uv_of_new, dtype=np.float64)
    nrm_m = np.array(nrm_of_new, dtype=np.float64)
    pos_m = to_m(vraw[orig_of_new])
    flow = np.zeros(len(orig_of_new))
    if flow_fn is not None:
        flow = flow_fn(vraw[orig_of_new])
    skin_idx = np.zeros((len(orig_of_new), 4), dtype=np.int32)
    skin_w = np.zeros((len(orig_of_new), 4), dtype=np.float64)
    if weight_fn is not None:
        cache = {}
        for ni, vi in enumerate(orig_of_new):
            vi = int(vi)
            ww = cache.get(vi)
            if ww is None:
                p = vraw[vi]
                ww = weight_fn(float(p[0]), float(p[1]), float(p[2]))
                cache[vi] = ww
            for j, (bi, bw) in enumerate(ww[:4]):
                skin_idx[ni, j] = bi
                skin_w[ni, j] = bw
    return {
        'key_to_new': corner_new,
        'orig': orig_of_new,
        'pos': pos_m,
        'nrm': nrm_m,
        'uv': uv_of_new,
        'flow': flow,
        'skin_idx': skin_idx,
        'skin_w': skin_w,
    }

def mesh_json(built, tris, flow_round=3):
    pos = built['pos']; nrm = built['nrm']; uv = built['uv']; flow = built['flow']
    si = built['skin_idx']; sw = built['skin_w']
    # reorder triangles for smooth shading / GPU cache goodness? Keep simple.
    return {
        'positions': [round(float(v), 5) for v in pos.reshape(-1)],
        'normals': [round(float(v), 5) for v in nrm.reshape(-1)],
        'uvs': [round(float(v), 5) for v in uv.reshape(-1)],
        'flow': [round(float(v), flow_round) for v in flow],
        'skinIndices': si.reshape(-1).astype(int).tolist(),
        'skinWeights': [round(float(v), 5) for v in sw.reshape(-1)],
        'indices': built['key_to_new'].reshape(-1).astype(int).tolist(),
    }

def hair_shade(flow, base=0.55, tip=1.0):
    return (base + (tip - base) * flow).tolist()

# --- body ---
bw = build_mesh(d['body_v'], d['body_tris'], d['body_uv'], d['body_tnrm'], weight_fn=body_weights)
print('body unique verts', len(bw['orig']))

# --- mane ---
crest_z = np.array([1.7, 2.5, 3.3, 4.1, 4.9, 5.7, 6.4, 7.0, 7.8])
crest_y = np.array([3.05, 3.25, 3.62, 3.92, 4.22, 4.45, 4.56, 4.50, 3.85])
def mane_flow(v):
    cy = np.interp(v[:, 2], crest_z, crest_y)
    return np.clip((cy - v[:, 1]) / 1.35, 0.0, 1.0)
mw = build_mesh(d['mane_v'], d['mane_tris'], d['mane_uv'], d['mane_tnrm'], weight_fn=mane_weights, flow_fn=mane_flow)
print('mane unique verts', len(mw['orig']))

# --- tail ---
def tail_flow(v):
    return np.clip((2.25 - v[:, 1]) / 4.9, 0.0, 1.0)
tw = build_mesh(d['tail_v'], d['tail_tris'], d['tail_uv'], d['tail_tnrm'], weight_fn=tail_weights, flow_fn=tail_flow)
print('tail unique verts', len(tw['orig']))

# --- eyes: generate a clean planar-projected iris UV facing outwards ---
def eye_setup(key, center, outward, bone_name, scale=1.13, proud=0.034):
    v = d[key + '_v']; tris = d[key + '_tris']; nrm = d[key + '_nrm']
    center = np.array(center, dtype=np.float64)
    o = np.array(outward, dtype=np.float64); o /= np.linalg.norm(o)
    # seat the globe slightly prouder in the socket and a touch larger so the iris reads clearly
    v = center + (v - center) * scale + o * proud
    up = np.array([0.0, 1.0, 0.0])
    t1 = np.cross(up, o); t1 /= np.linalg.norm(t1)   # horizontal tangent
    t2 = np.cross(o, t1); t2 /= np.linalg.norm(t2)   # vertical tangent
    rel = v - center
    rad = np.max(np.linalg.norm(rel, axis=1))
    dn = rel / rad
    a = dn @ t1; b = dn @ t2; c = dn @ o
    # Map the front hemisphere onto the central part of the iris photo. Behind the eye
    # the two halves are folded so the sclera stays around the outside.
    R = 0.47
    r_xy = np.sqrt(a * a + b * b)
    ang = np.arctan2(b, a)
    rr = R * np.minimum(1.0, r_xy * 0.94 + np.maximum(0.0, -c) * 0.2)
    u = 0.5 + rr * np.cos(ang)
    vv = 0.5 + rr * np.sin(ang)
    uv_per_vertex = np.stack([u, vv], axis=1)
    sw = np.zeros((len(v), 4)); sw[:, 0] = 1.0
    si = np.zeros((len(v), 4), dtype=np.int32); si[:, 0] = BONE_INDEX[bone_name]
    # use radial normals from the eye centre for perfectly smooth globes
    nn = dn.copy()
    built = build_mesh(v, tris, None, None, uv_override=uv_per_vertex, nrm_override=nn)
    built['skin_idx'] = si[built['orig']]; built['skin_w'] = sw[built['orig']]
    return built, tris, center, rad

e1, t1, c1, r1 = eye_setup('eye_r', (0.437, 3.122, 7.175), (0.95, 0.08, 0.28), 'eyeL')
e2, t2, c2, r2 = eye_setup('eye_l', (-0.437, 3.122, 7.175), (-0.95, 0.08, 0.28), 'eyeR')
# merge both eyes into one mesh
def merge_built(a, ta, b, tb):
    nb = len(b['pos']); off = nb
    out = {}
    out['pos'] = np.concatenate([a['pos'], b['pos']]); out['nrm'] = np.concatenate([a['nrm'], b['nrm']]); out['uv'] = np.concatenate([a['uv'], b['uv']])
    out['flow'] = np.concatenate([a['flow'], b['flow']]); out['skin_idx'] = np.concatenate([a['skin_idx'], b['skin_idx']]); out['skin_w'] = np.concatenate([a['skin_w'], b['skin_w']])
    out['key_to_new'] = np.concatenate([a['key_to_new'], b['key_to_new'] + off], axis=0)
    return out
eyes = merge_built(e1, t1, e2, t2)
print('eye unique verts', len(eyes['pos']))

# --- second mane layer: mirror the sculpted cards to the +X side so the mane looks full from every angle ---
mv2 = d['mane_v'] * np.array([-1.0, 1.0, 1.0])
mtn2 = d['mane_tnrm'] * np.array([-1.0, 1.0, 1.0])
mw2 = build_mesh(mv2, d['mane_tris'], d['mane_uv'], mtn2, weight_fn=mane_weights, flow_fn=mane_flow)
print('mane2 unique verts', len(mw2['orig']))

# ---------------------------------------------------------------------------
# Procedural hair strands (tapered tubes) for lushness, fine silhouette and wind motion
# ---------------------------------------------------------------------------
def srgb_lin(rgb):
    c = np.asarray(rgb, dtype=np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def norm(v):
    n = np.linalg.norm(v)
    return v / n if n > 1e-12 else v

class StrandBuilder:
    def __init__(self):
        self.pos = []      # three-space positions
        self.nrm = []
        self.col = []      # linear rgb
        self.flow = []
        self.si = []
        self.sw = []
        self.idx = []
    def add(self, pts_raw, radii_raw, color_root, color_tip, weight_fn, sides=4, twist=0.0, phase=0.0):
        pts = np.asarray(pts_raw, dtype=np.float64)
        n = len(pts) - 1
        base = len(self.pos)
        cols_r = srgb_lin(color_root); cols_t = srgb_lin(color_tip)
        for i in range(n + 1):
            t = i / n
            tan = norm(pts[min(i + 1, n)] - pts[max(i - 1, 0)])
            ref = np.array([1.0, 0.0, 0.0]) if abs(tan[0]) < 0.8 else np.array([0.0, 0.0, 1.0])
            b = norm(np.cross(tan, ref)); nn = np.cross(b, tan)
            col = cols_r * (1 - t) + cols_t * t
            # subtle strand striping for depth
            for k in range(sides):
                ang = 2 * math.pi * k / sides + twist * i + phase
                offdir = nm = math.cos(ang) * nn + math.sin(ang) * b
                p_raw = pts[i] + offdir * radii_raw[i]
                p3 = to_m(p_raw)
                self.pos.append([float(p3[0]), float(p3[1]), float(p3[2])])
                n3 = offdir * np.array([1.0, 1.0, 1.0])
                self.nrm.append([float(n3[0]), float(n3[1]), float(n3[2])])
                shade = 0.9 + 0.1 * math.sin(ang * 1.0 + i * 0.7 + phase * 3.0)
                self.col.append([float(np.clip(col[0] * shade, 0, 1)), float(np.clip(col[1] * shade, 0, 1)), float(np.clip(col[2] * shade, 0, 1))])
                self.flow.append(float(np.clip(t ** 1.25, 0.0, 1.0)))
                ww = weight_fn(float(p_raw[0]), float(p_raw[1]), float(p_raw[2]))
                sidx = [0, 0, 0, 0]; swt = [0.0, 0.0, 0.0, 0.0]
                for j, (bi, bw) in enumerate(ww[:4]): sidx[j] = int(bi); swt[j] = float(bw)
                self.si.append(sidx); self.sw.append(swt)
        for i in range(n):
            for k in range(sides):
                a = base + i * sides + k; b2 = base + i * sides + (k + 1) % sides
                c = base + (i + 1) * sides + k; d2 = base + (i + 1) * sides + (k + 1) % sides
                self.idx += [a, b2, c, b2, d2, c]
    def finish(self):
        return {
            'positions': [round(v, 5) for v in np.asarray(self.pos).reshape(-1)],
            'normals': [round(v, 5) for v in np.asarray(self.nrm).reshape(-1)],
            'uvs': [0.0, 0.0] * (len(self.pos)),
            'flow': [round(v, 3) for v in self.flow],
            'skinIndices': np.asarray(self.si, dtype=int).reshape(-1).tolist(),
            'skinWeights': [round(v, 5) for v in np.asarray(self.sw).reshape(-1)],
            'indices': self.idx,
            'colors': [round(float(v), 4) for v in np.asarray(self.col).reshape(-1)],
        }

rng = np.random.RandomState(23)
sb = StrandBuilder()
HAIR_COLS = [(168, 128, 78), (188, 150, 98), (144, 104, 62), (205, 172, 120), (124, 88, 52), (176, 138, 86)]

def crest_at(z):
    return float(np.interp(z, crest_z, crest_y))

def make_crest_pts(z, side, length, amp, drift, wave_amp, wave_freq, wave_phase, n=11, forward=0.0, head_fall=False):
    pts = []
    y0 = crest_at(z) - 0.05
    for i in range(n + 1):
        t = i / n
        if forward > 0.0:
            # forelock: falls forward over the forehead
            x = side * (0.12 + 0.3 * t) * amp + 0.03 * math.sin(t * wave_freq * 3 + wave_phase)
            y = y0 - length * (t ** 1.25)
            zz = z + forward * (t ** 0.9) + 0.06 * math.sin(t * wave_freq * 3 + wave_phase)
        else:
            x = side * (0.10 + amp * (t ** 0.72)) + wave_amp * math.sin(t * wave_freq * 2 * math.pi + wave_phase) * t
            y = y0 + 0.10 * math.sin(t * math.pi) * (1 - t) - length * (t ** 1.12) + 0.05 * math.sin(t * wave_freq * 2 * math.pi + wave_phase + 1.2) * t
            zz = z - drift * t + 0.08 * math.sin(t * wave_freq * 2 * math.pi + wave_phase + 0.4) * t
            if head_fall:
                y -= 0.15 * t; zz += 0.18 * t
        pts.append([x, y, zz])
    return pts

# Mane: long locks, mostly falling on the -X side, some on +X
for k in range(96):
    z = 2.05 + rng.rand() * 4.75
    side = -1 if rng.rand() < 0.64 else 1
    # hair is a little shorter near the withers and at the poll
    edge = min(1.0, (z - 1.9) / 1.0) * min(1.0, (6.95 - z) / 0.9)
    length = (0.85 + rng.rand() * 0.95) * (0.62 + 0.38 * edge)
    amp = 0.42 + rng.rand() * 0.55
    drift = 0.10 + rng.rand() * 0.55
    pts = make_crest_pts(z, side, length, amp, drift, 0.05 + rng.rand() * 0.07, 1.0 + rng.rand() * 1.1, rng.rand() * 6.28, n=11)
    r0 = 0.012 + rng.rand() * 0.010
    radii = [r0 * (1 - 0.90 * (i / 11) ** 1.35) + 0.001 for i in range(12)]
    c2 = HAIR_COLS[rng.randint(len(HAIR_COLS))]
    cr = tuple(int(v * (0.72 + rng.rand() * 0.2)) for v in c2)
    sb.add(pts, radii, cr, c2, mane_weights, sides=4, twist=0.05 * (rng.rand() - 0.5), phase=rng.rand() * 6.28)

# Forelock locks
for k in range(14):
    z = 6.72 + rng.rand() * 0.35
    side = -1 if rng.rand() < 0.5 else 1
    length = 0.55 + rng.rand() * 0.5
    pts = make_crest_pts(z, side, length, 0.14 + rng.rand() * 0.2, 0.0, 0.03, 1.2, rng.rand() * 6.28, n=8, forward=0.55 + rng.rand() * 0.35)
    r0 = 0.012 + rng.rand() * 0.008
    radii = [r0 * (1 - 0.9 * (i / 8) ** 1.3) + 0.001 for i in range(9)]
    c2 = HAIR_COLS[rng.randint(len(HAIR_COLS))]
    cr = tuple(int(v * (0.7 + rng.rand() * 0.2)) for v in c2)
    def forelock_weights(x, y, z): return [(BONE_INDEX['head'], 1.0)]
    sb.add(pts, radii, cr, c2, forelock_weights, sides=4, twist=0.04, phase=rng.rand() * 6.28)

# Tail: a full fall of long locks from the dock
for k in range(74):
    y0 = 2.38 - rng.rand() * 0.45
    z0 = -4.42 - rng.rand() * 0.35
    x0 = (rng.rand() - 0.5) * 0.42
    length = 4.9 + rng.rand() * 1.25
    splay = (rng.rand() - 0.5) * 1.05
    back = 0.45 + rng.rand() * 0.65
    drop0 = 0.05 + rng.rand() * 0.1
    pts = []
    n = 14
    wa = 0.05 + rng.rand() * 0.10; wf = 1.0 + rng.rand() * 1.4; wp = rng.rand() * 6.28
    for i in range(n + 1):
        t = i / n
        # dock arches back first, then falls: slight S curve
        x = x0 + (x0 * 1.7 + splay) * (t ** 1.25) + wa * math.sin(t * wf * 2 * math.pi + wp) * t
        y = y0 - length * (t ** 1.08)
        zz = z0 - drop0 - back * (t ** 0.85) + 0.16 * math.sin(t * math.pi) * back - 0.06 * t + 0.5 * wa * math.sin(t * wf * 2 * math.pi + wp + 1.1) * t
        pts.append([x, y, zz])
    r0 = 0.016 + rng.rand() * 0.014
    radii = [r0 * (1 - 0.88 * (i / n) ** 1.45) + 0.0015 for i in range(n + 1)]
    c2 = HAIR_COLS[rng.randint(len(HAIR_COLS))]
    cr = tuple(int(v * (0.66 + rng.rand() * 0.2)) for v in c2)
    sb.add(pts, radii, cr, c2, tail_weights, sides=4, twist=0.06 * (rng.rand() - 0.5), phase=rng.rand() * 6.28)

strands = sb.finish()
print('strand verts', len(strands['positions']) // 3, 'tris', len(strands['indices']) // 3)


# ---------------------------------------------------------------------------
# Textures as data URLs
# ---------------------------------------------------------------------------
def data_url(name, mime):
    with open(os.path.join(OPT, name), 'rb') as f:
        return f'data:{mime};base64,' + base64.b64encode(f.read()).decode('ascii')

textures = {
    'coatColor': data_url('coat_color.webp', 'image/webp'),
    'coatNormal': data_url('coat_normal.webp', 'image/webp'),
    'coatAO': data_url('coat_ao.jpg', 'image/jpeg'),
    'hairColor': data_url('hair_color.webp', 'image/webp'),
    'hairNormal': data_url('hair_normal.webp', 'image/webp'),
    'eye': data_url('eye.webp', 'image/webp'),
}

# ---------------------------------------------------------------------------
# Write the JS payload
# ---------------------------------------------------------------------------
bones = []
for name, parent, rawpos in BONE_DEFS:
    hm = to_m(rawpos)
    bones.append({'n': name, 'p': BONE_INDEX[parent] if parent else -1, 'h': [round(float(v), 5) for v in hm]})

data = {
    'meta': {'scale': S, 'height': round((4.58 + YOFF) * S, 3), 'credit': "Horse model & textures: Lyndon Daniels (CC0), Realtime Rancher's 3D Model Pack"},
    'bones': bones,
    'meshes': {
        'body': mesh_json(bw, d['body_tris']),
        'mane': mesh_json(mw, d['mane_tris']),
        'mane2': mesh_json(mw2, d['mane_tris']),
        'tail': mesh_json(tw, d['tail_tris']),
        'strands': strands,
        'eyes': mesh_json(eyes, None),
    },
    'textures': textures,
}
payload = json.dumps(data, separators=(',', ':'))
with open(OUT_JS, 'w') as f:
    f.write('window.HORSE_ASSETS = ' + payload + ';\n')
print('wrote', OUT_JS, round(len(payload) / 1024), 'KB')

# Also save a small debug npz of weights for later inspection
np.savez_compressed(os.path.join(ROOT, 'assets', 'horse_built.npz'),
    body_pos=bw['pos'], body_nrm=bw['nrm'], body_uv=bw['uv'], body_flow=bw['flow'],
    body_si=bw['skin_idx'], body_sw=bw['skin_w'], body_idx=bw['key_to_new'],
    mane_pos=mw['pos'], mane_flow=mw['flow'], mane_sw=mw['skin_w'], mane_si=mw['skin_idx'],
    tail_pos=tw['pos'], tail_flow=tw['flow'], tail_sw=tw['skin_w'], tail_si=tw['skin_idx'])
