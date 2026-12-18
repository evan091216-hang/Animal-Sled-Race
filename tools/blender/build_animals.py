"""
동물 3D 모델 생성기 (Blender 스크립트, 외부 에셋 없음 · 모든 디자인 오리지널).

실행:  python tools/blender/build_animals.py [종 id ...]
  (Blender의 bpy 모듈이 필요: pip install bpy)
결과:  public/models/animals/<id>.glb  +  tools/blender/out/<id>.png (미리보기)

만드는 방법
  1) 타원체·캡슐 같은 단순한 덩어리로 몸과 머리를 잡는다
  2) 복셀 리메시로 하나의 매끈한 표면으로 녹여 붙이고, 이음새를 스무딩한다
  3) 게임용 삼각형 수로 줄인다 (가까이 hi, 멀리 lo)
  4) 부위별 색(배, 주둥이, 무늬, 볼 홍조)을 정점 색으로 칠하고, 앰비언트 오클루전을 구워 곱한다
  5) 눈·코·부리는 따로 만든 광택 있는 부품
  6) 머리는 별도 노드(head)로 내보내 게임에서 돌리고 헬멧을 씌울 수 있게 한다

좌표: Blender에서 앞 = -Y, 위 = +Z. glTF로 내보내면 three.js에서 앞 = +Z, 위 = +Y가 된다.
"""
import math, os, sys
import bpy, bmesh
from mathutils import Vector, Matrix, Euler

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_GLB = os.path.join(ROOT, 'public', 'models', 'animals')
OUT_PNG = os.path.join(os.path.dirname(__file__), 'out')
NECK = Vector((0, 0, 0.93))  # 머리 회전 중심

# ---------------------------------------------------------------- 유틸

def hexc(h, a=1.0):
    h = h.lstrip('#')
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return Vector(srgb)

def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return a * (1 - t) + b * t

def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def ellipsoid(bm, c, r, rot=(0, 0, 0), seg=32):
    m = Matrix.Translation(Vector(c)) @ Euler(rot).to_matrix().to_4x4() @ Matrix.Diagonal((*r, 1))
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=1.0, matrix=m)

def capsule(bm, a, b, r, seg=24):
    a, b = Vector(a), Vector(b)
    d = b - a
    L = d.length
    q = d.to_track_quat('Z', 'Y')
    mid = (a + b) / 2
    m = Matrix.Translation(mid) @ q.to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=L, matrix=m)
    for p in (a, b):
        bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=r, matrix=Matrix.Translation(p))

def cone(bm, base, tip, r, seg=24):
    base, tip = Vector(base), Vector(tip)
    d = tip - base
    q = d.to_track_quat('Z', 'Y')
    m = Matrix.Translation((base + tip) / 2) @ q.to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r * 0.12, depth=d.length, matrix=m)

def obj_from_bm(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob

def bake_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    bpy.data.meshes.remove(old)

def sculpt(ob, voxel=0.011, smooth_iter=10, smooth_factor=0.6):
    """덩어리들을 하나의 매끈한 표면으로"""
    m = ob.modifiers.new('remesh', 'REMESH')
    m.mode = 'VOXEL'; m.voxel_size = voxel; m.adaptivity = 0.0
    s = ob.modifiers.new('smooth', 'LAPLACIANSMOOTH') if False else ob.modifiers.new('smooth', 'SMOOTH')
    s.factor = smooth_factor; s.iterations = smooth_iter
    bake_modifiers(ob)

def decimate_to(ob, tris):
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n > tris:
        d = ob.modifiers.new('dec', 'DECIMATE')
        d.ratio = tris / n
        d.use_collapse_triangulate = True
        bake_modifiers(ob)
    tri = ob.modifiers.new('tri', 'TRIANGULATE')
    bake_modifiers(ob)
    for p in ob.data.polygons:
        p.use_smooth = True

def paint(ob, fn, linear=False):
    """fn(local position, normal) -> 색 (sRGB Vector). linear=True면 값을 그대로 저장(마스크용)"""
    me = ob.data
    if 'Col' in me.color_attributes:
        me.color_attributes.remove(me.color_attributes['Col'])
    ca = me.color_attributes.new('Col', 'BYTE_COLOR', 'POINT')
    me.color_attributes.active_color = ca
    for v in me.vertices:
        c = fn(v.co, v.normal)
        if linear: ca.data[v.index].color = (c.x, c.y, c.z, 1.0)
        else: ca.data[v.index].color_srgb = (c.x, c.y, c.z, 1.0)

def material(name, rough=0.8, use_vc=True, color=None):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree if mat.node_tree else None
    if nt is None:
        mat.use_nodes = True
        nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = rough
    if use_vc:
        vc = nt.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Col'
        nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
    elif color is not None:
        c = hexc(color)
        lin = [((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c]
        bsdf.inputs['Base Color'].default_value = (*lin, 1)
    return mat

def bake_ao(objs, occluders, strength=0.55, dist=0.32, rays=40):
    """앰비언트 오클루전: 정점마다 반구 방향으로 광선을 쏴서 가려진 정도만큼 어둡게 곱한다.
    (렌더러 굽기 대신 직접 계산해서 결과가 늘 같다)"""
    from mathutils.bvhtree import BVHTree
    verts, polys = [], []
    for o in occluders:
        mw = o.matrix_world
        off = len(verts)
        verts += [mw @ v.co for v in o.data.vertices]
        polys += [[off + i for i in p.vertices] for p in o.data.polygons]
    tree = BVHTree.FromPolygons(verts, polys)
    # 고정된 코사인 가중 방향 (z축 기준)
    golden = math.pi * (3 - math.sqrt(5))
    dirs = []
    for i in range(rays):
        r = math.sqrt((i + 0.5) / rays)
        a = i * golden
        dirs.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(max(0.0, 1 - r * r)))))
    for ob in objs:
        mw = ob.matrix_world
        nm = mw.to_3x3().inverted().transposed()
        col = ob.data.color_attributes['Col']
        for v in ob.data.vertices:
            p = mw @ v.co
            n = (nm @ v.normal).normalized()
            q = n.to_track_quat('Z', 'Y')
            hit = 0.0
            for d in dirs:
                w = q @ d
                loc, nrm, idx, dd = tree.ray_cast(p + n * 0.006, w, dist)
                if loc is not None:
                    hit += 1.0 - (dd / dist) ** 2  # 가까이 막힐수록 어둡게
            ao = 1.0 - hit / rays
            k = 1 - strength * (1 - ao)
            c = col.data[v.index].color_srgb
            col.data[v.index].color_srgb = (c[0] * k, c[1] * k, c[2] * k, 1)

