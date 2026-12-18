"""
레이싱 머신형 썰매 모델 생성기 (Blender, 오리지널 디자인).

실행:  python tools/blender/build_sled.py
결과:  public/models/sled/racer.glb  +  tools/blender/out/sled.png

재질 이름(게임에서 이름으로 바꿔 낀다)
  paint(팀 색) · paintDark(팀 색 어둡게) · trim(흰색) · dark · chrome · glow(부스터 안쪽) · lamp · glass
빈 노드(위치 표시): seat_front, seat_rear, plate_L, plate_R, plate_nose, nozzle_L, nozzle_R
좌표: Blender 앞 = -Y. glTF/three.js에서는 앞 = +Z.
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import bpy, bmesh
from mathutils import Vector, Matrix, Euler
from build_animals import (reset, ellipsoid, capsule, obj_from_bm, sculpt, decimate_to, bake_modifiers, material, ROOT, OUT_PNG)

OUT = os.path.join(ROOT, 'public', 'models', 'sled')
SEATS = {'front': (0, -0.34, 0.86), 'rear': (0, 0.62, 0.86)}

def mat(name, color='#ffffff', rough=0.4, metal=0.0, emit=None):
    m = material(name, rough, False, color)
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*[c for c in Vector([int(emit[i:i+2], 16) / 255 for i in (1, 3, 5)])], 1)
        b.inputs['Emission Strength'].default_value = 2
    return m

def give(ob, m):
    ob.data.materials.clear(); ob.data.materials.append(m)
    for p in ob.data.polygons: p.use_smooth = True
    return ob

def boolean(ob, cutter, op='DIFFERENCE'):
    md = ob.modifiers.new('b', 'BOOLEAN'); md.operation = op; md.object = cutter; md.solver = 'EXACT'
    bake_modifiers(ob)
    bpy.data.objects.remove(cutter)

def tube(name, pts, r, res=10):
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'
    sp = cu.splines.new('BEZIER'); sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts):
        bp.co = p; bp.handle_left_type = bp.handle_right_type = 'AUTO'
    cu.bevel_depth = r; cu.bevel_resolution = 3; cu.resolution_u = res; cu.use_fill_caps = True
    ob = bpy.data.objects.new(name, cu); bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob)
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    return o

def empty(name, loc):
    e = bpy.data.objects.new(name, None); e.location = loc
    bpy.context.scene.collection.objects.link(e)
    return e

def build():
    reset()
    M = {k: mat(k, *v) for k, v in {
        'paint': ('#ff7a59', 0.35), 'paintDark': ('#9a4a36', 0.45), 'trim': ('#f6f6f2', 0.3),
        'dark': ('#252c35', 0.55), 'chrome': ('#e6ecf0', 0.15, 1.0), 'glow': ('#ff9b3d', 0.4),
        'lamp': ('#fff6c8', 0.1), 'glass': ('#cfeeff', 0.05)}.items()}

    # ---- 차체: 덩어리를 녹여 붙인 유선형 몸통 ----
    bm = bmesh.new()
    ellipsoid(bm, (0, 0.05, 0.52), (0.6, 1.72, 0.3))          # 몸통
    ellipsoid(bm, (0, -1.3, 0.46), (0.44, 0.62, 0.22))        # 앞코
    ellipsoid(bm, (0, 1.22, 0.58), (0.56, 0.62, 0.3))         # 뒤
    for sx in (-1, 1):
        ellipsoid(bm, (sx * 0.6, 0.35, 0.42), (0.19, 1.0, 0.17))  # 옆 포드
        ellipsoid(bm, (sx * 0.36, 1.55, 0.62), (0.24, 0.42, 0.22))  # 부스터 하우징
    ellipsoid(bm, (0, 1.0, 0.82), (0.24, 0.5, 0.18))          # 뒤 등줄기
    body = obj_from_bm('body', bm)
    sculpt(body, voxel=0.012, smooth_iter=14, smooth_factor=0.6)
    # 좌석 구멍 2개 + 부스터 구멍
    for k, (x, y, z) in SEATS.items():
        cb = bmesh.new(); ellipsoid(cb, (x, y, z + 0.12), (0.38, 0.44, 0.34)); boolean(body, obj_from_bm('cut', cb))
    for sx in (-1, 1):
        cb = bmesh.new(); capsule(cb, (sx * 0.36, 1.7, 0.62), (sx * 0.36, 2.3, 0.62), 0.15); boolean(body, obj_from_bm('cut', cb))
    decimate_to(body, 10000)
    give(body, M['paint'])
    # 레이싱 줄무늬는 정점 색 마스크로 칠한다 (게임에서 팀 색과 섞는다)
    #   R = 흰 줄무늬, G = 어두운 팀 색 띠, B = 검정(앞코 공기 흡입구)
    from build_animals import paint, smoothstep
    def mask(p, n):
        stripe = smoothstep(0.035, 0.02, abs(abs(p.x) - 0.12)) * smoothstep(0.5, 0.6, p.z) * smoothstep(2.0, 1.7, p.y)
        band = smoothstep(0.035, 0.015, abs(p.z - 0.42)) * smoothstep(0.5, 0.6, abs(p.x)) * smoothstep(1.4, 1.2, p.y) * smoothstep(-1.1, -0.9, p.y)
        intake = smoothstep(0.1, 0.06, (Vector((p.x * 0.7, (p.y + 1.78) * 1.4, p.z - 0.42))).length)
        return Vector((stripe, band, intake))
    paint(body, mask, linear=True)
    # 아래 배 (어두운 팀 색)
    bm = bmesh.new(); ellipsoid(bm, (0, 0.05, 0.36), (0.5, 1.6, 0.14))
    belly = obj_from_bm('belly', bm); sculpt(belly, 0.02, 2, 0.4); decimate_to(belly, 900); give(belly, M['paintDark'])

    # 좌석 테두리(흰색 쿠션)와 좌석 안쪽
    parts = []
    for k, (x, y, z) in SEATS.items():
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, segments=1, radius=1)  # 자리만 잡기
        bm.free()
        bpy.ops.mesh.primitive_torus_add(major_radius=0.37, minor_radius=0.065, major_segments=40, minor_segments=12,
                                         location=(x, y, z + 0.06))
        rim = bpy.context.active_object; rim.scale = (1, 1.16, 1); rim.name = f'rim_{k}'
        bpy.ops.object.transform_apply(scale=True)
        parts.append(give(rim, M['trim']))
        bm = bmesh.new(); ellipsoid(bm, (x, y + 0.05, z - 0.3), (0.34, 0.39, 0.2), seg=24)
        parts.append(give(obj_from_bm(f'seat_{k}', bm), M['dark']))

    # 앞 범퍼와 전조등
    bm = bmesh.new(); capsule(bm, (-0.42, -1.86, 0.36), (0.42, -1.86, 0.36), 0.11)
    bump = obj_from_bm('bumper', bm); parts.append(give(bump, M['trim']))
    for sx in (-1, 1):
        bm = bmesh.new(); ellipsoid(bm, (sx * 0.27, -1.66, 0.56), (0.1, 0.06, 0.07), seg=20)
        parts.append(give(obj_from_bm(f'lamp_{sx}', bm), M['lamp']))
        bpy.ops.mesh.primitive_torus_add(major_radius=0.1, minor_radius=0.02, major_segments=24, minor_segments=8,
                                         location=(sx * 0.27, -1.68, 0.56), rotation=(math.pi / 2 - 0.5, 0, 0))
        parts.append(give(bpy.context.active_object, M['chrome']))

    # 바람막이: 앞 좌석 앞의 둥근 유리 (얇은 타원체의 위쪽 앞부분)
    bm = bmesh.new(); ellipsoid(bm, (0, -0.62, 0.9), (0.36, 0.2, 0.26), rot=(0.35, 0, 0), seg=40)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < 0.92 or v.co.y > -0.58], context='VERTS')
    ws = obj_from_bm('windshield', bm)
    sol = ws.modifiers.new('s', 'SOLIDIFY'); sol.thickness = 0.015
    bake_modifiers(ws)
    parts.append(give(ws, M['glass']))

    # 강철 날 (앞이 말려 올라감) + 받침대
    for sx in (-1, 1):
        x = sx * 0.66
        pts = [(x, 1.75, 0.07), (x, 0.9, 0.05), (x, -0.9, 0.05), (x, -1.62, 0.13), (x, -1.98, 0.44), (x, -1.86, 0.72)]
        parts.append(give(tube(f'runner_{sx}', pts, 0.055, 32), M['chrome']))
        for y in (-1.25, 0.0, 1.2):
            bm = bmesh.new(); capsule(bm, (x, y, 0.08), (sx * 0.55, y, 0.38), 0.045, seg=12)
            parts.append(give(obj_from_bm(f'strut_{sx}_{y}', bm), M['chrome']))

    # 부스터 분사구: 크롬 링 + 안쪽 빛
    for sx in (-1, 1):
        x = sx * 0.36
        bpy.ops.mesh.primitive_torus_add(major_radius=0.17, minor_radius=0.045, major_segments=32, minor_segments=10,
                                         location=(x, 1.96, 0.62), rotation=(math.pi / 2, 0, 0))
        parts.append(give(bpy.context.active_object, M['chrome']))
        bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.15, depth=0.5, location=(x, 1.75, 0.62), rotation=(math.pi / 2, 0, 0))
        parts.append(give(bpy.context.active_object, M['dark']))
        bpy.ops.mesh.primitive_circle_add(vertices=32, radius=0.14, fill_type='NGON', location=(x, 1.62 + 0.3, 0.62), rotation=(-math.pi / 2, 0, 0))
        g = bpy.context.active_object; g.name = f'glow_{sx}'
        parts.append(give(g, M['glow']))

    # 뒷날개: 납작한 날개 + 둥근 끝판 + 받침
    bm = bmesh.new(); ellipsoid(bm, (0, 1.5, 1.2), (0.86, 0.22, 0.045), rot=(-0.12, 0, 0), seg=40)
    for sx in (-1, 1):
        ellipsoid(bm, (sx * 0.84, 1.6, 1.1), (0.03, 0.2, 0.13), rot=(0.5, 0, 0), seg=24)
    wing = obj_from_bm('wing', bm); sculpt(wing, 0.012, 4, 0.5); decimate_to(wing, 2000); give(wing, M['paint'])
    parts.append(wing)
    for sx in (-1, 1):
        bm = bmesh.new(); capsule(bm, (sx * 0.4, 1.45, 0.8), (sx * 0.44, 1.5, 1.17), 0.05, seg=14)
        parts.append(give(obj_from_bm(f'wpost_{sx}', bm), M['dark']))

    # 위치 표시용 빈 노드
    for k, p in SEATS.items(): empty(f'seat_{k}_pos', p)
    empty('plate_L', (0.79, 0.3, 0.46)); empty('plate_R', (-0.79, 0.3, 0.46))
    empty('plate_nose', (0, -1.5, 0.68))
    empty('nozzle_L', (0.36, 1.98, 0.62)); empty('nozzle_R', (-0.36, 1.98, 0.62))

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, 'racer.glb')
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_vertex_color='ACTIVE')
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.context.scene.objects if o.type == 'MESH')
    print(f'[sled] {tris} tris -> {os.path.relpath(path, ROOT)} ({os.path.getsize(path) // 1024} KB)')

    # 미리보기
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam)
    cam.location = (3.6, -3.6, 2.2)
    cam.rotation_euler = (Vector((0, 0, 0.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sun.data.energy = 3.5; sun.rotation_euler = (0.8, 0.2, 0.6)
    sc.collection.objects.link(sun)
    w = bpy.data.worlds.new('w'); sc.world = w
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.6, 0.75, 0.9, 1)
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 48
    sc.render.resolution_x = 800; sc.render.resolution_y = 560
    os.makedirs(OUT_PNG, exist_ok=True)
    for name, loc in (('sled', (3.6, -3.6, 2.2)), ('sled_rear', (-3.0, 4.2, 2.0))):
        cam.location = loc
        cam.rotation_euler = (Vector((0, 0, 0.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(OUT_PNG, f'{name}.png')
        bpy.ops.render.render(write_still=True)

if __name__ == '__main__':
    build()
