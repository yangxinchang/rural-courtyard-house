"""Pre-merge static opaque meshes per viewer bucket and export an optimized GLB.

Can be imported by scripts/render_model.py or run standalone on an existing .blend:
  blender -b model/courtyard-house.blend --python scripts/export_glb.py
"""
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
import base64
import json
import re
import struct
import bpy
import bmesh

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED_OBJECTS = {'Surrounding terrain', 'South road'}
FURNISHING_NAME_RE = re.compile(
    r'^(Timber_table|Table_leg|Chair_|Storage_(north_shelf|east_shelf|shelf_upright|covered_box))'
)


def _floor_group_of(obj):
    node = obj
    while node is not None:
        fg = node.get('floorGroup')
        if fg:
            return str(fg)
        node = node.parent
    return 'Site'


def _is_moving_root(obj):
    return bool(
        (obj.get('motion') and obj.get('openingId'))
        or obj.get('motorizedDryingId')
        or obj.get('motorizedCable')
    )


def _has_moving_ancestor(obj, moving_roots):
    node = obj
    while node is not None:
        if node in moving_roots:
            return True
        node = node.parent
    return False


def _transparent_materials():
    result = set()
    for mat in bpy.data.materials:
        if not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == 'BSDF_PRINCIPLED':
                alpha = node.inputs.get('Alpha')
                trans = node.inputs.get('Transmission Weight')
                if (alpha and alpha.default_value < 0.99) or (trans and trans.default_value > 0.01):
                    result.add(mat.name)
                    break
    return result


def _merge_bucket(name, objects, material, parent_empty, props, depsgraph):
    bm = bmesh.new()
    eval_entries = []
    has_uv = False
    for obj in objects:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        if mesh.uv_layers:
            has_uv = True
        eval_entries.append((obj, eval_obj, mesh))

    uv_layer = bm.loops.layers.uv.new('FinishUV') if has_uv else None
    parent_inv = parent_empty.matrix_world.inverted() if parent_empty else None

    for obj, eval_obj, mesh in eval_entries:
        xf = (parent_inv @ obj.matrix_world) if parent_inv else obj.matrix_world
        src_uv = mesh.uv_layers.active.data if mesh.uv_layers.active else None
        verts = [bm.verts.new(xf @ v.co) for v in mesh.vertices]
        for poly in mesh.polygons:
            try:
                face = bm.faces.new([verts[vi] for vi in poly.vertices])
            except ValueError:
                continue
            face.smooth = poly.use_smooth
            if uv_layer is not None and src_uv is not None:
                for loop, loop_idx in zip(face.loops, poly.loop_indices):
                    loop[uv_layer].uv = src_uv[loop_idx].uv
        eval_obj.to_mesh_clear()

    new_mesh = bpy.data.meshes.new(name)
    bm.to_mesh(new_mesh)
    bm.free()
    if material is not None:
        new_mesh.materials.append(material)

    new_obj = bpy.data.objects.new(name, new_mesh)
    bpy.context.scene.collection.objects.link(new_obj)
    if parent_empty is not None:
        new_obj.parent = parent_empty
    for key, value in props.items():
        if value is not None:
            new_obj[key] = value
    return new_obj