# ---------------------------------------------------------------- 공용 부품

def eyes(bm_dark, bm_white, x=0.15, z=1.15, r=0.085, depth_y=None, skull=(0.0, 1.13, 0.38)):
    for sx in (-1, 1):
        cx = sx * x
        # 머리 표면 위치
        sy = -math.sqrt(max(0.01, skull[2] ** 2 - cx ** 2 - (z - skull[1]) ** 2)) + 0.012
        ellipsoid(bm_dark, (cx, sy, z), (r, r * 0.55, r * 1.12), seg=24)
        ellipsoid(bm_white, (cx + sx * 0.022 + 0.0, sy - r * 0.42, z + r * 0.42), (r * 0.32, r * 0.2, r * 0.32), seg=12)
        ellipsoid(bm_white, (cx - sx * 0.03, sy - r * 0.4, z - r * 0.45), (r * 0.14, r * 0.1, r * 0.14), seg=10)

# ---------------------------------------------------------------- 종별 디자인

def puppy():
    base, cream, white = hexc('#e6c48f'), hexc('#f7ead2'), hexc('#fffaf2')
    ear = hexc('#a8693a'); patch = hexc('#b8794a'); nose = '#2b2020'; pink = hexc('#ff9aa8')
    body = bmesh.new()
    ellipsoid(body, (0, 0.03, 0.36), (0.36, 0.33, 0.34))
    ellipsoid(body, (0, -0.01, 0.66), (0.28, 0.25, 0.29))
    ellipsoid(body, (0, 0.0, 0.86), (0.17, 0.16, 0.12))
    for sx in (-1, 1):
        ellipsoid(body, (sx * 0.19, -0.17, 0.22), (0.15, 0.22, 0.14), rot=(0.25, 0, 0))
        ellipsoid(body, (sx * 0.2, -0.42, 0.1), (0.11, 0.15, 0.09))
        capsule(body, (sx * 0.27, -0.03, 0.74), (sx * 0.25, -0.34, 0.56), 0.075)
        ellipsoid(body, (sx * 0.25, -0.38, 0.55), (0.09, 0.09, 0.085))
    capsule(body, (0, 0.3, 0.28), (0, 0.44, 0.52), 0.055)
    ellipsoid(body, (0, 0.46, 0.56), (0.07, 0.07, 0.08))
    head = bmesh.new()
    ellipsoid(head, (0, 0, 1.15), (0.4, 0.37, 0.36))
    for sx in (-1, 1):
        ellipsoid(head, (sx * 0.16, -0.17, 1.05), (0.17, 0.15, 0.13))
    ellipsoid(head, (0, -0.31, 1.04), (0.16, 0.12, 0.11))
    for sx in (-1, 1):
        ellipsoid(head, (sx * 0.38, 0.02, 1.07), (0.075, 0.14, 0.22), rot=(0, sx * 0.35, 0))

    def body_col(p, n):
        c = base
        # 배와 가슴은 크림색
        front = smoothstep(-0.05, -0.2, p.y) * smoothstep(0.3, 0.18, abs(p.x))
        c = mix(c, cream, front)
        # 발끝과 꼬리 끝은 흰색
        if (p.z < 0.2 and p.y < -0.33) or (p.y < -0.3 and 0.45 < p.z < 0.66 and abs(p.x) > 0.15) or p.z > 0.5 and p.y > 0.38:
            c = mix(c, white, 0.9)
        return c

    def head_col(p, n):
        c = base
        # 주둥이와 볼 아래쪽은 흰색
        mz = smoothstep(0.1, -0.05, (Vector((p.x * 0.8, p.y + 0.3, p.z - 1.03))).length - 0.12)
        c = mix(c, white, max(mz, smoothstep(1.06, 0.96, p.z) * smoothstep(-0.1, -0.25, p.y)))
        # 이마 가운데 흰 줄
        c = mix(c, white, smoothstep(0.06, 0.03, abs(p.x)) * smoothstep(-0.2, -0.32, p.y) * smoothstep(1.05, 1.15, p.z) * 0.9)
        # 오른쪽 눈가 얼룩
        c = mix(c, patch, smoothstep(0.12, 0.08, (Vector((p.x - 0.16, p.y + 0.3, p.z - 1.2))).length) * 0.9)
        # 귀는 진한 갈색
        if abs(p.x) > 0.33 and p.z < 1.2:
            c = mix(c, ear, smoothstep(0.31, 0.36, abs(p.x)))
        # 볼 홍조
        for sx in (-1, 1):
            c = mix(c, pink, 0.55 * smoothstep(0.09, 0.0, (Vector((p.x - sx * 0.24, p.y + 0.27, p.z - 1.02))).length))
        return c

    def extras(dark, white_bm, misc):
        eyes(dark, white_bm, x=0.15, z=1.15, skull=(0, 1.15, 0.37))
        ellipsoid(misc['nose'], (0, -0.425, 1.08), (0.065, 0.045, 0.05))
        # 웃는 입 (작은 혀)
        ellipsoid(misc['tongue'], (0, -0.39, 0.95), (0.04, 0.02, 0.03))
    return dict(body=body, head=head, body_col=body_col, head_col=head_col, extras=extras,
                parts={'nose': nose, 'tongue': '#ff7c8f'})

