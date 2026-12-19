"""Extract triangulated geometry, UVs and normals from the CC0 Horse source blend.
Run with Blender's Python (bpy):  /tmp/opencode/bpyenv/bin/python src/extract_blend.py
Source: "Realtime Rancher's 3D Model Pack" by Lyndon Daniels, CC0, via OpenGameArt.
"""
import bpy, bmesh, numpy as np, os, sys
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.environ.get('HORSE_BLEND', '/tmp/opencode/horse-research/LD_HorseRtime02.blend')
OUT = os.path.join(ROOT, 'assets', 'horse_raw.npz')

bpy.ops.wm.open_mainfile(filepath=SRC)

def raw_vec(arr):
    """Blender (x, y, z-up) -> horse raw frame (x, y-up, z-forward)."""
    arr = np.asarray(arr, dtype=np.float64)
    return np.stack([arr[..., 0], arr[..., 2], -arr[..., 1]], axis=-1)

def extract(obj_name, with_uv=True):
    o = bpy.data.objects[obj_name]
    me = o.data
    # The 2012 source has inconsistent face winding on the body. Make it consistent and
    # outward before taking normals; then shade smoothly.
    if obj_name == 'Plane':
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(me); bm.free()
        for poly in me.polygons: poly.use_smooth = True
        me.update()
    me.calc_loop_triangles()
    mw = o.matrix_world
    n = len(me.vertices)
    wco = np.array([tuple(mw @ v.co) for v in me.vertices], dtype=np.float64)
    raw = raw_vec(wco)
    uv_layer = me.uv_layers[0] if (with_uv and me.uv_layers) else None
    cn = me.corner_normals  # per-loop normals (Blender 4.1+)
    tris_v, tris_uv, tris_n = [], [], []
    for lt in me.loop_triangles:
        tris_v.append(list(lt.vertices))
        normals = []
        if uv_layer is not None:
            uvs = [tuple(uv_layer.data[l].uv) for l in lt.loops]
        else:
            uvs = [(0.0, 0.0)] * 3
        tris_uv.append(uvs)
        for l in lt.loops:
            nrm = cn[l].vector
            normals.append((nrm[0], nrm[2], -nrm[1]))
        tris_n.append(normals)
    tris_v = np.array(tris_v, dtype=np.int32)
    tris_uv = np.array(tris_uv, dtype=np.float64)
    tris_n = np.array(tris_n, dtype=np.float64)
    # area-weighted smooth normals per original vertex (fallback / per-vertex skinning normals)
    p0 = raw[tris_v[:, 0]]; p1 = raw[tris_v[:, 1]]; p2 = raw[tris_v[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    vn = np.zeros((n, 3), dtype=np.float64)
    for k in range(3):
        np.add.at(vn, tris_v[:, k], fn)
    vn = vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
    # For the body use clean winding-derived smooth normals after the recalc above.
    # Hair cards keep Blender's per-corner normals (they are double sided with alpha).
    dot = np.sum(tris_n * (fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12))[:, None, :], axis=2)
    print('  winding-vs-blender normal agreement: mean', round(float(dot.mean()), 3), 'positive frac', round(float((dot > 0).mean()), 3))
    if obj_name == 'Plane':
        tris_n = vn[tris_v]
    return raw, tris_v, tris_uv, tris_n, vn

out = {}
for key, name, uv in [
    ('body', 'Plane', True),
    ('mane', 'BezierCurve', True),
    ('tail', 'BezierCurve.005', True),
    ('eye_r', 'Sphere', False),
    ('eye_l', 'Sphere.002', False),
]:
    raw, tris, uvs, tn, vn = extract(name, uv)
    out[key + '_v'] = raw
    out[key + '_tris'] = tris
    out[key + '_uv'] = uvs
    out[key + '_tnrm'] = tn   # per triangle corner
    out[key + '_nrm'] = vn    # per vertex smooth
    print(key, 'verts', len(raw), 'tris', len(tris), 'bbox', raw.min(0).round(2), raw.max(0).round(2))

np.savez_compressed(OUT, **out)
print('saved', OUT)
