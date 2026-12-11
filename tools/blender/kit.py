"""Parts kit for the exploded views: PCB textures + real 3D components, fan, heatsink, CPU.
Runs inside Blender (MCP). Z is up here and is exported as-is (no Y-up conversion),
so a part lying on the XY plane arrives in three.js facing +Z, like the code expects."""
import bpy, bmesh, math, random, os, sys
from mathutils import Vector, Matrix

OUT = r"C:\Users\rodrigo\AppData\Local\Temp\claude\690780e71bcea8aa\da083637-c658-4bbd-b264-9aa63bc31764\scratchpad\b3d"
random.seed(7)

# ---------------------------------------------------------------- helpers
def reset():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    for coll in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.images):
        for blk in list(coll):
            coll.remove(blk)

def mat(name, color, rough=0.5, metal=0.0, emit=None, emit_strength=1.0):
    m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    m["col"] = color; m["rough"] = rough; m["metal"] = metal
    return m

def obj_from_bm(name, bm, material=None, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if material: me.materials.append(material)
    if parent: o.parent = parent
    return o

def box(name, size, loc=(0, 0, 0), material=None, bevel=0.0, seg=2, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    o = obj_from_bm(name, bm, material, parent)
    if bevel:
        m = o.modifiers.new("b", "BEVEL"); m.width = bevel; m.segments = seg
        m.limit_method = "ANGLE"; m.harden_normals = True
    return o

def cyl(name, r, h, loc=(0, 0, 0), material=None, bevel=0.0, seg=48, parent=None, r2=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    o = obj_from_bm(name, bm, material, parent)
    for p in o.data.polygons: p.use_smooth = True
    if bevel:
        m = o.modifiers.new("b", "BEVEL"); m.width = bevel; m.segments = 2
        m.limit_method = "ANGLE"; m.angle_limit = math.radians(50); m.harden_normals = True
    return o

def join(name, objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name; o.data.name = name
    return o

def bake_vertex_ao(o, dist=0.25, floor=0.35):
    """ambient occlusion into a colour attribute (multiplies the base colour in glTF)"""
    sc = bpy.context.scene
    me = o.data
    if "Col" not in me.color_attributes:
        me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    me.color_attributes.active_color = me.color_attributes["Col"]
    me.color_attributes.render_color_index = me.color_attributes.find("Col")
    sc.world.light_settings.distance = dist
    for other in sc.objects:
        other.hide_render = other is not o
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True); bpy.context.view_layer.objects.active = o
    sc.render.bake.target = "VERTEX_COLORS"
    sc.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type="AO")
    for d in me.color_attributes["Col"].data:
        c = floor + (1 - floor) * d.color[0]
        d.color = (c, c, c, 1)
    for other in sc.objects:
        other.hide_render = False

def setup():
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    try:
        p = bpy.context.preferences.addons["cycles"].preferences
        p.compute_device_type = "OPTIX"; p.get_devices()
        for d in p.devices: d.use = True
        sc.cycles.device = "GPU"
    except Exception as e:
        print("gpu off", e)
    sc.cycles.samples = 96
    if not sc.world:
        sc.world = bpy.data.worlds.new("w")

# ---------------------------------------------------------------- PCB texture
def build_pcb_source():
    """detailed 1x1 board used only as a bake source"""
    src = []
    mask = mat("src_mask", (0.008, 0.11, 0.055), 0.42, 0.0)
    trace = mat("src_trace", (0.02, 0.2, 0.1), 0.36, 0.0)
    gold = mat("src_gold", (0.95, 0.72, 0.3), 0.3, 1.0)
    tin = mat("src_tin", (0.8, 0.82, 0.85), 0.35, 1.0)
    silk = mat("src_silk", (0.86, 0.88, 0.86), 0.6, 0.0)
    hole = mat("src_hole", (0.01, 0.01, 0.01), 0.8, 0.0)

    base = box("src_base", (1, 1, 0.002), (0, 0, -0.001), mask); src.append(base)

    # traces: bundles of parallel lines with 45-degree jogs, like routed buses
    def trace_curve(pts, w):
        cu = bpy.data.curves.new("t", "CURVE"); cu.dimensions = "3D"
        sp = cu.splines.new("POLY"); sp.points.add(len(pts) - 1)
        for p, (x, y) in zip(sp.points, pts): p.co = (x, y, 0, 1)
        cu.bevel_depth = w / 2; cu.bevel_resolution = 2
        o = bpy.data.objects.new("t", cu); bpy.context.scene.collection.objects.link(o)
        o.scale = (1, 1, 0.35); cu.materials.append(trace)
        return o
    ends = []
    for _ in range(26):
        n = random.randint(2, 7)
        w = random.choice([0.004, 0.005, 0.007])
        gap = w * 2.2
        x, y = random.uniform(-0.45, 0.45), random.uniform(-0.45, 0.45)
        horiz = random.random() > 0.5
        l1, l2, l3 = random.uniform(0.08, 0.3), random.uniform(0.04, 0.12), random.uniform(0.08, 0.3)
        sgn = random.choice([-1, 1]); dirn = random.choice([-1, 1])
        for i in range(n):
            o = i * gap
            if horiz:
                pts = [(x, y + o), (x + dirn * l1, y + o), (x + dirn * (l1 + l2), y + o + sgn * l2), (x + dirn * (l1 + l2 + l3), y + o + sgn * l2)]
            else:
                pts = [(x + o, y), (x + o, y + dirn * l1), (x + o + sgn * l2, y + dirn * (l1 + l2)), (x + o + sgn * l2, y + dirn * (l1 + l2 + l3))]
            pts = [(max(-0.485, min(0.485, a)), max(-0.485, min(0.485, b))) for a, b in pts]
            src.append(trace_curve(pts, w))
            ends += [pts[0], pts[-1]]
    # vias at trace ends
    for (x, y) in ends:
        if random.random() < 0.75:
            src.append(cyl("via", 0.0065, 0.003, (x, y, 0.001), gold, seg=16))
            src.append(cyl("viah", 0.0028, 0.0034, (x, y, 0.001), hole, seg=12))
    # copper pours: a few lighter polygons
    for _ in range(5):
        w, h = random.uniform(0.06, 0.2), random.uniform(0.05, 0.16)
        src.append(box("pour", (w, h, 0.0012), (random.uniform(-0.4, 0.4), random.uniform(-0.4, 0.4), 0.0003), trace, bevel=0.004))
    # unpopulated passive footprints (pairs of tinned pads) and test points
    for _ in range(70):
        x, y = random.uniform(-0.47, 0.47), random.uniform(-0.47, 0.47)
        rot = random.random() > 0.5
        for s in (-1, 1):
            dx, dy = (s * 0.008, 0) if rot else (0, s * 0.008)
            src.append(box("pad", (0.009, 0.009, 0.002), (x + dx, y + dy, 0.001), tin))
    for _ in range(26):
        src.append(cyl("tp", 0.008, 0.002, (random.uniform(-0.47, 0.47), random.uniform(-0.47, 0.47), 0.001), gold, seg=20))
    # gold edge fingers along the bottom
    for i in range(34):
        src.append(box("finger", (0.008, 0.05, 0.002), (-0.3 + i * 0.0135, -0.47, 0.001), gold))
    # silkscreen: designators, frames and marks
    names = ["U", "C", "R", "L", "Q", "D", "J", "TP", "FB"]
    for _ in range(46):
        cu = bpy.data.curves.new("txt", "FONT")
        cu.body = random.choice(names) + str(random.randint(1, 99))
        cu.size = random.choice([0.016, 0.02, 0.024]); cu.extrude = 0.0004
        o = bpy.data.objects.new("txt", cu); bpy.context.scene.collection.objects.link(o)
        o.location = (random.uniform(-0.47, 0.42), random.uniform(-0.44, 0.47), 0.0012)
        if random.random() > 0.7: o.rotation_euler.z = math.pi / 2
        cu.materials.append(silk); src.append(o)
    for _ in range(12):
        w, h = random.uniform(0.04, 0.14), random.uniform(0.04, 0.12)
        x, y = random.uniform(-0.4, 0.4), random.uniform(-0.4, 0.4)
        t = 0.0022
        for (sx, sy, lx, ly) in ((w, t, 0, h / 2), (w, t, 0, -h / 2), (t, h, w / 2, 0), (t, h, -w / 2, 0)):
            src.append(box("frame", (sx, sy, 0.0008), (x + lx, y + ly, 0.0008), silk))
    cu = bpy.data.curves.new("txt", "FONT"); cu.body = "NONITRO LAB  REV 2.1"; cu.size = 0.03; cu.extrude = 0.0004
    o = bpy.data.objects.new("txt", cu); bpy.context.scene.collection.objects.link(o)
    o.location = (-0.46, 0.44, 0.0012); cu.materials.append(silk); src.append(o)
    return src, mask, trace

def bake_pcb():
    sc = bpy.context.scene
    src, mask, trace = build_pcb_source()
    src = [join("pcb_src", src)]  # one mesh: baking from hundreds of objects takes many minutes
    target = box("pcb_target", (1, 1, 0), (0, 0, 0))
    # a flat cube has 6 faces: keep it a single quad with a 0-1 UV
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for l in f.loops: l[uv].uv = (l.vert.co.x + 0.5, l.vert.co.y + 0.5)
    bm.to_mesh(target.data); bm.free()
    tm = bpy.data.materials.new("bake_target"); tm.use_nodes = True
    node = tm.node_tree.nodes.new("ShaderNodeTexImage"); tm.node_tree.nodes.active = node
    target.data.materials.append(tm)

    def emit_mode(get):
        for m in bpy.data.materials:
            if not m.name.startswith("src_"): continue
            b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            b.inputs["Emission Color"].default_value = (*get(m), 1)
            b.inputs["Emission Strength"].default_value = 1
    def bake(name, kind, non_color):
        img = bpy.data.images.new(name, 1024, 1024, alpha=False)
        if non_color: img.colorspace_settings.name = "Non-Color"
        node.image = img
        bpy.ops.object.select_all(action="DESELECT")
        for o in src: o.select_set(True)
        target.select_set(True); bpy.context.view_layer.objects.active = target
        rb = sc.render.bake
        rb.target = "IMAGE_TEXTURES"; rb.use_selected_to_active = True
        rb.cage_extrusion = 0.02; rb.max_ray_distance = 0.06; rb.margin = 2
        import time; t0 = time.time()
        bpy.ops.object.bake(type=kind)
        print("BAKED", name, round(time.time() - t0, 1)); sys.stdout.flush()
        return img

    sc.world.light_settings.distance = 0.02
    imgs = {}
    emit_mode(lambda m: tuple(m["col"]))
    imgs["pcb_green"] = bake("pcb_green", "EMIT", False)
    mask["col"] = (0.012, 0.018, 0.04); trace["col"] = (0.03, 0.045, 0.1)
    emit_mode(lambda m: tuple(m["col"]))
    imgs["pcb_dark"] = bake("pcb_dark", "EMIT", False)
    emit_mode(lambda m: (0.0, m["rough"], m["metal"]))
    props = bake("pcb_props", "EMIT", True)
    ao = bake("pcb_aoimg", "AO", True)
    imgs["pcb_normal"] = bake("pcb_normal", "NORMAL", True)
    # ORM: R = occlusion, G = roughness, B = metalness
    import numpy as np
    a = np.empty(1024 * 1024 * 4, dtype=np.float32); ao.pixels.foreach_get(a)
    p = np.empty(1024 * 1024 * 4, dtype=np.float32); props.pixels.foreach_get(p)
    a = a.reshape(-1, 4); p = p.reshape(-1, 4)
    p[:, 0] = 0.45 + 0.55 * a[:, 0]
    orm = bpy.data.images.new("pcb_orm", 1024, 1024, alpha=False)
    orm.colorspace_settings.name = "Non-Color"
    orm.pixels.foreach_set(p.ravel()); orm.update()
    imgs["pcb_orm"] = orm
    packed = {}
    for name, img in imgs.items():
        path = os.path.join(OUT, name + ".jpg")
        img.filepath_raw = path; img.file_format = "JPEG"; img.save(quality=90 if name == "pcb_normal" else 84)
        ld = bpy.data.images.load(path); ld.name = name
        if name in ("pcb_normal", "pcb_orm"): ld.colorspace_settings.name = "Non-Color"
        ld.pack(); packed[name] = ld
    for o in src + [target]:
        bpy.data.objects.remove(o, do_unlink=True)
    for img in list(imgs.values()) + [props, ao]:
        bpy.data.images.remove(img)

    # the two finished board materials, carried by small swatches
    if "glTF Material Output" not in bpy.data.node_groups:
        g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        g.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        g.nodes.new("NodeGroupInput")
    for i, variant in enumerate(("pcb_green", "pcb_dark")):
        m = bpy.data.materials.new(variant); m.use_nodes = True
        nt = m.node_tree
        b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        c = nt.nodes.new("ShaderNodeTexImage"); c.image = packed[variant]
        nt.links.new(c.outputs["Color"], b.inputs["Base Color"])
        o_ = nt.nodes.new("ShaderNodeTexImage"); o_.image = packed["pcb_orm"]
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(o_.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], b.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], b.inputs["Metallic"])
        grp = nt.nodes.new("ShaderNodeGroup"); grp.node_tree = bpy.data.node_groups["glTF Material Output"]
        nt.links.new(sep.outputs["Red"], grp.inputs["Occlusion"])
        n_ = nt.nodes.new("ShaderNodeTexImage"); n_.image = packed["pcb_normal"]
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(n_.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
        bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.05)
        uv = bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            for l in f.loops: l[uv].uv = (l.vert.co.x * 10 + 0.5, l.vert.co.y * 10 + 0.5)
        sw = obj_from_bm(variant, bm, m)
        sw.location = (20 + i, 20, 0)