def penguin():
    navy, white, orange, pink = hexc('#2d3440'), hexc('#fbfbf7'), hexc('#ff9f1c'), hexc('#ff9aa8')
    body = bmesh.new()
    ellipsoid(body, (0, 0.0, 0.44), (0.41, 0.38, 0.46))
    ellipsoid(body, (0, -0.04, 0.74), (0.3, 0.27, 0.24))
    for sx in (-1, 1):
        ellipsoid(body, (sx * 0.39, -0.08, 0.56), (0.07, 0.17, 0.28), rot=(0.5, sx * -0.35, sx * 0.15))
        ellipsoid(body, (sx * 0.16, -0.34, 0.05), (0.12, 0.18, 0.055), rot=(0, 0, sx * -0.25))
    ellipsoid(body, (0, 0.38, 0.12), (0.12, 0.1, 0.06), rot=(-0.4, 0, 0))
    head = bmesh.new()
    ellipsoid(head, (0, 0, 1.12), (0.39, 0.37, 0.35))
    for sx in (-1, 1):
        ellipsoid(head, (sx * 0.15, -0.15, 1.03), (0.17, 0.15, 0.13))

    def body_col(p, n):
        c = navy
        front = smoothstep(-0.12, -0.26, p.y + 0.06 * abs(p.x) / 0.3) * smoothstep(0.34, 0.24, abs(p.x))
        c = mix(c, white, front)
        if p.z < 0.11 and p.y < -0.18:  # 발
            c = orange
        return c

    def head_col(p, n):
        c = navy
        # 하트 모양 흰 얼굴: 두 눈 주변 원 두 개 + 아래
        d1 = (Vector((p.x - 0.14, p.y + 0.3, p.z - 1.12))).length
        d2 = (Vector((p.x + 0.14, p.y + 0.3, p.z - 1.12))).length
        low = smoothstep(-0.12, -0.24, p.y) * smoothstep(1.05, 0.95, p.z)
        face = max(smoothstep(0.17, 0.13, min(d1, d2)), smoothstep(1.13, 1.06, p.z) * smoothstep(-0.18, -0.3, p.y), low)
        c = mix(c, white, face)
        for sx in (-1, 1):
            c = mix(c, pink, 0.55 * smoothstep(0.09, 0.0, (Vector((p.x - sx * 0.24, p.y + 0.27, p.z - 1.0))).length))
        return c

    def extras(dark, white_bm, misc):
        eyes(dark, white_bm, x=0.14, z=1.13, r=0.08, skull=(0, 1.12, 0.36))
        # 부리: 위아래 두 조각
        cone(misc['beak'], (0, -0.33, 1.04), (0, -0.5, 1.03), 0.075)
        ellipsoid(misc['beak'], (0, -0.36, 1.0), (0.06, 0.07, 0.03))
    return dict(body=body, head=head, body_col=body_col, head_col=head_col, extras=extras,
                parts={'beak': '#ff9f1c'})

SPECIES = {'puppy': puppy, 'penguin': penguin}

# ---------------------------------------------------------------- 공용 생성기 (나머지 종)

def seg_dist(p, a, b):
    a, b = Vector(a), Vector(b)
    ab = b - a
    if ab.length_squared < 1e-9:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length

def chain(bm, pts, radii):
    """점들을 따라 크기가 변하는 덩어리를 이어 붙인다 (꼬리, 갈기 등)"""
    for i in range(len(pts) - 1):
        a, b = Vector(pts[i]), Vector(pts[i + 1])
        n = 4
        for k in range(n):
            t = k / n
            r = radii[i] * (1 - t) + radii[i + 1] * t
            ellipsoid(bm, a.lerp(b, t), (r, r, r), seg=20)
    ellipsoid(bm, pts[-1], (radii[-1],) * 3, seg=20)

SK = Vector((0, 0, 1.15))   # 머리 중심
SKR = Vector((0.4, 0.37, 0.36))

