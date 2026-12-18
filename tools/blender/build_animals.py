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
    print(f'[{sid}] hi {hi_tris} tris, lo {lo_tris} tris -> {os.path.relpath(path, ROOT)} ({os.path.getsize(path) // 1024} KB)')
    render_preview(sid, [lb, lh, leye, *lparts])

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