def export_optimized_glb(
    glb_path,
    scene=None,
    image_format='WEBP',
    image_quality=85,
    use_draco=True,
):
    """Pre-merge static opaque meshes into viewer-compatible buckets and export GLB.

    Mutates in-memory selection/temporary merged objects; always call AFTER saving .blend.
    """
    scene = scene or bpy.context.scene
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    moving_roots = {obj for obj in scene.objects if _is_moving_root(obj)}
    trans_mats = _transparent_materials()
    group_empties = {
        str(obj['floorGroup']): obj
        for obj in scene.objects
        if obj.type == 'EMPTY' and obj.get('floorGroup')
    }

    buckets = defaultdict(list)
    passthrough = []

    for obj in list(scene.objects):
        if obj.name in EXCLUDED_OBJECTS or obj.type not in ('MESH', 'EMPTY'):
            continue
        if obj.type == 'EMPTY':
            passthrough.append(obj)
            continue
        if _has_moving_ancestor(obj, moving_roots) or obj.children or obj.get('openingId'):
            passthrough.append(obj)
            continue
        mats = [m for m in obj.data.materials if m is not None]
        if len(mats) > 1:
            passthrough.append(obj)
            continue

        mat = mats[0] if mats else None
        mat_name = mat.name if mat else ''
        is_trans = mat_name in trans_mats
        fg = _floor_group_of(obj)
        eng_floor = str(obj['engineeringFloor']) if obj.get('engineeringFloor') else ''
        wardrobe_id = str(obj['wardrobeId']) if obj.get('wardrobeId') else ''
        fixture_id = str(obj['fixtureId']) if obj.get('fixtureId') else ''
        sectionable = bool(obj.get('sectionable'))
        ceiling_light = obj.name.startswith('Ceiling_light')
        interior_ceiling = bool(obj.get('interiorCeiling'))
        furnishing = bool(fixture_id) or bool(FURNISHING_NAME_RE.match(obj.name))
        identity = wardrobe_id or (fixture_id if is_trans else '')

        key = (
            fg, eng_floor, mat_name, sectionable, identity,
            ceiling_light, interior_ceiling, furnishing,
        )
        buckets[key].append((obj, mat))

    merged_objects = []
    export_targets = list(passthrough)

    for idx, (key, items) in enumerate(buckets.items()):
        if len(items) == 1:
            export_targets.append(items[0][0])
            continue
        fg, eng_floor, mat_name, sectionable, identity, ceiling_light, interior_ceiling, furnishing = key
        objs = [o for o, _ in items]
        mat = items[0][1]
        fixture_ids = sorted({str(o['fixtureId']) for o in objs if o.get('fixtureId')})
        props = {
            'floorGroup': fg,
            'sectionable': 1 if sectionable else 0,
            'interiorCeiling': 1 if interior_ceiling else 0,
            'furnishing': 1 if furnishing else 0,
            'ceilingLight': 1 if ceiling_light else 0,
        }
        if eng_floor:
            props['engineeringFloor'] = eng_floor
        if identity and any(o.get('wardrobeId') for o in objs):
            props['wardrobeId'] = identity
        if fixture_ids:
            props['fixtureIds'] = ','.join(fixture_ids)
            if len(fixture_ids) == 1:
                props['fixtureId'] = fixture_ids[0]
        prefix = 'Ceiling_light_merged' if ceiling_light else f'Merged_{fg}'
        name = f'{prefix}_{idx:03d}'
        merged = _merge_bucket(name, objs, mat, group_empties.get(fg), props, depsgraph)
        merged_objects.append(merged)
        export_targets.append(merged)

    bpy.ops.object.select_all(action='DESELECT')
    for obj in export_targets:
        obj.select_set(True)

    export_kwargs = dict(
        filepath=str(glb_path),
        export_format='GLB',
        use_selection=True,
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
        export_apply=True,
        export_image_format=image_format,
        export_image_quality=image_quality,
    )
    if use_draco:
        export_kwargs.update(
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6,
            export_draco_position_quantization=14,
            export_draco_normal_quantization=10,
            export_draco_texcoord_quantization=12,
        )
    res = bpy.ops.export_scene.gltf(**export_kwargs)
    if res != {'FINISHED'}:
        raise RuntimeError('GLB export did not finish')

    # Clean up temporary merged objects so caller's scene remains clean if needed
    for obj in merged_objects:
        mesh_data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh_data, do_unlink=True)

    binary = Path(glb_path).read_bytes()
    if binary[:4] != b'glTF' or int.from_bytes(binary[8:12], 'little') != len(binary):
        raise ValueError('Incomplete GLB export')
    return binary


def _inspect_glb(binary):
    json_len, _ = struct.unpack('<II', binary[12:20])
    gltf = json.loads(binary[20:20 + json_len])
    return {
        'bytes': len(binary),
        'mib': round(len(binary) / 1048576, 2),
        'json_kib': round(json_len / 1024, 1),
        'nodes': len(gltf.get('nodes', [])),
        'meshes': len(gltf.get('meshes', [])),
        'materials': len(gltf.get('materials', [])),
        'images': len(gltf.get('images', [])),
    }


def main():
    with TemporaryDirectory(prefix='.glb-', dir=ROOT / 'model') as temp:
        stage = Path(temp)
        glb = stage / 'courtyard-house.glb'
        binary = export_optimized_glb(glb)
        payload = base64.b64encode(binary).decode('ascii')
        (stage / 'scene-data.js').write_text("window.HOUSE_MODEL='" + payload + "';")
        stats = _inspect_glb(binary)
        glb.replace(ROOT / 'model/courtyard-house.glb')
        (stage / 'scene-data.js').replace(ROOT / 'model/scene-data.js')
    print('OPTIMIZED GLB EXPORT PASS:', json.dumps(stats, ensure_ascii=False))


if __name__ == '__main__':
    main()