def make(o):
    """o: 종 설정. 아래 키를 쓴다 (없으면 기본값)
    base, belly, muzzle_col, ear_col, ear_inner, nose, body('quad'|'bird'|'frog'), chub,
    ears(type, size), muzzle(w,l,h), tail(type), extras(list), patterns(list), socks, tail_tip"""
    C = {k: hexc(v) for k, v in o.items() if isinstance(v, str) and v.startswith('#')}
    base = C['base']; belly = C.get('belly', base.lerp(hexc('#ffffff'), 0.55))
    muzzle_col = C.get('muzzle_col', belly); ear_col = C.get('ear_col', base); ear_inner = C.get('ear_inner', hexc('#ffb3bd'))
    sock = C.get('socks'); tip = C.get('tail_tip'); pink = hexc('#ff9aa8'); dark = C.get('dark', hexc('#2b2626'))
    kind = o.get('body', 'quad'); chub = o.get('chub', 1.0)
    pats = o.get('patterns', [])
    body = bmesh.new(); head = bmesh.new()
    ear_regions = []   # (a, b, r)
    tail_pts = []

    # ---- 몸 ----
    if kind in ('quad', 'frog'):
        w = chub * (1.12 if kind == 'frog' else 1.0)
        ellipsoid(body, (0, 0.03, 0.36), (0.36 * w, 0.33, 0.34))
        ellipsoid(body, (0, -0.01, 0.66), (0.28 * w, 0.25, 0.29))
        ellipsoid(body, (0, 0.0, 0.86), (0.17, 0.16, 0.12))
        for sx in (-1, 1):
            if kind == 'frog':
                ellipsoid(body, (sx * 0.26, -0.12, 0.2), (0.18, 0.26, 0.14), rot=(0.2, 0, sx * 0.3))
                ellipsoid(body, (sx * 0.3, -0.46, 0.06), (0.16, 0.18, 0.05))   # 넓은 물갈퀴 발
            else:
                ellipsoid(body, (sx * 0.19, -0.17, 0.22), (0.15, 0.22, 0.14), rot=(0.25, 0, 0))
                ellipsoid(body, (sx * 0.2, -0.42, 0.1), (0.11, 0.15, 0.09))
            capsule(body, (sx * 0.27 * w, -0.03, 0.74), (sx * 0.25, -0.34, 0.56), 0.075)
            ellipsoid(body, (sx * 0.25, -0.38, 0.55), (0.09, 0.09, 0.085))
    else:  # bird: 알 모양 몸 + 날개 + 납작한 발
        ellipsoid(body, (0, 0.0, 0.44), (0.41, 0.38, 0.46))
        ellipsoid(body, (0, -0.04, 0.74), (0.3, 0.27, 0.24))
        for sx in (-1, 1):
            ellipsoid(body, (sx * 0.39, -0.08, 0.56), (0.07, 0.17, 0.28), rot=(0.5, sx * -0.35, sx * 0.15))
            ellipsoid(body, (sx * 0.16, -0.34, 0.05), (0.12, 0.18, 0.055), rot=(0, 0, sx * -0.25))
        ellipsoid(body, (0, 0.38, 0.16), (0.14, 0.12, 0.07), rot=(-0.6, 0, 0))

    # ---- 꼬리 ----
    tt = o.get('tail', 'stub')
    if tt == 'stub': tail_pts = [((0, 0.36, 0.3), 0.09)]
    elif tt == 'puff': tail_pts = [((0, 0.37, 0.28), 0.12)]
    elif tt == 'fluffy': tail_pts = [((0, 0.36, 0.22), 0.09), ((0, 0.56, 0.26), 0.15), ((0, 0.72, 0.42), 0.15), ((0, 0.78, 0.62), 0.1)]
    elif tt == 'bushy': tail_pts = [((0, 0.36, 0.24), 0.11), ((0, 0.6, 0.42), 0.2), ((0, 0.66, 0.78), 0.23), ((0, 0.56, 1.1), 0.21), ((0, 0.42, 1.3), 0.14)]
    elif tt == 'thin': tail_pts = [((0, 0.32, 0.25), 0.045), ((0, 0.55, 0.32), 0.045), ((0, 0.66, 0.55), 0.042), ((0, 0.62, 0.72), 0.04)]
    elif tt == 'flat': tail_pts = [((0, 0.36, 0.16), 0.13), ((0, 0.58, 0.1), 0.1), ((0, 0.78, 0.07), 0.06)]
    elif tt == 'curly':
        tail_pts = [((0.06 * math.cos(a), 0.36 + 0.03 * a / 6, 0.32 + 0.06 * math.sin(a)), 0.035) for a in [i * 0.7 for i in range(10)]]
    if tail_pts:
        chain(body, [p for p, r in tail_pts], [r for p, r in tail_pts])
        if o.get('tail_tuft'):
            ellipsoid(body, tail_pts[-1][0], (0.085, 0.085, 0.1), seg=20)

    # ---- 머리 ----
    hs = o.get('head_scale', 1.0)
    skr = SKR * hs
    if kind == 'frog': skr = Vector((0.46, 0.36, 0.3))
    ellipsoid(head, SK, tuple(skr))
    for sx in (-1, 1):
        ellipsoid(head, (sx * 0.16, -0.17, 1.05), (0.17, 0.15, 0.13))
    mw, ml, mh = o.get('muzzle', (0.16, 0.12, 0.11))
    mc = Vector((0, -0.3 - (ml - 0.12) * 0.8, 1.04))
    if mw > 0:
        ellipsoid(head, mc, (mw, ml, mh))
    et, es = o.get('ears', ('round', 1.0))
    for sx in (-1, 1):
        if et == 'pointy':
            a, b = (sx * 0.2, 0.03, 1.38), (sx * (0.2 + 0.1 * es), 0.06, 1.38 + 0.3 * es)
            cone(head, a, b, 0.13 * es); ear_regions.append((a, b, 0.13 * es))
        elif et == 'side':   # 사슴: 옆으로 뻗은 귀
            a, b = (sx * 0.3, 0.02, 1.3), (sx * 0.58, 0.0, 1.42)
            ellipsoid(head, ((a[0] + b[0]) / 2, 0.02, 1.36), (0.16, 0.05, 0.08), rot=(0, sx * -0.4, 0)); ear_regions.append((a, b, 0.1))
        elif et == 'long':
            a, b = (sx * 0.13, 0.03, 1.4), (sx * 0.22, 0.09, 1.98)
            capsule(head, a, b, 0.085); ear_regions.append((a, b, 0.11))
        elif et == 'round':
            a = (sx * 0.27 * es / es, 0.03, 1.42); ellipsoid(head, a, (0.12 * es, 0.07 * es, 0.12 * es)); ear_regions.append((a, a, 0.13 * es))
        elif et == 'small':
            a = (sx * 0.3, 0.03, 1.34); ellipsoid(head, a, (0.07, 0.05, 0.07)); ear_regions.append((a, a, 0.08))
        elif et == 'flop':   # 돼지: 앞으로 접힌 세모 귀
            a, b = (sx * 0.24, 0.0, 1.38), (sx * 0.4, -0.2, 1.42)
            cone(head, a, b, 0.12 * es); ear_regions.append((a, b, 0.12))
    # ---- 덧붙이는 모양 ----
    ex = o.get('extras', [])
    if 'mane' in ex:
        for i in range(22):
            a = i / 22 * math.pi * 2
            r = 0.44
            ellipsoid(head, (math.cos(a) * r, 0.1, 1.12 + math.sin(a) * r * 0.95), (0.15, 0.16, 0.15), seg=18)
        ellipsoid(head, (0, 0.25, 1.1), (0.42, 0.25, 0.42))
    if 'hump' in ex:
        ellipsoid(body, (0, 0.18, 0.84), (0.21, 0.24, 0.2))
    if 'crest' in ex:
        for i in range(7):
            ellipsoid(head, (0, -0.15 + i * 0.09, 1.49 - i * 0.03 - (i * 0.012) ** 1.5), (0.045, 0.06, 0.1), seg=14)
    if 'tuft' in ex:
        for k in range(3):
            ellipsoid(head, (0.03 * (k - 1), 0.0 + 0.02 * k, 1.5 + 0.05 * (k == 1)), (0.03, 0.03, 0.1), rot=(0, (k - 1) * 0.4, 0), seg=12)
    if kind == 'frog':
        for sx in (-1, 1):
            ellipsoid(head, (sx * 0.2, -0.06, 1.38), (0.15, 0.14, 0.13))   # 눈 받침 볼록

    # ---- 색칠 ----
    def head_col(p, n):
        c = base
        # 주둥이
        if mw > 0:
            dm = (Vector(((p.x) / (mw + 0.05), (p.y - mc.y) / (ml + 0.05), (p.z - mc.z) / (mh + 0.05)))).length
            c = mix(c, muzzle_col, smoothstep(1.05, 0.85, dm))
        if 'white_cheeks' in pats:
            c = mix(c, belly, smoothstep(1.06, 0.97, p.z) * smoothstep(-0.05, -0.2, p.y))
        if 'mask' in pats:   # 너구리 눈가 가면
            dmk = abs(p.z - 1.17) / 0.08 + 0.0 * p.x
            c = mix(c, dark, smoothstep(1.0, 0.7, dmk) * smoothstep(-0.18, -0.28, p.y) * smoothstep(0.38, 0.3, abs(p.x)))
            c = mix(c, hexc('#ffffff'), smoothstep(0.035, 0.0, abs(p.z - 1.3)) * smoothstep(-0.18, -0.3, p.y) * smoothstep(0.08, 0.14, abs(p.x)))
        if 'panda' in pats:
            for sx in (-1, 1):
                d = (Vector(((p.x - sx * 0.16) / 0.11, (p.y + 0.3) / 0.2, (p.z - 1.13) / 0.14))).length
                c = mix(c, dark, smoothstep(1.0, 0.8, d))
        if 'stripes' in pats:
            sc = C.get('stripe', dark)
            if p.z > 1.22 and p.y < 0.2 and abs(p.x) < 0.3:   # 이마 줄무늬
                c = mix(c, sc, smoothstep(0.75, 0.9, abs(math.sin(p.x * 30))) * smoothstep(1.22, 1.32, p.z))
            if abs(p.x) > 0.3 and p.z < 1.2:   # 볼 줄무늬
                c = mix(c, sc, smoothstep(0.8, 0.92, abs(math.sin(p.z * 32))) * smoothstep(0.3, 0.36, abs(p.x)))
        if 'zebra' in pats and p.y > -0.3:
            c = mix(c, dark, smoothstep(0.55, 0.75, math.sin(p.z * 34 + p.y * 6) ))
        if 'mane' in ex:
            dsk = (Vector(((p.x) / skr.x, (p.y) / skr.y, (p.z - SK.z) / skr.z))).length
            if p.y > 0.0 or dsk > 1.05:
                c = mix(c, C.get('mane_col', dark), smoothstep(1.0, 1.12, dsk) if p.y < 0.05 else 1.0)
        if 'crest' in ex and abs(p.x) < 0.06 and p.z > 1.42:
            c = mix(dark, hexc('#ffffff'), smoothstep(0.0, 0.3, math.sin(p.y * 40)))
        # 귀
        for a, b, r in ear_regions:
            d = seg_dist(p, a, b)
            if d < r * 1.25 and (p.z > 1.3 or et in ('side', 'small')):
                c = ear_col
                if n.y < -0.25 and d < r * 0.95 and et not in ('round',):
                    c = mix(c, ear_inner, 0.85)
                elif et == 'round' and n.y < -0.4 and d < r * 0.8:
                    c = mix(c, ear_inner, 0.6)
        # 볼 홍조
        for sx in (-1, 1):
            c = mix(c, pink, 0.5 * smoothstep(0.09, 0.0, (Vector((p.x - sx * 0.24, p.y + 0.27, p.z - 1.02))).length))
        return c

    def body_col(p, n):
        c = base
        if kind == 'bird':
            front = smoothstep(-0.12, -0.26, p.y + 0.06 * abs(p.x) / 0.3) * smoothstep(0.34, 0.24, abs(p.x))
            c = mix(c, belly, front)
            if p.z < 0.11 and p.y < -0.18: c = C.get('feet', hexc('#ff9f1c'))
            return c
        front = smoothstep(-0.05, -0.2, p.y) * smoothstep(0.3, 0.18, abs(p.x))
        c = mix(c, belly, front)
        if 'zebra' in pats:
            c = mix(c, dark, smoothstep(0.55, 0.75, math.sin(p.z * 30 + math.atan2(p.x, p.y) * 2.5)) * (1 - front * 0.6))
        if 'stripes' in pats:
            sc = C.get('stripe', dark)
            s = abs(math.sin(p.z * 26 + 1.2 * math.sin(math.atan2(p.x, p.y) * 3)))
            c = mix(c, sc, smoothstep(0.82, 0.94, s) * (1 - front))
        if 'spots' in pats and p.y > -0.05 and p.z > 0.4:
            q = Vector((p.x * 14, p.y * 14, p.z * 14))
            v = math.sin(q.x) * math.sin(q.y + 1.3) * math.sin(q.z * 0.8 + 0.7)
            c = mix(c, hexc('#fff6e6'), smoothstep(0.55, 0.7, v))
        if 'panda' in pats:
            limb = (p.z < 0.3 and abs(p.x) > 0.08 and p.y < -0.05 and not (abs(p.x) < 0.2 and p.y > -0.2 and p.z > 0.22)) or (abs(p.x) > 0.2 and 0.48 < p.z < 0.82 and p.y < 0.05)
            band = abs(p.z - 0.74) < 0.08 and p.y > 0.05
            if limb or band: c = dark
        if sock is not None:
            if (p.z < 0.2 and p.y < -0.28) or (p.y < -0.25 and 0.47 < p.z < 0.66 and abs(p.x) > 0.15):
                c = sock
        # 꼬리
        if tail_pts:
            dt = min(seg_dist(p, tail_pts[i][0], tail_pts[min(i + 1, len(tail_pts) - 1)][0]) for i in range(len(tail_pts)))
            if dt < 0.26 and p.y > 0.3:
                c = C.get('tail_col', base)
                if 'ringed' in pats:
                    c = mix(c, dark, smoothstep(0.3, 0.6, math.sin((p.y + p.z) * 22)))
                if tip is not None and (p - Vector(tail_pts[-1][0])).length < tail_pts[-1][1] * 1.5:
                    c = tip
                if o.get('tail_tuft') and (p - Vector(tail_pts[-1][0])).length < 0.11:
                    c = C.get('tuft_col', dark)
        if 'hump' in ex and p.z > 0.8 and p.y > 0.0:
            c = mix(c, C.get('hump_col', base), 0.5)
        return c

    # ---- 따로 만드는 부품 ----
    parts = {}
    nose = o.get('nose', 'dot')
    if nose == 'dot':
        parts['nose'] = o.get('nose_col', '#2b2020')
    elif nose == 'snout':
        parts['nose'] = '#e98a98'
    elif nose == 'bill':
        parts['beak'] = '#ff9f1c'
    if o.get('teeth'): parts['teeth'] = '#ffffff'
    if 'antlers' in ex: parts['antler'] = '#a8763e'
    ez = o.get('eye_z', 1.15); ex_ = o.get('eye_x', 0.15)

    def extras(dark_bm, white_bm, misc):
        if kind == 'frog':
            for sx in (-1, 1):
                ellipsoid(dark_bm, (sx * 0.2, -0.17, 1.42), (0.09, 0.05, 0.1), seg=24)
                ellipsoid(white_bm, (sx * 0.2 + sx * 0.02, -0.215, 1.46), (0.03, 0.02, 0.03), seg=12)
        else:
            eyes(dark_bm, white_bm, x=ex_, z=ez, skull=(0, SK.z, skr.y))
        tipy = mc.y - ml
        if nose == 'dot':
            ellipsoid(misc['nose'], (0, tipy - 0.005, mc.z + mh * 0.45), (0.06, 0.04, 0.045))
        elif nose == 'snout':   # 돼지 코: 앞으로 튀어나온 납작한 원통 모양
            ellipsoid(misc['nose'], (0, -0.39, 1.03), (0.13, 0.08, 0.1))
            for sx in (-1, 1):
                ellipsoid(dark_bm, (sx * 0.045, -0.465, 1.03), (0.022, 0.012, 0.035), seg=10)
        elif nose == 'bill':
            ellipsoid(misc['beak'], (0, -0.42, 1.04), (0.15, 0.14, 0.04))
            ellipsoid(misc['beak'], (0, -0.38, 0.99), (0.12, 0.12, 0.03))
        if o.get('teeth'):
            for sx in (-1, 1):
                ellipsoid(misc['teeth'], (sx * 0.022, tipy + 0.01, mc.z - mh * 0.75), (0.02, 0.012, 0.035), seg=10)
        if 'antlers' in ex:
            for sx in (-1, 1):
                capsule(misc['antler'], (sx * 0.14, 0.0, 1.45), (sx * 0.24, 0.04, 1.78), 0.035, seg=12)
                capsule(misc['antler'], (sx * 0.2, 0.02, 1.62), (sx * 0.36, 0.0, 1.7), 0.03, seg=12)
                capsule(misc['antler'], (sx * 0.23, 0.04, 1.72), (sx * 0.16, -0.04, 1.88), 0.028, seg=12)
    return dict(body=body, head=head, body_col=body_col, head_col=head_col, extras=extras, parts=parts)