# ---------------------------------------------------------------- components
def build_components():
    epoxy = mat("epoxy", (0.02, 0.022, 0.026), 0.42, 0.0)
    mark = mat("ic_mark", (0.16, 0.17, 0.19), 0.5, 0.0)
    lead = mat("lead", (0.78, 0.8, 0.84), 0.3, 1.0)
    alu = mat("alu", (0.82, 0.84, 0.88), 0.28, 1.0)
    sleeve = mat("sleeve", (0.03, 0.03, 0.035), 0.5, 0.0)
    tan = mat("mlcc", (0.55, 0.4, 0.26), 0.5, 0.0)
    ferrite = mat("ferrite", (0.11, 0.115, 0.125), 0.7, 0.0)
    cream = mat("cream", (0.83, 0.8, 0.72), 0.55, 0.0)
    gold = mat("gold", (0.95, 0.72, 0.3), 0.3, 1.0)
    nickel = mat("nickel", (0.86, 0.88, 0.92), 0.16, 1.0)
    sub = mat("substrate", (0.03, 0.12, 0.08), 0.5, 0.0)
    out = []

    def ic(name, w, d, h, pins_x, pins_y):
        parts = [box("b", (w, d, h), (0, 0, h / 2 + 0.006), epoxy, bevel=h * 0.22)]
        parts.append(box("m", (w * 0.62, d * 0.3, 0.0015), (0, 0, h + 0.0062), mark))
        parts.append(cyl("dot", min(w, d) * 0.045, 0.0015, (-w * 0.38, d * 0.34, h + 0.0062), mark, seg=14))
        pw = 0.011
        def legs(n, along, half, x_axis):
            for i in range(n):
                t = (i + 0.5) / n * along * 0.86 - along * 0.43
                for s in (-1, 1):
                    if x_axis:   # pins spread along x, sticking out in y
                        parts.append(box("p", (pw, 0.03, 0.006), (t, s * (half + 0.012), 0.004), lead))
                        parts.append(box("p", (pw, 0.006, h * 0.6), (t, s * (half + 0.002), h * 0.3 + 0.004), lead))
                    else:
                        parts.append(box("p", (0.03, pw, 0.006), (s * (half + 0.012), t, 0.004), lead))
                        parts.append(box("p", (0.006, pw, h * 0.6), (s * (half + 0.002), t, h * 0.3 + 0.004), lead))
        legs(pins_x, w, d / 2, True)
        legs(pins_y, d, w / 2, False)
        return join(name, parts)

    out.append(ic("ic_qfp", 0.27, 0.27, 0.038, 10, 10))
    out.append(ic("ic_soic", 0.2, 0.115, 0.036, 7, 0))
    out.append(ic("ic_sot", 0.085, 0.05, 0.028, 3, 0))
    bga = [box("b", (0.22, 0.22, 0.03), (0, 0, 0.017), epoxy, bevel=0.005),
           box("m", (0.13, 0.05, 0.0015), (0, 0, 0.0325), mark),
           cyl("dot", 0.008, 0.0015, (-0.085, 0.085, 0.0325), mark, seg=14)]
    out.append(join("ic_bga", bga))

    can = [cyl("c", 0.046, 0.1, (0, 0, 0.062), alu, bevel=0.006),
           cyl("s", 0.0475, 0.05, (0, 0, 0.04), sleeve),
           box("base", (0.105, 0.105, 0.012), (0, 0, 0.006), sleeve, bevel=0.004),
           box("x1", (0.07, 0.004, 0.001), (0, 0, 0.1125), sleeve),
           box("x2", (0.004, 0.07, 0.001), (0, 0, 0.1125), sleeve)]
    out.append(join("cap_can", can))

    out.append(join("cap_smd", [box("b", (0.03, 0.028, 0.022), (0, 0, 0.011), tan, bevel=0.002),
                                box("e1", (0.012, 0.03, 0.024), (-0.02, 0, 0.012), lead, bevel=0.002),
                                box("e2", (0.012, 0.03, 0.024), (0.02, 0, 0.012), lead, bevel=0.002)]))
    out.append(join("res_smd", [box("b", (0.032, 0.026, 0.012), (0, 0, 0.006), epoxy, bevel=0.0015),
                                box("e1", (0.01, 0.028, 0.013), (-0.02, 0, 0.0065), lead, bevel=0.0015),
                                box("e2", (0.01, 0.028, 0.013), (0.02, 0, 0.0065), lead, bevel=0.0015)]))
    out.append(join("inductor", [box("b", (0.13, 0.13, 0.06), (0, 0, 0.03), ferrite, bevel=0.012, seg=3),
                                 box("t", (0.075, 0.03, 0.0015), (0, 0, 0.0605), mark),
                                 box("e1", (0.02, 0.09, 0.03), (-0.062, 0, 0.015), lead),
                                 box("e2", (0.02, 0.09, 0.03), (0.062, 0, 0.015), lead)]))
    conn = [box("b", (0.32, 0.075, 0.055), (0, 0, 0.0275), cream, bevel=0.005),
            box("slot", (0.27, 0.03, 0.004), (0, 0.004, 0.0555), sleeve)]
    for i in range(12):
        conn.append(box("pin", (0.008, 0.03, 0.006), (-0.132 + i * 0.024, -0.045, 0.003), gold))
    out.append(join("conn", conn))

    bm = bmesh.new()
    bmesh.ops.create_circle(bm, segments=32, radius=0.05, cap_ends=False)
    geom = bmesh.ops.extrude_edge_only(bm, edges=bm.edges[:])["geom"]
    vs = [g for g in geom if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.scale(bm, vec=(0.46, 0.46, 1), verts=vs)
    bmesh.ops.translate(bm, vec=(0, 0, 0.0185), verts=bm.verts)
    out.append(obj_from_bm("hole", bm, gold))

    # processor: substrate with decoupling caps and a nickel heat spreader. Lid side = 1.
    cpu = [box("sub", (1.36, 1.36, 0.045), (0, 0, 0.0225), sub, bevel=0.008),
           box("flange", (1.08, 1.08, 0.03), (0, 0, 0.06), nickel, bevel=0.012, seg=3),
           box("lid", (0.9, 0.9, 0.07), (0, 0, 0.1), nickel, bevel=0.035, seg=4)]
    for i in range(9):
        t = -0.56 + i * 0.14
        for (x, y, r) in ((t, 0.62, 0), (t, -0.62, 0), (0.62, t, 1), (-0.62, t, 1)):
            if abs(t) > 0.5: continue
            s = (0.07, 0.035, 0.03) if not r else (0.035, 0.07, 0.03)
            cpu.append(box("c", s, (x, y, 0.06), tan, bevel=0.004))
    cpu.append(box("tri", (0.07, 0.07, 0.002), (-0.6, -0.6, 0.0455), gold))
    out.append(join("cpu", cpu))
    return out

# ---------------------------------------------------------------- fan
def build_fan():
    plastic = mat("fan_frame_mat", (0.028, 0.03, 0.036), 0.45, 0.0)
    blade_m = mat("fan_blade_mat", (0.055, 0.06, 0.072), 0.32, 0.0)
    label = mat("fan_label", (0.05, 0.32, 0.9), 0.35, 0.3)
    alu = mat("alu", (0.82, 0.84, 0.88), 0.28, 1.0)
    # housing ring (r = 1, depth 0.32 centred on z)
    bm = bmesh.new()
    prof = [(1.0, -0.16), (1.0, 0.16), (0.925, 0.16), (0.9, 0.12), (0.9, -0.12), (0.925, -0.16)]
    seg = 72
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for r, z in prof])
    for i in range(seg):
        a, b = rings[i], rings[(i + 1) % seg]
        for j in range(len(prof)):
            k = (j + 1) % len(prof)
            bm.faces.new((a[j], b[j], b[k], a[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    ring = obj_from_bm("ring", bm, plastic)
    for p in ring.data.polygons: p.use_smooth = True
    mm = ring.modifiers.new("b", "BEVEL"); mm.width = 0.012; mm.segments = 2; mm.limit_method = "ANGLE"; mm.angle_limit = math.radians(35); mm.harden_normals = True
    parts = [ring, cyl("stator", 0.3, 0.06, (0, 0, -0.13), plastic, bevel=0.01)]
    for i in range(4):  # swept struts behind the rotor
        a0 = math.pi / 4 + i * math.pi / 2
        bm = bmesh.new()
        prev = None
        for s in range(13):
            t = s / 12
            r = 0.28 + t * 0.66
            a = a0 + t * 0.55
            c = Vector((r * math.cos(a), r * math.sin(a), -0.13))
            n = Vector((-math.sin(a), math.cos(a), 0)) * 0.035
            quad = [bm.verts.new(c + n + Vector((0, 0, 0.02))), bm.verts.new(c - n + Vector((0, 0, 0.02))),
                    bm.verts.new(c - n - Vector((0, 0, 0.02))), bm.verts.new(c + n - Vector((0, 0, 0.02)))]
            if prev:
                for j in range(4):
                    bm.faces.new((prev[j], quad[j], quad[(j + 1) % 4], prev[(j + 1) % 4]))
            prev = quad
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        parts.append(obj_from_bm("strut", bm, plastic))
    frame = join("fan_frame", parts)

    # rotor: hub + 9 swept, twisted blades
    rot = [cyl("hub", 0.31, 0.2, (0, 0, 0.0), blade_m, bevel=0.03),
           cyl("label", 0.2, 0.004, (0, 0, 0.102), label, seg=40),
           cyl("cap", 0.06, 0.008, (0, 0, 0.106), alu, seg=24)]
    NB = 9
    for b in range(NB):
        bm = bmesh.new()
        a0 = 2 * math.pi * b / NB
        U, V = 10, 6
        grid = []
        for i in range(U + 1):
            u = i / U
            r = 0.29 + u * 0.585
            chord = (0.2 + 0.32 * math.sin(u * math.pi * 0.85 + 0.25)) / r * 0.62   # angular half width
            sweep = -0.75 * u ** 1.4
            pitch = 0.11 - 0.035 * u
            row = []
            for j in range(V + 1):
                v = j / V * 2 - 1
                a = a0 + sweep + v * chord
                camber = (1 - v * v) * 0.02
                row.append(bm.verts.new((r * math.cos(a), r * math.sin(a), -v * pitch + camber)))
            grid.append(row)
        for i in range(U):
            for j in range(V):
                bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
        o = obj_from_bm("blade", bm, blade_m)
        for p in o.data.polygons: p.use_smooth = True
        s = o.modifiers.new("s", "SOLIDIFY"); s.thickness = 0.018; s.offset = 0
        rot.append(o)
    blades = join("fan_blades", rot)
    for p in blades.data.polygons: p.use_smooth = True
    return [frame, blades]

# ---------------------------------------------------------------- heatsink
def build_heatsink():
    """unit box (x, y, z in +-0.5): base plate at the back (-z), fins standing towards +z"""
    alu = mat("fin_alu", (0.8, 0.82, 0.86), 0.34, 1.0)
    parts = [box("base", (1, 1, 0.16), (0, 0, -0.42), alu, bevel=0.01)]
    N = 26
    for i in range(N):
        x = -0.5 + (i + 0.5) / N
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=6, size=0.5)
        # grid lies in XY: turn it into a plate in the YZ plane with rows along z
        for vtx in bm.verts:
            yy, zz = vtx.co.x, vtx.co.y
            vtx.co = Vector((x, yy, -0.34 + (zz + 0.5) * 0.84))
        o = obj_from_bm("fin", bm, alu)
        s = o.modifiers.new("s", "SOLIDIFY"); s.thickness = 0.014; s.offset = 0
        parts.append(o)
    return [join("heatsink", parts)]


# ---------------------------------------------------------------- more helpers
def hexc(h):
    """sRGB hex -> linear RGB tuple"""
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin((h >> 16) & 255), lin((h >> 8) & 255), lin(h & 255))

def text(body, size, loc, material, rot=None, align="CENTER", extrude=0.0006):
    cu = bpy.data.curves.new("txt", "FONT")
    cu.body = body; cu.size = size; cu.extrude = extrude
    cu.align_x = align; cu.align_y = "CENTER"
    cu.resolution_u = 2
    o = bpy.data.objects.new("txt", cu); bpy.context.scene.collection.objects.link(o)
    o.location = loc
    if rot: o.rotation_euler = rot
    cu.materials.append(material)
    return o

def rrect(name, w, h, depth, r, loc=(0, 0, 0), material=None, bevel=0.0, axis="Z", seg=8, taper=1.0):
    """rounded rectangle w x h extruded `depth` along `axis` (Z: lies in XY, Y: lies in XZ)"""
    bm = bmesh.new()
    pts = []
    for cx, cy, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    top = [bm.verts.new((x, y, depth / 2)) for x, y in pts]
    bot = [bm.verts.new((x * taper, y * taper, -depth / 2)) for x, y in pts]
    n = len(pts)
    bm.faces.new(top); bm.faces.new(list(reversed(bot)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((top[i], bot[i], bot[j], top[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if axis == "Y":  # plate lying flat: (x, y, z) -> (x, z, -y), so the top faces +Y
        for vtx in bm.verts:
            vtx.co = Vector((vtx.co.x, vtx.co.z, -vtx.co.y))
    bmesh.ops.translate(bm, vec=loc, verts=bm.verts)
    o = obj_from_bm(name, bm, material)
    if bevel:
        m = o.modifiers.new("b", "BEVEL"); m.width = bevel; m.segments = 2
        m.limit_method = "ANGLE"; m.angle_limit = math.radians(50); m.harden_normals = True
    return o

def to_unit(o):
    """rescale the mesh so its bounding box is the unit cube centred on the origin"""
    vs = o.data.vertices
    lo = Vector((min(v.co[i] for v in vs) for i in range(3)))
    hi = Vector((max(v.co[i] for v in vs) for i in range(3)))
    c = (lo + hi) / 2; d = hi - lo
    for v in vs:
        v.co = Vector(((v.co[i] - c[i]) / d[i] for i in range(3)))
    o.data.update()
    return o

FLAT = (-math.pi / 2, 0, 0)   # text lying on the XZ plane, readable from +Z, facing +Y

# ---------------------------------------------------------------- battery, PSU
def build_battery():
    wrap = mat("bat_wrap", (0.012, 0.013, 0.016), 0.38, 0.1)
    foil = mat("bat_foil", (0.75, 0.77, 0.8), 0.32, 1.0)
    board = mat("substrate", (0.03, 0.12, 0.08), 0.5, 0.0)
    gold = mat("gold", (0.95, 0.72, 0.3), 0.3, 1.0)
    cream = mat("cream", (0.83, 0.8, 0.72), 0.55, 0.0)
    ink = mat("bat_ink", (0.55, 0.57, 0.6), 0.6, 0.0)
    green = mat("bat_green", (0.05, 0.6, 0.2), 0.5, 0.0)
    kapton = mat("kapton", (0.55, 0.3, 0.05), 0.35, 0.2)
    # modelled at 1.4 x 1.0 x 0.1 and normalised, so the rounding survives the scaling in code
    parts = [rrect("body", 1.4, 0.9, 0.1, 0.05, (0, -0.05, 0), wrap, bevel=0.03),
             box("seal", (1.34, 0.08, 0.03), (0, 0.44, 0), foil, bevel=0.006),
             box("pcm", (0.7, 0.06, 0.02), (-0.2, 0.45, 0.022), board),
             box("tape", (1.3, 0.05, 0.004), (0, 0.38, 0.051), kapton),
             box("conn", (0.16, 0.07, 0.035), (0.45, 0.46, 0.02), cream, bevel=0.006)]
    for i in range(5):
        parts.append(box("pad", (0.04, 0.035, 0.004), (-0.45 + i * 0.07, 0.455, 0.034), gold))
    body = to_unit(join("battery", parts))
    lab = [box("anchor", (0.02, 0.006, 0.0004), (-0.38, -0.19, 0), ink),
           text("Li-ion", 0.15, (-0.4, 0.12, 0), ink, align="LEFT"),
           text("3.87 V   4422 mAh   17.1 Wh", 0.045, (-0.4, 0.0, 0), ink, align="LEFT"),
           text("NONITRO LAB", 0.045, (-0.4, -0.07, 0), ink, align="LEFT"),
           box("bar", (0.5, 0.012, 0.0006), (-0.15, -0.15, 0), green)]
    for i in range(4):   # warning pictograms
        lab.append(box("ic", (0.07, 0.07, 0.0006), (0.12 + i * 0.09, 0.13, 0), ink))
        lab.append(box("ic2", (0.05, 0.05, 0.0008), (0.12 + i * 0.09, 0.13, 0), wrap))
    return [body, join("battery_label", lab)]

def build_psu():
    steel = mat("psu_steel", (0.55, 0.57, 0.6), 0.42, 1.0)
    dark = mat("sleeve", (0.03, 0.03, 0.035), 0.5, 0.0)
    label = mat("psu_label", (0.78, 0.79, 0.8), 0.6, 0.0)
    ink = mat("psu_ink", (0.05, 0.05, 0.06), 0.6, 0.0)
    W, H, D = 1.7, 1.05, 0.34
    parts = [box("body", (W, H, D), (0, 0, 0), steel, bevel=0.02, seg=3)]
    for iy in range(7):          # perforated vent, lower half of the face
        for ix in range(24):
            x = -0.75 + ix * 0.065 + (0.0325 if iy % 2 else 0)
            parts.append(cyl("h", 0.021, 0.003, (x, -0.42 + iy * 0.056, D / 2), dark, seg=10))
    parts.append(box("label", (0.95, 0.36, 0.002), (-0.3, 0.26, D / 2 + 0.001), label))
    parts.append(text("AC 100-240V ~ 50/60Hz", 0.055, (-0.3, 0.34, D / 2 + 0.002), ink))
    parts.append(text("350 W", 0.11, (-0.3, 0.23, D / 2 + 0.002), ink))
    parts.append(text("NONITRO LAB  PSU-R2", 0.04, (-0.3, 0.13, D / 2 + 0.002), ink))
    parts.append(box("inlet", (0.3, 0.26, 0.004), (0.55, 0.27, D / 2), dark, bevel=0.0))
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(cyl("screw", 0.03, 0.01, (sx * 0.79, sy * 0.47, D / 2), steel, seg=16))
            parts.append(box("slot", (0.045, 0.008, 0.002), (sx * 0.79, sy * 0.47, D / 2 + 0.005), dark))
    return [to_unit(join("psu", parts))]

# ---------------------------------------------------------------- phone and controller parts
def build_camera():
    base = mat("cam_base", (0.02, 0.022, 0.026), 0.45, 0.2)
    shield = mat("cam_shield", (0.62, 0.64, 0.68), 0.3, 1.0)
    black = mat("cam_black", (0.005, 0.005, 0.006), 0.3, 0.0)
    glass = mat("cam_glass", (0.01, 0.012, 0.07), 0.04, 0.85)
    flex = mat("kapton", (0.55, 0.3, 0.05), 0.35, 0.2)
    led = mat("cam_led", (0.95, 0.85, 0.5), 0.3, 0.0)
    gold = mat("gold", (0.95, 0.72, 0.3), 0.3, 1.0)
    parts = [rrect("base", 0.86, 0.86, 0.06, 0.12, (0, 0, 0), base, bevel=0.012),
             rrect("frame", 0.8, 0.8, 0.02, 0.1, (0, 0, -0.035), shield, bevel=0.006),
             box("flex", (0.22, 0.5, 0.006), (-0.2, -0.6, 0.02), flex),
             box("flexc", (0.26, 0.09, 0.03), (-0.2, -0.86, 0.02), base, bevel=0.006),
             cyl("led", 0.05, 0.02, (-0.22, 0.27, -0.045), led, seg=20),
             cyl("mic", 0.015, 0.02, (-0.22, -0.26, -0.045), black, seg=12)]
    for i in range(8):
        parts.append(box("pin", (0.012, 0.05, 0.004), (-0.29 + i * 0.026, -0.86, 0.037), gold))
    for (x, y) in ((0.19, 0.19), (0.19, -0.19), (-0.19, 0.0)):
        parts += [cyl("barrel", 0.17, 0.14, (x, y, -0.1), shield, bevel=0.012),
                  cyl("step", 0.145, 0.05, (x, y, -0.19), shield, bevel=0.01),
                  cyl("ring", 0.125, 0.012, (x, y, -0.214), black, seg=40),
                  cyl("iris", 0.11, 0.004, (x, y, -0.2205), black, r2=0.07, seg=40),
                  cyl("lens", 0.075, 0.004, (x, y, -0.223), glass, seg=40)]
    return [join("camera", parts)]

def build_motor():
    steel = mat("motor_steel", (0.72, 0.74, 0.78), 0.26, 1.0)
    dark = mat("sleeve", (0.03, 0.03, 0.035), 0.5, 0.0)
    brass = mat("brass", (0.78, 0.57, 0.2), 0.32, 1.0)
    red = mat("wire_red", (0.6, 0.02, 0.02), 0.5, 0.0)
    parts = [cyl("can", 1.0, 1.1, (0, 0, 0), steel, bevel=0.07),
             cyl("cap", 0.9, 0.12, (0, 0, -0.6), dark, bevel=0.03),
             cyl("crimp", 1.02, 0.07, (0, 0, 0.3), steel, bevel=0.02),
             cyl("shaft", 0.13, 0.7, (0, 0, 0.85), steel, seg=20)]
    bm = bmesh.new()   # eccentric weight: half a cylinder
    segs = 24
    ring = [(0.9 * math.cos(math.pi * i / segs), 0.9 * math.sin(math.pi * i / segs)) for i in range(segs + 1)]
    top = [bm.verts.new((x, y, 1.15)) for x, y in ring]; bot = [bm.verts.new((x, y, 0.65)) for x, y in ring]
    bm.faces.new(top); bm.faces.new(list(reversed(bot)))
    for i in range(len(ring)):
        j = (i + 1) % len(ring)
        bm.faces.new((top[i], bot[i], bot[j], top[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    w = obj_from_bm("weight", bm, brass)
    mm = w.modifiers.new("b", "BEVEL"); mm.width = 0.04; mm.segments = 2; mm.limit_method = "ANGLE"; mm.angle_limit = math.radians(50)
    parts.append(w)
    parts.append(box("w1", (0.1, 0.1, 0.5), (0.4, -0.6, -0.85), red))
    parts.append(box("w2", (0.1, 0.1, 0.5), (-0.4, -0.6, -0.85), dark))
    return [join("motor", parts)]

def build_stick():
    steel = mat("motor_steel", (0.72, 0.74, 0.78), 0.26, 1.0)
    dark = mat("sleeve", (0.03, 0.03, 0.035), 0.5, 0.0)
    pot = mat("pot_green", (0.02, 0.22, 0.2), 0.45, 0.0)
    gold = mat("gold", (0.95, 0.72, 0.3), 0.3, 1.0)
    orange = mat("sw_orange", (0.8, 0.25, 0.03), 0.5, 0.0)
    parts = [box("frame", (0.46, 0.46, 0.26), (0, 0, 0), steel, bevel=0.03, seg=3),
             cyl("dome", 0.17, 0.05, (0, 0, 0.14), dark, bevel=0.015, seg=32),
             cyl("stem", 0.07, 0.3, (0, 0, 0.3), dark, bevel=0.012, seg=24),
             box("flat", (0.1, 0.05, 0.1), (0, 0, 0.42), dark),
             box("potx", (0.1, 0.3, 0.2), (0.27, 0, -0.02), pot, bevel=0.012),
             box("poty", (0.3, 0.1, 0.2), (0, 0.27, -0.02), pot, bevel=0.012),
             box("switch", (0.09, 0.16, 0.12), (-0.27, 0, -0.06), dark, bevel=0.01),
             box("swbtn", (0.03, 0.07, 0.05), (-0.325, 0, -0.06), orange)]
    for (x, y) in ((0.3, -0.1), (0.3, 0), (0.3, 0.1), (-0.1, 0.3), (0, 0.3), (0.1, 0.3), (-0.2, -0.2), (0.2, -0.2), (-0.2, 0.2)):
        parts.append(box("leg", (0.025, 0.025, 0.09), (x, y, -0.165), gold))
    return [join("stick", parts)]

def build_coil():
    copper = mat("coil_copper", (0.8, 0.42, 0.2), 0.3, 1.0)
    ferrite = mat("ferrite", (0.11, 0.115, 0.125), 0.7, 0.0)
    cu = bpy.data.curves.new("coil", "CURVE"); cu.dimensions = "3D"
    sp = cu.splines.new("POLY")
    turns, n = 10, 10 * 48
    sp.points.add(n)
    for i, pt in enumerate(sp.points):
        t = i / n
        r = 0.42 + 0.56 * t
        a = 2 * math.pi * turns * t
        pt.co = (r * math.cos(a), r * math.sin(a), 0, 1)
    cu.bevel_depth = 0.021; cu.bevel_resolution = 2
    cu.materials.append(copper)
    wire = bpy.data.objects.new("wire", cu); bpy.context.scene.collection.objects.link(wire)
    bm = bmesh.new()
    segs = 64
    inner = [bm.verts.new((0.36 * math.cos(2 * math.pi * i / segs), 0.36 * math.sin(2 * math.pi * i / segs), -0.03)) for i in range(segs)]
    outer = [bm.verts.new((1.03 * math.cos(2 * math.pi * i / segs), 1.03 * math.sin(2 * math.pi * i / segs), -0.03)) for i in range(segs)]
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((inner[i], inner[j], outer[j], outer[i]))
    pad = obj_from_bm("pad", bm, ferrite)
    return [join("coil", [pad, wire, box("lead1", (0.05, 0.3, 0.02), (0.4, -0.15, 0.0), copper), box("lead2", (0.05, 0.3, 0.02), (0.98, -0.15, 0.0), copper)])]

# ---------------------------------------------------------------- notebook
NB_SRC = r"C:\Users\rodrigo\Desktop\claude code\nonitro-lab-website\tools\blender\assets\acer-nitro-5.glb"

def build_notebook():
    """Downloaded notebook (millimetres, Z up, width on Y, front on +X, lid open 30 degrees),
    split into the three pieces the site animates and moved to the site's coordinates
    (Y up, front = +Z), matching the constants of createNotebook in models.ts:
    nb_base (chassis), nb_deck (top plate + keys, lifts like a hood), nb_lid (hinge space)."""
    from mathutils import geometry
    S = 4.6 / 363.0            # model width -> site width
    DECK = -0.865              # site height of the palm rest
    TOP, CUT_Z, CUT_X = 8.5, 5.7, -110.5   # palm rest height; where the top plate is sliced off
    PIVOT = Vector((-118.0, 0.0, 6.0))     # hinge axis
    X0 = PIVOT.x + 1.53 / S                # the hinge sits at site z = -1.53

    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=NB_SRC)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    for o in new:
        if o.type != "MESH": bpy.data.objects.remove(o)
    for o in meshes:
        o.data.transform(o.matrix_world); o.matrix_world = Matrix.Identity(4)
    main = next(o for o in meshes if o.name == "Main Body")
    mon = next(o for o in meshes if o.name == "Monitor Body")
    keys = join("nb_keys", [o for o in meshes if o not in (main, mon)])

    def tidy(o, angle=4, weld=False):
        n = len(o.data.vertices)
        bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
        if weld:   # the legends are cut into the caps as thousands of loose triangles
            try: bpy.ops.mesh.customdata_custom_splitnormals_clear()
            except Exception as e: print("normals", e)
        bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
        if weld: bpy.ops.mesh.remove_doubles(threshold=0.001)
        bpy.ops.mesh.dissolve_limited(angle_limit=math.radians(angle), delimit={"NORMAL", "MATERIAL", "SEAM", "SHARP"})
        bpy.ops.object.mode_set(mode="OBJECT")
        if weld: bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))
        print("tidy", o.name, n, "->", len(o.data.vertices))
    tidy(keys, 8, True); tidy(main, 5, True); tidy(mon, 5, True)
    # nothing on the keys is textured: drop their UVs
    while keys.data.uv_layers: keys.data.uv_layers.remove(keys.data.uv_layers[0])

    for name, col, rough in (("Base", (0.014, 0.015, 0.018), 0.42), ("Rough Matte", (0.02, 0.021, 0.024), 0.7),
                             ("Keyboard base", (0.006, 0.006, 0.008), 0.5)):
        m = bpy.data.materials[name]
        bs = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bs.inputs["Base Color"].default_value = (*col, 1); bs.inputs["Roughness"].default_value = rough
    bs = next(n for n in bpy.data.materials["Keyboard side"].node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bs.inputs["Emission Color"].default_value = (0.85, 0.92, 1, 1); bs.inputs["Emission Strength"].default_value = 1.0
    for im in bpy.data.images:
        if max(im.size[:]) > 256 and not im.name.startswith("pcb"):
            im.scale(256, 256); im.pack()

    def cut(src, name, steps):
        bm = bmesh.new(); bm.from_mesh(src.data)
        for co, no, inner, outer in steps:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-4,
                                   plane_co=co, plane_no=no, clear_inner=inner, clear_outer=outer)
        o = obj_from_bm(name, bm)
        for m in src.data.materials: o.data.materials.append(m)
        return o
    zp, xp = (Vector((0, 0, CUT_Z)), Vector((0, 0, 1))), (Vector((CUT_X, 0, 0)), Vector((1, 0, 0)))
    deck = cut(main, "deck", [(*zp, True, False), (*xp, True, False)])
    lower = cut(main, "lower", [(*zp, False, True)])
    rear = cut(main, "rear", [(*zp, True, False), (*xp, False, True)])
    bpy.data.objects.remove(main)

    # close what the slicing opened: the underside of the plate and the top of the chassis
    inner = mat("nb_inner", (0.02, 0.021, 0.025), 0.75, 0.1)
    pts = [(v.co.x, v.co.y) for v in deck.data.vertices]
    hull = [pts[i] for i in geometry.convex_hull_2d(pts)]
    def cap(name, z, up):
        bm = bmesh.new()
        ring = [bm.verts.new((x, y, z)) for x, y in hull]
        f = bm.faces.new(ring)
        w = [bm.verts.new(c) for c in ((CUT_X, -181, CUT_Z), (CUT_X, 181, CUT_Z), (CUT_X, 181, TOP), (CUT_X, -181, TOP))]
        g = bm.faces.new(w)
        bm.normal_update()
        if (f.normal.z > 0) != up: f.normal_flip()
        if (g.normal.x > 0) != up: g.normal_flip()
        return obj_from_bm(name, bm, inner)
    nb_deck = join("nb_deck", [deck, keys, cap("cap_d", CUT_Z + 0.02, False)])
    nb_base = join("nb_base", [lower, rear, cap("cap_b", CUT_Z - 0.02, True)])

    to_site = Matrix(((0, S, 0, 0), (0, 0, S, DECK - TOP * S), (S, 0, 0, -X0 * S), (0, 0, 0, 1)))
    for o in (nb_base, nb_deck):
        o.data.transform(to_site)
    # lid: hinge at the origin, standing up along +Y, screen facing +Z
    big = max(mon.data.polygons, key=lambda f: f.area)
    N = Vector(big.normal).normalized()
    if N.x < 0: N = -N
    U = Vector((-N.z, 0, N.x))
    to_hinge = Matrix(((0, S, 0, 0), (U.x * S, 0, U.z * S, -PIVOT.dot(U) * S), (N.x * S, 0, N.z * S, -PIVOT.dot(N) * S), (0, 0, 0, 1)))
    # the display is the largest group of faces looking forward: report where it ends up
    lo, hi = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
    for f in mon.data.polygons:
        if f.normal.dot(N) > 0.995 and mon.data.materials[f.material_index].name == "Base" and f.area > 50:
            for vi in f.vertices:
                c = to_hinge @ mon.data.vertices[vi].co
                for i in range(3): lo[i] = min(lo[i], c[i]); hi[i] = max(hi[i], c[i])
    mon.data.transform(to_hinge); mon.name = "nb_lid"; mon.data.name = "nb_lid"
    print("NB tilt", round(math.atan2(N.z, N.x), 4), "screen lo", [round(x, 4) for x in lo], "hi", [round(x, 4) for x in hi])
    # big flat panels must shade flat: weight the normals by face area, or the
    # rounded edges bend the light across the whole palm rest and lid
    for o in (nb_base, nb_deck, mon):
        bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
        wn = o.modifiers.new("flat_panels", "WEIGHTED_NORMAL")
        wn.keep_sharp = True; wn.weight = 100
        try: bpy.ops.object.modifier_apply(modifier=wn.name)
        except Exception as e: print("weighted normals", o.name, e)
    for o in (nb_base, nb_deck, mon):
        vs = [v.co for v in o.data.vertices]
        print("NB", o.name, len(vs), [round(min(v[i] for v in vs), 3) for i in range(3)], [round(max(v[i] for v in vs), 3) for i in range(3)])
    return [nb_base, nb_deck, mon]

# ---------------------------------------------------------------- memory, storage, phone modules
def build_modules():
    green = mat("ram_board", (0.01, 0.13, 0.06), 0.45, 0.0)
    dark = mat("ssd_board", (0.012, 0.014, 0.02), 0.45, 0.0)
    chipm = mat("ic_black", (0.012, 0.012, 0.014), 0.38, 0.0)
    gold = mat("gold", (0.95, 0.72, 0.3), 0.3, 1.0)
    white = mat("sticker_white", (0.8, 0.8, 0.78), 0.6, 0.0)
    ink = mat("psu_ink", (0.05, 0.05, 0.06), 0.6, 0.0)
    mark = mat("ic_mark", (0.5, 0.52, 0.55), 0.5, 0.0)
    steel = mat("motor_steel", (0.72, 0.74, 0.78), 0.26, 1.0)
    tin = mat("tin", (0.6, 0.62, 0.66), 0.35, 1.0)
    blackp = mat("spk_black", (0.015, 0.016, 0.02), 0.5, 0.0)
    mesh = mat("spk_mesh", (0.09, 0.095, 0.1), 0.7, 0.6)
    flex = mat("kapton", (0.55, 0.3, 0.05), 0.35, 0.2)

    # SO-DIMM 0.95 x 0.30
    ram = [box("board", (0.95, 0.3, 0.014), (0, 0, 0), green),
           box("notch", (0.03, 0.035, 0.016), (-0.12, -0.135, 0), chipm)]
    for i in range(8):
        x = -0.41 + i * 0.117
        ram.append(box("chip", (0.095, 0.13, 0.014), (x, 0.045, 0.014), chipm, bevel=0.004))
        ram.append(box("mk", (0.05, 0.006, 0.0006), (x, 0.07, 0.0213), mark))
        ram.append(box("mk", (0.035, 0.006, 0.0006), (x - 0.0075, 0.05, 0.0213), mark))
    for i in range(46):
        x = -0.455 + i * 0.0202
        if abs(x + 0.12) < 0.022: continue
        ram.append(box("pin", (0.012, 0.045, 0.002), (x, -0.125, 0.0075), gold))
    for i in range(10):
        ram.append(box("cap", (0.014, 0.008, 0.007), (-0.4 + i * 0.09, -0.06, 0.0105), tin))
    ram.append(box("spd", (0.04, 0.03, 0.008), (0.44, -0.06, 0.011), chipm))
    ram = join("ram", ram)

    # M.2 2280 0.80 x 0.24
    ssd = [box("board", (0.8, 0.24, 0.012), (0, 0, 0), dark),
           box("ctrl", (0.12, 0.12, 0.012), (0.24, 0.0, 0.012), chipm, bevel=0.004),
           box("nand", (0.16, 0.19, 0.012), (-0.02, 0.0, 0.012), chipm, bevel=0.004),
           box("nand", (0.16, 0.19, 0.012), (-0.22, 0.0, 0.012), chipm, bevel=0.004),
           box("label", (0.5, 0.2, 0.001), (-0.1, 0, 0.0186), white),
           text("NVMe SSD 1TB", 0.045, (-0.1, 0.035, 0.0192), ink),
           text("M.2 2280  PCIe 4.0", 0.026, (-0.1, -0.015, 0.0192), ink),
           text("NONITRO LAB", 0.022, (-0.1, -0.055, 0.0192), ink),
           cyl("screwpad", 0.035, 0.013, (-0.4, 0, 0), gold, seg=20),
           cyl("screwhole", 0.02, 0.016, (-0.4, 0, 0), chipm, seg=16),
           box("key", (0.03, 0.03, 0.014), (0.385, 0.06, 0), chipm)]
    for i in range(22):
        y = -0.108 + i * 0.0102
        if abs(y - 0.06) < 0.018: continue
        ssd.append(box("pin", (0.035, 0.006, 0.002), (0.38, y, 0.0065), gold))
    for i in range(6):
        ssd.append(box("cap", (0.012, 0.007, 0.006), (0.33, -0.09 + i * 0.035, 0.009), tin))
    ssd = join("ssd", ssd)

    # phone loudspeaker 0.80 x 0.40 x 0.09
    spk = [rrect("body", 0.8, 0.4, 0.09, 0.05, (0, 0, 0), blackp, bevel=0.012),
           rrect("recess", 0.42, 0.2, 0.004, 0.09, (-0.1, 0.02, 0.0455), mesh),
           box("portduct", (0.2, 0.07, 0.07), (0.2, -0.2, 0), blackp, bevel=0.008),
           box("port", (0.16, 0.004, 0.04), (0.2, -0.236, 0), mesh),
           box("contact", (0.05, 0.06, 0.004), (0.3, 0.12, 0.046), gold),
           box("contact", (0.05, 0.06, 0.004), (0.22, 0.12, 0.046), gold),
           cyl("screw", 0.03, 0.006, (-0.34, -0.14, 0.046), steel, seg=16),
           cyl("screw", 0.03, 0.006, (0.34, -0.06, 0.046), steel, seg=16),
           text("SPK-1814", 0.03, (-0.1, -0.13, 0.0456), mark)]
    for iy in range(7):
        for ix in range(15):
            spk.append(cyl("hole", 0.008, 0.002, (-0.275 + ix * 0.025 + (0.0125 if iy % 2 else 0), -0.046 + iy * 0.022, 0.0478), blackp, seg=8))
    spk = join("speaker", spk)

    # linear vibration motor 0.52 x 0.36 x 0.09
    tap = [rrect("can", 0.52, 0.36, 0.09, 0.03, (0, 0, 0), steel, bevel=0.01),
           rrect("lid", 0.46, 0.3, 0.004, 0.02, (0, 0, 0.0455), tin),
           text("TAPTIC", 0.05, (0, 0.03, 0.048), chipm),
           text("LRA 1.8V  NONITRO", 0.022, (0, -0.04, 0.048), chipm),
           box("flex", (0.12, 0.16, 0.004), (0.16, 0.24, 0.02), flex),
           box("flexpad", (0.14, 0.05, 0.012), (0.16, 0.33, 0.02), chipm),
           box("spot", (0.02, 0.02, 0.001), (-0.2, -0.12, 0.048), chipm),
           box("spot", (0.02, 0.02, 0.001), (0.2, -0.12, 0.048), chipm)]
    tap = join("taptic", tap)
    return [ram, ssd, spk, tap]

# ---------------------------------------------------------------- run
def run(stage="all"):
    reset(); setup()
    bake_pcb()
    parts = (build_components() + build_fan() + build_heatsink() + build_battery() + build_psu()
             + build_camera() + build_motor() + build_stick() + build_coil() + build_modules() + build_notebook())
    x = 0.0
    for o in parts:
        o.location = (x, 0, 0); x += 6 if o.name.startswith("nb_") else 2.5 if o.name.startswith(("fan", "heat", "cpu", "bat", "psu", "motor", "coil", "camera", "stick", "ram", "ssd", "speaker", "taptic")) else 0.5
    dist = {"heatsink": 0.5, "fan_frame": 0.5, "fan_blades": 0.3, "cpu": 0.3}
    # big flat faces with small details on top would shade in blotches per vertex: leave those out
    no_ao = ("battery", "battery_label", "psu", "coil", "ram", "ssd", "speaker", "taptic", "nb_base", "nb_deck", "nb_lid")
    dist.update({"camera": 0.15, "motor": 0.5, "stick": 0.12})
    for o in parts:
        if o.name not in no_ao:
            bake_vertex_ao(o, dist.get(o.name, 0.06), 0.3 if o.name == "heatsink" else 0.45)
    for o in parts:
        o.location = (0, 0, 0)
    path = os.path.join(OUT, "parts.glb")
    bpy.ops.object.select_all(action="DESELECT")
    kw = dict(filepath=path, export_format="GLB", export_yup=False, export_apply=True,
              export_image_format="WEBP", export_image_quality=88,
              export_cameras=False, export_lights=False, export_animations=False,
              # Draco: the site decodes it with the files in public/draco
              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
              export_draco_position_quantization=16, export_draco_normal_quantization=11,
              export_draco_texcoord_quantization=13, export_draco_color_quantization=9)
    try:
        bpy.ops.export_scene.gltf(export_vertex_color="ACTIVE", export_all_vertex_colors=False, **kw)
    except TypeError as e:
        print("vertex colour option:", e)
        bpy.ops.export_scene.gltf(**kw)
    print("EXPORTED", path, os.path.getsize(path), [o.name for o in parts])
    x = 0.0
    for o in parts:
        o.location = (x, 0, 0); x += 6 if o.name.startswith("nb_") else 2.6 if o.name.startswith(("fan", "heat", "cpu", "bat", "psu", "motor", "coil", "camera", "stick", "ram", "ssd", "speaker", "taptic")) else 0.5
