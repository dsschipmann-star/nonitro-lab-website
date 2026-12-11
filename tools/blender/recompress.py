"""Re-export a GLB smaller: Draco geometry and WebP textures. Nothing else changes.
usage: blender -b --python recompress.py -- src dst [--texsize n] [--aosize n] [--quality q]
--texsize caps every texture except the baked shadow map (name ending in _ao); --aosize caps that one.
The site decodes Draco with the files in public/draco (see components/hero3d/loader.ts)."""
import bpy, sys, os

a = sys.argv[sys.argv.index("--") + 1:]
src, dst = a[0], a[1]
opt = lambda k, d=None: a[a.index(k) + 1] if k in a else d

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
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
rgb_images()
texsize = int(opt("--texsize", "0"))
if texsize:
    for im in bpy.data.images:
        if max(im.size) > texsize and not im.name.endswith("_ao"):  # the baked shadow map keeps its size
            k = texsize / max(im.size)
            im.scale(max(1, int(im.size[0] * k)), max(1, int(im.size[1] * k)))
aosize = int(opt("--aosize", "0"))
for im in bpy.data.images:
    if aosize and im.name.endswith("_ao") and max(im.size) > aosize:
        im.scale(aosize, aosize)
bpy.ops.export_scene.gltf(
    filepath=dst, export_format="GLB", export_image_format="WEBP", export_image_quality=int(opt("--quality", "88")),
    export_apply=False, export_animations=True, export_cameras=False, export_lights=False,
    export_extras=False, export_yup=True,
    export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
    export_draco_position_quantization=16, export_draco_normal_quantization=12,
    export_draco_texcoord_quantization=13, export_draco_color_quantization=10,
)
print("EXPORTED", dst, os.path.getsize(src), "->", os.path.getsize(dst))