DEF = {
    'rabbit':  dict(base='#f4efe9', belly='#fffdf8', muzzle_col='#fffdf8', ear_inner='#ffb0bf', ears=('long', 1), muzzle=(0.13, 0.1, 0.09), nose_col='#ff8fa3', tail='puff', teeth=True),
    'fox':     dict(base='#ea7f33', belly='#fff6ea', muzzle_col='#fff6ea', ear_col='#ea7f33', ear_inner='#3a2a24', ears=('pointy', 1.15), muzzle=(0.13, 0.17, 0.1), tail='fluffy', tail_tip='#fff6ea', socks='#3b2c27', patterns=['white_cheeks']),
    'bear':    dict(base='#8a5a3b', belly='#c9a07a', muzzle_col='#dcb994', ear_inner='#c9a07a', ears=('round', 1), muzzle=(0.17, 0.13, 0.12), tail='stub', chub=1.08),
    'wolf':    dict(base='#8f99a4', belly='#eef1f4', muzzle_col='#eef1f4', ear_inner='#c9d0d8', ears=('pointy', 1.1), muzzle=(0.14, 0.17, 0.11), tail='fluffy', tail_tip='#5d6670', patterns=['white_cheeks']),
    'deer':    dict(base='#c08a55', belly='#f7ead6', muzzle_col='#f2dfc4', ear_inner='#f2c9b0', ears=('side', 1), muzzle=(0.14, 0.14, 0.1), tail='puff', tail_col='#f7ead6', extras=['antlers'], patterns=['spots']),
    'otter':   dict(base='#7a5640', belly='#e8d2b4', muzzle_col='#efdcc0', ears=('small', 1), muzzle=(0.18, 0.12, 0.11), tail='flat', patterns=['white_cheeks']),
    'camel':   dict(base='#d9b47a', belly='#f0dcb6', muzzle_col='#ecd5a8', ears=('small', 1), muzzle=(0.15, 0.17, 0.12), tail='thin', tail_tuft=True, tuft_col='#8a6a40', extras=['hump']),
    'lion':    dict(base='#e3a940', belly='#f7e2b4', muzzle_col='#f8e8c4', mane_col='#b8652a', ears=('round', 0.9), muzzle=(0.16, 0.13, 0.11), tail='thin', tail_tuft=True, tuft_col='#8a4a20', extras=['mane']),
    'panda':   dict(base='#f6f6f2', belly='#ffffff', muzzle_col='#ffffff', ear_col='#26262a', ear_inner='#26262a', dark='#26262a', ears=('round', 1), muzzle=(0.15, 0.11, 0.1), tail='puff', patterns=['panda'], chub=1.08),
    'cat':     dict(base='#f2b66d', belly='#fff8ee', muzzle_col='#fff8ee', stripe='#d98b3a', ear_inner='#ffb3bd', ears=('pointy', 1.0), muzzle=(0.13, 0.1, 0.09), nose_col='#ff8fa3', tail='thin', patterns=['stripes', 'white_cheeks']),
    'frog':    dict(body='frog', base='#7cc35a', belly='#e5f5b8', muzzle_col='#7cc35a', ears=('none', 1), muzzle=(0, 0, 0), nose='none', tail='none'),
    'zebra':   dict(base='#f6f6f4', belly='#ffffff', muzzle_col='#2b2b2e', dark='#232326', ear_inner='#ffd6dc', ears=('pointy', 1.0), muzzle=(0.15, 0.16, 0.12), tail='thin', tail_tuft=True, extras=['crest'], patterns=['zebra']),
    'polar_bear': dict(base='#f3f1ea', belly='#ffffff', muzzle_col='#fbfaf6', ear_inner='#e8e2d6', ears=('round', 0.9), muzzle=(0.17, 0.14, 0.12), tail='stub', chub=1.08),
    'pig':     dict(base='#f7b4bc', belly='#ffd0d6', muzzle_col='#f7b4bc', ear_inner='#f08f9e', ears=('flop', 1), muzzle=(0, 0, 0), nose='snout', tail='curly', chub=1.06),
    'duck':    dict(body='bird', base='#ffd84a', belly='#fff1a8', feet='#ff9f1c', ears=('none', 1), muzzle=(0, 0, 0), nose='bill', tail='none', extras=['tuft']),
    'raccoon': dict(base='#8d8a86', belly='#e6e2dc', muzzle_col='#f4f1ec', dark='#2e2c2b', ear_col='#6e6a66', ear_inner='#f1ece6', ears=('pointy', 0.95), muzzle=(0.13, 0.13, 0.09), tail='fluffy', patterns=['mask', 'ringed', 'white_cheeks']),
    'squirrel': dict(base='#c46e34', belly='#f7e1c2', muzzle_col='#f7e1c2', ear_inner='#f2b38e', ears=('pointy', 0.85), muzzle=(0.12, 0.1, 0.09), tail='bushy', tail_col='#d17d40', teeth=True, extras=['tuft']),
    'tiger':   dict(base='#f08a2a', belly='#fff6ea', muzzle_col='#fff6ea', stripe='#2a1f1c', ear_inner='#fff6ea', ears=('round', 0.85), muzzle=(0.16, 0.12, 0.11), tail='thin', tail_tip='#2a1f1c', patterns=['stripes', 'white_cheeks']),
}
for _k, _v in DEF.items():
    SPECIES[_k] = (lambda v: (lambda: make(v)))(_v)


