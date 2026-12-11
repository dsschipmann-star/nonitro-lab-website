"""Bake a self-occlusion AO atlas into a second UV set and export GLB.
usage: blender -b --python bake_ao.py -- src dst size [--exclude a,b] [--bevel w] [--dist f] [--preview png]
       [--texsize n] [--webp] [--draco]   (smaller download: textures capped at n px, WebP images, Draco geometry)
       [--flat] [--keepnormal mat,mat]    (drop every texture, keeping material names; the site sets the look.
                                           Normal maps of the listed materials stay.)
Each mesh is baked in isolation, so parts that separate in the exploded view
do not carry shadows from their neighbours."""
import bpy, sys, math, os
from mathutils import Vector

a = sys.argv[sys.argv.index("--") + 1:]
src, dst, size = a[0], a[1], int(a[2])
opt = lambda k, d=None: a[a.index(k) + 1] if k in a else d
exclude = set(filter(None, (opt("--exclude", "") or "").split(",")))
isolate = set(filter(None, (opt("--isolate", "") or "").split(",")))
bevel = float(opt("--bevel", "0"))
dist_f = float(opt("--dist", "0.1"))
preview = opt("--preview")

bpy.ops.wm.read_factory_settings(use_empty=True)
if src.lower().endswith(".obj"):
    bpy.ops.wm.obj_import(filepath=src)
else:
    bpy.ops.import_scene.gltf(filepath=src)
