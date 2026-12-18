"""Bake the two orthographic ARC-2 chassis views. From apps/dj-booth run
uv run --no-project --python 3.11 --with bpy==4.5.3 python tools/arc.py
Use "preview" as a final argument for a single low-resolution proof.
"""

import sys
from math import sin, cos, pi, tau
from pathlib import Path
import bpy
from mathutils import Vector

preview = sys.argv[-1] == "preview"
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 3 if preview else 16
scene.cycles.use_denoising = True
scene.render.film_transparent = True
scene.render.resolution_x, scene.render.resolution_y = 2560, 1480
scene.render.resolution_percentage = 50 if preview else 100
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.quality = 98
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.32, 0.34, 0.38)
scene.view_settings.exposure = 0.88
collection = scene.collection.objects


def material(name, value, metal=0, rough=0.45, grain=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, link = m.node_tree.nodes, m.node_tree.links.new
    bs = nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = (value, value * 1.02, value * 1.07, 1)
    bs.inputs["Metallic"].default_value = metal
    bs.inputs["Roughness"].default_value = rough
    if grain:
        tex = nodes.new("ShaderNodeTexCoord")
        scale = nodes.new("ShaderNodeVectorMath")
        scale.operation = "MULTIPLY"
        scale.inputs[1].default_value = (11, 860, 3)
        link(tex.outputs["Generated"], scale.inputs[0])
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 1
        link(scale.outputs[0], noise.inputs[0])
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = (0.008, 0.009, 0.01, 1)
        ramp.color_ramp.elements[1].color = (0.053, 0.056, 0.062, 1)
        link(noise.outputs[0], ramp.inputs[0])
        link(ramp.outputs[0], bs.inputs["Base Color"])
    return m


case = material("Powder coat", 0.02, 0.25)
face = material("Brushed graphite", 0.04, 0.62, 0.37, True)
black = material("Rubber", 0.022, 0.18, 0.43)
slot = material("Recess", 0.002, 0, 0.88)
steel = material("Polished rim", 0.61, 0.91, 0.19)
dial = material("Satin aluminium", 0.36, 0.75, 0.29)
dark = material("Gunmetal", 0.055, 0.72, 0.32)
glass = material("Smoked glass", 0.009, 0.24, 0.12)
ink = material("Screen print", 0.76)
muted = material("Graduations", 0.4)
disc = material("Radial brushed metal", 0.065, 0.85, 0.29)
bs = disc.node_tree.nodes.get("Principled BSDF")
bs.inputs["Anisotropic"].default_value = 0.8
tangent = disc.node_tree.nodes.new("ShaderNodeTangent")
tangent.axis = "Z"
disc.node_tree.links.new(tangent.outputs[0], bs.inputs["Tangent"])


def place(data, x, y, z, m=None):
    obj = bpy.data.objects.new(data.name, data)
    collection.link(obj)
    obj.location = x, -y, z
    if m and not data.materials:
        data.materials.append(m)
    return obj


def box(x, y, z, w, h, d, m, edge=0):
    mesh = bpy.data.meshes.new(m.name)
    mesh.from_pydata(
        [
            (i * w / 2, j * h / 2, k * d / 2)
            for k in (-1, 1)
            for j in (-1, 1)
            for i in (-1, 1)
        ],
        [],
        [
            (0, 2, 3, 1),
            (4, 5, 7, 6),
            (0, 1, 5, 4),
            (1, 3, 7, 5),
            (3, 2, 6, 7),
            (2, 0, 4, 6),
        ],
    )
    obj = place(mesh, x, y, z, m)
    if edge:
        mod = obj.modifiers.new("Radius", "BEVEL")
        mod.width, mod.segments = edge, 4
        obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return obj


def lathe(x, y, profile, m, n=96, grip=False, ribs=0):
    points, faces = [], []
    for j, (radius, z) in enumerate(profile):
        for k in range(n):
            a = tau * k / n
            r = radius
            if grip:
                # A shallow bowl cut into each of 32 finger rests.
                q = max(
                    0, 1 - ((z - 16) / 12) ** 2 - ((k * 32 / n % 1 - 0.5) / 0.43) ** 2
                )
                r -= 5 * q**1.6
            if ribs and 5 <= z <= 22:
                r += ribs * (k % 4 in (1, 2))
            points.append((r * cos(a), r * sin(a), z))
            if j:
                u, v = j * n + k, j * n + (k + 1) % n
                faces.append((u - n, v - n, v, u))
    mesh = bpy.data.meshes.new(m.name)
    mesh.from_pydata(points, [], faces)
    for p in mesh.polygons:
        p.use_smooth = True
    place(mesh, x, y, 0, m)


def label(x, y, s, size=9, z=0.32, m=ink):
    data = bpy.data.curves.new("Legend", "FONT")
    data.align_x = data.align_y = "CENTER"
    data.body, data.size = s, size * 1.34
    place(data, x, y, z, m)


def ticks(x, y, length, vertical=True):
    for i in range(-10, 11):
        p = i * length / 20
        w = 10 if i % 5 == 0 else 5
        for side in (-1, 1):
            offset = side * (7 + w / 2)
            if vertical:
                box(x + offset, y + p, 0.16, w, 0.85, 0.1, muted)
            else:
                box(x + p, y + offset, 0.16, 0.85, w, 0.1, muted)
    box(
        x,
        y,
        0.21,
        8 if vertical else length + 8,
        length + 8 if vertical else 8,
        0.24,
        slot,
    )


def knob(x, y, metal=False):
    lathe(
        x,
        y,
        [(20, 0), (20, 2), (19, 3), (17, 3), (16, 5), (13, 22), (12, 24), (0.01, 24)],
        dial if metal else black,
        80,
        ribs=1.4,
    )
    lathe(x, y, [(19, 1), (19.5, 2), (19, 3), (17, 3)], dark if metal else dial)
    for j in range(-6, 7):
        a = j * pi / 8
        box(
            x + 22 * sin(a),
            y - 22 * cos(a),
            0.16,
            1.15,
            4 if j % 3 == 0 else 2,
            0.1,
            ink,
        ).rotation_euler.z = -a


box(0, 40, -34, 1200, 600, 55, case, 10)
box(0, 40, -8, 1198, 598, 8, dark, 3)
box(0, 40, -4, 1196, 596, 7, black, 3)
for x in (-388, 388):
    box(x, 40, -2.5, 420, 594, 5, face, 2)
    box(x, -195, 0.1, 415, 116, 0.18, glass)
box(0, 40, -2.5, 352, 594, 5, face, 2)
box(0, -222, 5, 442, 211, 42, case, 8)
box(0, -222, 26, 434, 204, 7, glass, 3)
box(0, -221, 29, 338, 165, 3, dark, 1)
box(0, -221, 30, 335, 162, 2, slot, 0.8)
for s in (-1, 1):
    x = 390 * s
    box(s * 176, 39, 0.15, 1, 579, 0.2, muted)
    box(s * 111, 79, 0.14, 0.6, 356, 0.15, muted)
    for xx in (x - 191, x + 191):
        for yy in (-125, 321):
            lathe(xx, yy, [(5, 0), (4, 1), (3, 1.5), (0.01, 1.5)], dark, 32)
            box(xx, yy, 1.55, 5, 1, 0.2, slot).rotation_euler.z = 0.7
    label(x - 124, -232, "DECK   " + ("A" if s < 0 else "B"), 11)
    label(x + 76, -232, "KEY SHIFT")
    label(x + 151, -232, "TRIM")
    knob(x + 151, -192)
    box(x - 63, -190, 0.5, 188, 58, 0.7, dark)
    for dx, title in [
        (-162, "IN"),
        (-119, "OUT"),
        (-21, "AUTO LOOP"),
        (87, "LOOP SIZE"),
        (166, ""),
    ]:
        label(x + dx, -116, title, 8.5)
    box(x, -44, 0.15, 379, 0.75, 0.15, muted)
    label(x - 167, 23, "BEAT", 9)
    label(x - 167, 34, "JUMP", 9)
    label(x + 168, 49, "TEMPO")
    label(x + 168, 61, "-")
    label(x + 168, 301, "+")
    ticks(x + 168, 179, 211)
    for yy, title in [(172, "CUE"), (251, "PLAY / PAUSE")]:
        label(x - 165, yy, title, 8)
    label(x, 208, "P E R F O R M A N C E    P A D S", 8)
    for dx in (-90, -30, 30, 90):
        box(x + dx, 284, 3, 55, 39, 7, slot, 3)
        box(x + dx, 284, 7, 53, 37, 8, dark, 3)
    for dx, yy, r in [
        (-165, 208, 25),
        (-165, 288, 25),
        (-162, -83, 15),
        (-119, -83, 15),
    ]:
        lathe(
            x + dx,
            yy,
            [(r + 4, 0), (r + 3, 3), (r, 5), (r - 1, 8), (r - 3, 11), (0.01, 11)],
            dark,
        )
    lathe(x, 60, [(136, 0), (135, 3), (133, 4), (129, 4), (126, 1)], dark, 256)
    lathe(x, 60, [(133, 3), (132, 4), (131, 4), (130, 3)], steel, 256)
    lathe(
        x,
        60,
        [(130, 2)] + [(130 - 18 * (z - 3) / 26, z) for z in range(3, 30)] + [(108, 30)],
        material("Moulded grip", 0.043, 0.22, 0.37),
        768,
        True,
    )
    lathe(x, 60, [(113, 28), (113, 30), (111, 32), (109, 32), (108, 31)], steel, 384)
    lathe(
        x,
        60,
        [
            (109, 30),
            (108, 32),
            (107, 33),
            (106, 33),
            (105, 33),
            (54, 33),
            (53, 33),
            (52, 33),
            (51, 32),
        ],
        disc,
        384,
    )
    lathe(x, 60, [(52, 32), (51, 33), (49, 33), (0.01, 33)], glass, 192)
    cx = s * 75
    for j, name in enumerate(["HIGH", "MID", "LOW", "FILTER"]):
        y = -66 + j * 55
        label(cx, y - 28, name, 8.5)
        knob(cx, y, j == 3)
    ticks(cx, 202, 106)
    label(118 * s, 301, "A" if s < 0 else "B", 12)
    for j in range(5):
        label(48 * s, 149 + 26.5 * j, str(8 - j * 2), 7)
    for j in range(5):
        label(30 * s, 132 + 24 * j, str(round(-48 + (19 - 4 * j) * 2.7)), 6.5)
    label(s * 12, 116, "1" if s < 0 else "2", 9)
for x, y, name in [
    (0, -96, "MASTER"),
    (0, -18, "MIX"),
    (-143, -93, "FX ROUTE"),
    (143, -93, "BEAT FX"),
    (143, 47, "BEATS"),
    (143, 113, "LEVEL"),
    (143, 202, "ON / OFF"),
    (-143, 103, "CUT TO"),
    (-143, 198, "MIX"),
    (0, 269, "A R C  -  2"),
]:
    label(x, y, name, 9)
knob(0, -61)
knob(143, 149, True)
ticks(0, 301, 176, False)

camera = place(bpy.data.cameras.new("Orthographic"), 0, 0, 0)
camera.data.type = "ORTHO"
camera.data.ortho_scale = 1280
camera.data.clip_end = 5000
scene.camera = camera
for x, y, z, w, h, power in [
    (-500, 520, 740, 920, 290, 850000),
    (-680, 300, 900, 490, 690, 400000),
    (670, 140, 530, 220, 700, 400000),
    (-200, -700, 390, 950, 120, 260000),
]:
    light = place(bpy.data.lights.new("Softbox", "AREA"), x, -y, z)
    light.data.energy = power
    light.data.shape = "RECTANGLE"
    light.data.size, light.data.size_y = w, h
    light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
for name, a in [("angle", 0.315), ("top", 0.025)]:
    camera.location = (0, -1600 * sin(a), 1600 * cos(a))
    camera.rotation_euler.x = a
    scene.render.filepath = (
        "/tmp/arc-proof.webp"
        if preview
        else str(
            Path(__file__).resolve().parents[1] / "src/features/arc" / (name + ".webp")
        )
    )
    bpy.ops.render.render(write_still=True)
    if preview:
        break