# ---------------------------------------------------------------- 만들기

LODS = {'hi': (9000, 6000), 'lo': (1400, 1000)}  # (몸, 머리) 삼각형 수

def build(sid):
    reset()
    spec = SPECIES[sid]()
    body = obj_from_bm('body', spec['body'])
    head = obj_from_bm('head', spec['head'])
    sculpt(body); sculpt(head)
    dark, white_bm = bmesh.new(), bmesh.new()
    misc = {k: bmesh.new() for k in spec['parts']}
    spec['extras'](dark, white_bm, misc)
    eye = obj_from_bm('eye', dark)
    shine = obj_from_bm('shine', white_bm)
    parts = {k: obj_from_bm(k, bm) for k, bm in misc.items()}
    for o in [eye, shine, *parts.values()]:
        for p in o.data.polygons: p.use_smooth = True

    # 머리 부품은 목 위치를 원점으로
    for o in [head, eye, shine, *parts.values()]:
        o.data.transform(Matrix.Translation(-NECK))
        o.location = NECK

    m_body = material('fur', 0.85)
    m_crowd = material('crowd', 0.9)
    eye.data.materials.append(material('eye', 0.15, False, '#1d1715'))
    shine.data.materials.append(material('shine', 0.3, False, '#ffffff'))
    for k, o in parts.items():
        o.data.materials.append(material(k, 0.35, False, spec['parts'][k]))

    results = {}
    hi_body = hi_head = None
    for lod, (tb, th) in LODS.items():
        b = body.copy(); b.data = body.data.copy(); b.name = f'body_{lod}'
        h = head.copy(); h.data = head.data.copy(); h.name = f'head_{lod}'
        bpy.context.scene.collection.objects.link(b); bpy.context.scene.collection.objects.link(h)
        decimate_to(b, tb); decimate_to(h, th)
        paint(b, spec['body_col'])
        paint(h, lambda p, n: spec['head_col'](p + NECK, n))
        b.data.materials.append(m_body); h.data.materials.append(m_body)
        results[lod] = (b, h)
    bpy.data.objects.remove(body); bpy.data.objects.remove(head)
    # 두 LOD는 같은 자리에 겹쳐 있으므로 각자 자기 부품만으로 가림을 계산한다
    extra = [eye, shine, *parts.values()]
    for o in extra:  # 아직 원점 기준 머리 위치에 있다
        o.matrix_world = Matrix.Translation(NECK)
    bpy.context.view_layer.update()
    for lod in ('hi', 'lo'):
        bake_ao(list(results[lod]), list(results[lod]) + extra, 0.6 if lod == 'hi' else 0.5)
    # 눈·코는 hi 머리에 붙이고, lo는 같은 부품을 공유하지 않고 단순하게 (lo에는 눈만)
    hb, hh = results['hi']
    for o in [eye, shine, *parts.values()]:
        o.parent = hh
        o.location = (0, 0, 0)
    lb, lh = results['lo']
    leye = eye.copy(); leye.data = eye.data.copy(); bpy.context.scene.collection.objects.link(leye)
    decimate_to(leye, 120)
    leye.parent = lh; leye.location = (0, 0, 0); leye.name = 'eye_lo'
    lparts = []
    for k, o in parts.items():
        c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c)
        decimate_to(c, 80); c.parent = lh; c.location = (0, 0, 0); c.name = f'{k}_lo'
        lparts.append(c)
    # ---- 관중용 작은 모델 (몸·머리·눈·코를 하나로 합치고 색은 정점 색) ----
    crowd_objs = []
    # 부품마다 따로 줄여야 눈·코 모양이 살아 있다 (한꺼번에 줄이면 눈이 네모가 된다)
    for cname, budget in (('crowd', (230, 250, 70, 40)), ('crowd_lo', (80, 70, 20, 12))):
        pieces = []
        for src, col, tb in [(hb, None, budget[0]), (hh, None, budget[1]), (eye, '#1d1715', budget[2]),
                             *[(o, spec['parts'][k], budget[3]) for k, o in parts.items()]]:
            c = src.copy(); c.data = src.data.copy(); c.parent = None
            bpy.context.scene.collection.objects.link(c)
            c.matrix_world = src.matrix_world.copy()
            decimate_to(c, tb)
            if col is not None:
                cc = hexc(col)
                paint(c, lambda p, n, cc=cc: cc)
            pieces.append(c)
        bpy.context.view_layer.update()
        bpy.ops.object.select_all(action='DESELECT')
        for c in pieces:
            c.select_set(True)
        bpy.context.view_layer.objects.active = pieces[0]
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bpy.ops.object.join()
        cr = bpy.context.view_layer.objects.active
        cr.name = cname
        cr.data.materials.clear(); cr.data.materials.append(m_crowd)
        crowd_objs.append(cr)
    # 이름: three.js에서 찾기 쉽게
    hh.name, hb.name, lh.name, lb.name = 'head', 'body', 'head_lo', 'body_lo'

    os.makedirs(OUT_GLB, exist_ok=True)
    path = os.path.join(OUT_GLB, f'{sid}.glb')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True,
                              export_vertex_color='ACTIVE', export_yup=True)
    tri = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
    hi_tris = sum(tri(o) for o in [hb, hh, eye, shine, *parts.values()])
    lo_tris = sum(tri(o) for o in [lb, lh, leye, *lparts])
    crowd_tris = [tri(o) for o in crowd_objs]
    print(f'[{sid}] crowd {crowd_tris} tris')
    print(f'[{sid}] hi {hi_tris} tris, lo {lo_tris} tris -> {os.path.relpath(path, ROOT)} ({os.path.getsize(path) // 1024} KB)')
    render_preview(sid, [lb, lh, leye, *lparts, *crowd_objs])

def render_preview(sid, hide):
    sc = bpy.context.scene
    for o in hide: o.hide_render = True
    cam_data = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', cam_data)
    sc.collection.objects.link(cam)
    cam.location = (1.55, -2.6, 1.35)
    cam.rotation_euler = (Vector((0, 0, 0.72)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam_data.lens = 50
    sc.camera = cam
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 3.2; sun.rotation_euler = (0.8, 0.2, 0.6)
    sc.collection.objects.link(sun)
    world = bpy.data.worlds.new('w'); world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.7, 0.85, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    sc.world = world
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 48
    sc.render.resolution_x = 640; sc.render.resolution_y = 640
    os.makedirs(OUT_PNG, exist_ok=True)
    sc.render.filepath = os.path.join(OUT_PNG, f'{sid}.png')
    bpy.ops.render.render(write_still=True)

if __name__ == '__main__':
    ids = [a for a in sys.argv[1:] if a in SPECIES] or list(SPECIES)
    for sid in ids:
        build(sid)