scene = bpy.context.scene
if "--flat" in a:
    keepnormal = set(filter(None, (opt("--keepnormal", "") or "").split(",")))
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        nt = mat.node_tree
        bs = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bs:
            continue
        keep = {bs, *(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")}
        if mat.name in keepnormal and bs.inputs["Normal"].is_linked:
            stack = [bs.inputs["Normal"].links[0].from_node]
            while stack:
                n = stack.pop()
                keep.add(n)
                stack.extend(l.from_node for i in n.inputs for l in i.links)
        for n in [n for n in nt.nodes if n not in keep]:
            nt.nodes.remove(n)
        bs.inputs["Alpha"].default_value = 1
        mat.blend_method = "OPAQUE"
    for im in [i for i in bpy.data.images if not i.users]:
        bpy.data.images.remove(im)
scene.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    scene.cycles.device = "GPU"
except Exception as e:
    print("GPU off:", e)
scene.cycles.samples = 128

def see_through(o):
    for sl in o.material_slots:
        m = sl.material
        if not m or not m.use_nodes:
            continue
        bs = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bs and (bs.inputs["Alpha"].default_value < 0.99 or bs.inputs["Alpha"].is_linked
                   or bs.inputs["Transmission Weight"].default_value > 0.01):
            return True
    return False
if "--autoglass" in a:
    for o in scene.objects:
        if o.type == "MESH" and see_through(o):
            exclude.add(o.name)
meshes = [o for o in scene.objects if o.type == "MESH" and o.name not in exclude and len(o.data.polygons)]
print("baking", len(meshes), "meshes; excluded", sorted(exclude))

# overall size -> AO reach
lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
diag = max(hi - lo)
world = bpy.data.worlds.new("w"); scene.world = world
world.light_settings.distance = diag * dist_f
print("model size", round(diag, 4), "ao distance", round(diag * dist_f, 4))

# optional bevel: catches highlights on hard edges of boxy models
if bevel:
    for o in meshes:
        m = o.modifiers.new("bevel", "BEVEL")
        m.width = diag * bevel; m.segments = 2; m.limit_method = "ANGLE"
        m.angle_limit = math.radians(40); m.harden_normals = True
        m.miter_outer = "MITER_ARC"
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    # animated objects share no mesh data here, so applying is safe
    for o in meshes:
        bpy.context.view_layer.objects.active = o
        if o.data.users > 1:
            o.data = o.data.copy()
        try:
            bpy.ops.object.modifier_apply(modifier="bevel")
        except Exception as e:
            print("bevel skipped", o.name, e)

# drop UV layers no material uses (the phone ships with 5 per mesh)
used = {"AO"}
for mat in bpy.data.materials:
    if mat.use_nodes:
        for n in mat.node_tree.nodes:
            if n.type == "UVMAP" and n.uv_map:
                used.add(n.uv_map)
for o in meshes:
    uvs = o.data.uv_layers
    keep = next((u.name for u in uvs if u.active_render), None)
    for name in [u.name for u in uvs]:
        if name != keep and name not in used:
            uvs.remove(uvs[name])
    ao = uvs.new(name="AO", do_init=False)
    assert ao is not None, o.name
    if keep:
        uvs[keep].active_render = True
    uvs.active = uvs["AO"]

# unwrap one object at a time: each fills 0-1 on its own, so no object's
# local scale can squash the others
for o in meshes:
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
# texel density by world-space area, whatever each object's own scale is
for o in meshes:
    me = o.data
    k = abs(o.matrix_world.to_3x3().determinant()) ** (2 / 3)
    world = sum(pl.area for pl in me.polygons) * k
    uvd = me.uv_layers["AO"].data
    ua = 0.0
    for pl in me.polygons:
        pts = [uvd[i].uv for i in pl.loop_indices]
        ua += abs(sum(pts[i].x * pts[(i + 1) % len(pts)].y - pts[(i + 1) % len(pts)].x * pts[i].y for i in range(len(pts)))) / 2
    ext = max((max(d.uv.x, d.uv.y) for d in uvd), default=0)
    target = world ** 0.5 / diag
    f = (world / ua) ** 0.5 / diag if ua > 1e-9 else 0.0
    if ext > 0:
        f = min(f, 3 * target / ext)  # thin or degenerate unwraps must not take over the atlas
    if f > 50 or target > 20:
        print("BIG", o.name, "world", world, "ua", ua, "ext", ext, "f", f)
    for d in uvd:
        d.uv = d.uv * f
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.select_all(action="SELECT")
bpy.ops.uv.pack_islands(margin=0.003, rotate=True)
bpy.ops.object.mode_set(mode="OBJECT")

import numpy as np
_n = _out = 0
for o in meshes:
    d = o.data.uv_layers["AO"].data
    arr = np.empty(len(d) * 2, dtype=np.float32); d.foreach_get("uv", arr)
    _n += len(d); _out += int(((arr < 0) | (arr > 1)).reshape(-1, 2).any(axis=1).sum())
print("uv loops", _n, "outside 0-1", _out)
img = bpy.data.images.new("ao", size, size, alpha=True)
img.generated_color = (1, 1, 1, 1)

if "glTF Material Output" not in bpy.data.node_groups:
    g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    g.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    g.nodes.new("NodeGroupInput")
group = bpy.data.node_groups["glTF Material Output"]

mats = {s.material for o in meshes for s in o.material_slots if s.material}
tex = {}
for mat in mats:
    mat.use_nodes = True
    nt = mat.node_tree
    uv = nt.nodes.new("ShaderNodeUVMap"); uv.uv_map = "AO"
    t = nt.nodes.new("ShaderNodeTexImage"); t.image = img
    nt.links.new(uv.outputs["UV"], t.inputs["Vector"])
    nt.nodes.active = t
    tex[mat] = t

# all parts together, short reach: contact shading in seams and around buttons
for o in scene.objects:
    o.hide_render = o.type == "MESH" and o not in meshes
first = True
for o in meshes:
    if not any(s.material for s in o.material_slots):
        continue
    # covers that come off in the exploded view only shade themselves
    alone = o.name in isolate
    for other in scene.objects:
        if other.type == "MESH":
            other.hide_render = (other is not o) if alone else (other not in meshes or other.name in isolate)
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type="AO", use_clear=first, margin=8)
    first = False
for o in scene.objects:
    o.hide_render = False
print("baked")

# white where nothing was baked; never fully black, because covered faces
# come into view when the device opens
import numpy as np
px = np.empty(size * size * 4, dtype=np.float32)
img.pixels.foreach_get(px)
px = px.reshape(-1, 4)
FLOOR = float(opt("--floor", "0.4"))
print("alpha coverage", float((px[:, 3] > 0.01).mean()))
ao = np.where(px[:, 3] > 0.01, FLOOR + (1 - FLOOR) * px[:, 0], 1.0)
px[:, 0] = px[:, 1] = px[:, 2] = ao
px[:, 3] = 1
img.pixels.foreach_set(px.ravel())
img.update()
print("ao mean", float(ao.mean()), "covered", float((ao < 0.999).mean()))

jpg = os.path.splitext(dst)[0] + "_ao.jpg"
img.filepath_raw = jpg
img.file_format = "JPEG"
img.save(quality=82)
if preview:
    import shutil
    shutil.copy(jpg, preview)
packed = bpy.data.images.load(jpg)
packed.colorspace_settings.name = "Non-Color"
packed.pack()
for mat, t in tex.items():
    nt = mat.node_tree
    t.image = packed
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    out = nt.nodes.new("ShaderNodeGroup"); out.node_tree = group
    nt.links.new(t.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Red"], out.inputs["Occlusion"])
bpy.data.images.remove(img)

def rgb_images():
    """Blender cannot write single-channel images as WebP: turn them into RGB first."""
    import numpy as np
    for im in list(bpy.data.images):
        if im.depth != 8 or not im.size[0]:
            continue
        px = np.empty(im.size[0] * im.size[1] * 4, dtype=np.float32)
        im.pixels.foreach_get(px)
        new = bpy.data.images.new(im.name + "_rgb", im.size[0], im.size[1], alpha=False)
        new.colorspace_settings.name = im.colorspace_settings.name
        new.pixels.foreach_set(px)
        new.pack()
        name = im.name
        im.user_remap(new)
        bpy.data.images.remove(im)
        new.name = name
if "--webp" in a:
    rgb_images()
texsize = int(opt("--texsize", "0"))
if texsize:
    for im in bpy.data.images:
        if im.size[0] > texsize or im.size[1] > texsize:
            k = texsize / max(im.size)
            im.scale(max(1, int(im.size[0] * k)), max(1, int(im.size[1] * k)))
extra = {}
if "--draco" in a:
    extra.update(export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
                 export_draco_position_quantization=16, export_draco_normal_quantization=12,
                 export_draco_texcoord_quantization=13, export_draco_color_quantization=10)
bpy.ops.export_scene.gltf(
    filepath=dst, export_format="GLB", export_image_format="WEBP" if "--webp" in a else "AUTO",
    export_image_quality=int(opt("--quality", "85")),
    export_apply=False, export_animations=True, export_cameras=False, export_lights=False,
    export_extras=False, export_yup=True, **extra,
)
os.remove(jpg)
print("EXPORTED", dst, os.path.getsize(dst))
