"""Prepare the "Custom Gaming PC" model (Yolala3D | Y3D, CC BY 4.0) for the site.
usage: blender -b --python pc_prepare.py -- src.glb dst.glb
- drops the floor, the 1.2M-vertex top mesh (replaced by one quad) and the tiny silk-screen texts
- joins the 400+ meshes into the parts that move in the exploded view
- turns the case so that, after export, the glass faces +X and the front faces -Z
The result is uncompressed: run bake_ao.py or recompress.py on it afterwards."""
import bpy, sys, math, os
from mathutils import Vector, Matrix

a = sys.argv[sys.argv.index("--") + 1:]
src, dst = a[0], a[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
bpy.context.view_layer.update()
root = bpy.data.objects["GLTF_SceneRootNode"]


def meshes_of(o):
    out = [o] if o.type == "MESH" else []
    for c in o.children:
        out += meshes_of(c)
    return out


def M(n):
    return "Material.%03d" % n


items = []
for c in root.children:
    ms = meshes_of(c)
    if not ms:
        continue
    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for o in ms:
        for b in o.bound_box:
            w = o.matrix_world @ Vector(b)
            lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
    items.append(dict(name=c.name, ms=ms, lo=lo, hi=hi, c=(lo + hi) / 2, s=hi - lo,
                      mats={m.name for o in ms for m in o.data.materials if m}))

groups = {}   # group name -> meshes
rotors = {}   # rotor name -> (meshes, parent group)
taken = set()


def put(group, it):
    groups.setdefault(group, []).extend(it["ms"])
    taken.add(it["name"])


def thin(it):
    return min(range(3), key=lambda i: it["s"][i])


# fans: a square frame plus the cylinders around it; the lit disc is the part that spins
frames = [it for it in items if it["name"].startswith("Cube") and it["mats"] == {M(37)}
          and sorted(it["s"])[1] > 1.2 and sorted(it["s"])[0] < 0.2]
front = sorted((f for f in frames if thin(f) == 1 and f["c"].y < 0), key=lambda f: -f["c"].z)
rear = [f for f in frames if thin(f) == 1 and f["c"].y >= 0]
top = sorted((f for f in frames if thin(f) == 2), key=lambda f: f["c"].y)
assert len(front) == 3 and len(rear) == 1 and len(top) == 2, (len(front), len(rear), len(top))
plan = [("Fan_front_%d" % (i + 1), f, 1, "Rotor_z_%d" % (i + 1)) for i, f in enumerate(front)]
plan += [("Fan_rear", rear[0], 1, "Rotor_z_4")]
plan += [("Aio", f, 2, "Rotor_y_%d" % (i + 1)) for i, f in enumerate(top)]
for group, frame, axis, rotor in plan:
    for it in items:
        if it["name"] in taken or not (it is frame or it["name"].startswith("Cylinder")):
            continue
        d = it["c"] - frame["c"]
        along = abs(d[axis]); d[axis] = 0
        if d.length > 0.7 or along > 0.3:
            continue
        if M(40) in it["mats"]:
            rotors.setdefault(rotor, ([], group))[0].extend(it["ms"])
            taken.add(it["name"])
        else:
            put(group, it)

RAM = {M(44), M(46), M(47), M(48), M(49)}
grille = None
dropped = 0
for it in items:
    n, c, s, mats = it["name"], it["c"], it["s"], it["mats"]
    if n in taken:
        continue
    cable = n.startswith("BezierCurve")
    if n == "Cube_12" or (n.startswith("Text") and max(s) < 0.15):
        dropped += sum(len(o.data.vertices) for o in it["ms"])
        for o in it["ms"]:
            bpy.data.objects.remove(o)
    elif n.startswith(("Plane.003_", "Plane.004_")):
        grille = (it["lo"], it["hi"]) if grille is None else (
            Vector(map(min, grille[0], it["lo"])), Vector(map(max, grille[1], it["hi"])))
        dropped += sum(len(o.data.vertices) for o in it["ms"])
        for o in it["ms"]:
            bpy.data.objects.remove(o)
    elif n.startswith("Cube.154_"):
        put("Glass_side", it)
    elif n.startswith("Cube.004_"):
        put("Glass_front", it)
    elif n.startswith(("Cube.095_", "Cylinder.105_", "Cylinder.106_", "Cube.098_")) or (cable and M(56) in mats):
        put("Aio", it)
    elif mats & RAM and 8.9 < c.x < 9.4 and -0.8 < c.y < -0.3:
        put("Ram", it)
    elif n.startswith(("Cube.101_", "Cube.057_")) or (cable and M(24) in mats):
        put("Gpu", it)
    elif cable or (c.x > 8.95 and -1.1 < c.y < 1.45 and -1.65 < c.z < 1.6 and max(s) < 3.2):
        put("Board", it)
    else:
        put("Case", it)
print("dropped verts", dropped)

# everything out of the import hierarchy, keeping its place
allm = [o for ms in groups.values() for o in ms] + [o for ms, _ in rotors.values() for o in ms]
world = {o: o.matrix_world.copy() for o in allm}
for o in allm:
    if o.data.users > 1:
        o.data = o.data.copy()
    o.parent = None
    o.matrix_world = world[o]
bpy.context.view_layer.update()

# screws, capacitors and connectors a few millimetres wide do not need thousands of vertices
# and, at the size the case is shown, the dense board and video card parts lose nothing at half
dense = {o for g in ("Board", "Gpu") for o in groups[g]}
for o in allm:
    n = len(o.data.vertices)
    small = n > 600 and max(o.dimensions) < 0.25
    if small or (n > 400 and o in dense):
        m = o.modifiers.new("d", "DECIMATE")
        m.ratio = max(0.04, 160 / n) if small else 0.5
        with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
            bpy.ops.object.modifier_apply(modifier="d")

# the fine top mesh becomes one quad; the site draws the perforation
lo, hi = grille
bpy.ops.mesh.primitive_plane_add(size=1, location=((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))
quad = bpy.context.active_object
quad.scale = (hi.x - lo.x, hi.y - lo.y, 1)
mesh_mat = bpy.data.materials.new("TopMesh")
mesh_mat.use_nodes = True
bs = next(n for n in mesh_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
bs.inputs["Base Color"].default_value = (0.02, 0.02, 0.022, 1)
bs.inputs["Roughness"].default_value = 0.55
bs.inputs["Metallic"].default_value = 0.4
quad.data.materials.append(mesh_mat)
groups["Grille_top"] = [quad]

bpy.data.materials[M(3)].name = "Glass"
bpy.data.materials[M(40)].name = "FanRgb"


def join(ms, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in ms:
        o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]
    if len(ms) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


parts = {name: join(ms, name) for name, ms in groups.items()}
spin = {name: (join(ms, name), parent) for name, (ms, parent) in rotors.items()}
everything = list(parts.values()) + [o for o, _ in spin.values()]

# centre on the case and turn it half way round
lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
for b in parts["Case"].bound_box:
    w = parts["Case"].matrix_world @ Vector(b)
    lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
turn = Matrix.Rotation(math.pi, 4, "Z") @ Matrix.Translation(-(lo + hi) / 2)
for o in everything:
    o.matrix_world = turn @ o.matrix_world
bpy.context.view_layer.update()
for o in everything:
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o, parent in spin.values():
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
    o.parent = parts[parent]

holder = bpy.data.objects.new("RootNode", None)
bpy.context.scene.collection.objects.link(holder)
for o in parts.values():
    o.parent = holder
for o in [o for o in bpy.data.objects if o not in everything and o is not holder]:
    bpy.data.objects.remove(o)
for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
    for d in [d for d in block if not d.users]:
        block.remove(d)

total = 0
for o in everything:
    n = len(o.data.vertices); total += n
    print("PART", o.name.ljust(14), str(n).rjust(7), "mats", len(o.data.materials),
          "size", [round(d, 2) for d in o.dimensions], "at", [round(x, 2) for x in o.matrix_world.translation])
print("TOTAL verts", total)
for im in bpy.data.images:
    print("IMG", im.name, tuple(im.size), im.users)

bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_apply=False, export_animations=False,
                          export_cameras=False, export_lights=False, export_extras=False, export_yup=True)
print("EXPORTED", dst, os.path.getsize(dst))
