"""Builds the glass people in assets/ from MakeHuman's CC0 assets.

usage: uv run --no-project --python 3.12 --with numpy --with scipy python tools/build_human.py FOLDER [name ...]
FOLDER holds files of github.com/makehumancommunity/mpfb2, src/mpfb/data (assets are CC0 1.0): 3dobjs/base.obj,
rigs/standard/{rig,weights}.default.json, and in t/ the targets named below. Only data is read; none of its GPL code is used.

A garment is the body's own surface, lifted off the skin and cut along smooth lines: a field over the surface is positive where
there is cloth, and every triangle is clipped where the field crosses zero.

Skin and shirt are given their weights again, smoothed over the surface, and keep up to eight bones a point (see `spread`).

File: uint32 length of the JSON header, the header, then the buffers it lists, each aligned to 4 bytes. `skinIndex` and `skinWeight`
hold four bones a point; `moreVertex`, `moreIndex` and `moreWeight` list bones five to eight for the points that have them. The
four weights of such a point add up to less than 255 by what the others hold. `mouth` is the lip line of the resting face.
Metres, y up, facing +z, soles at y = 0.
"""
import gzip, json, struct, sys
from pathlib import Path
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.sparse import coo_matrix, diags

SRC = Path(sys.argv[1])
OUT = Path(__file__).parent.parent / "assets"
V, groups, g = [], {}, None
for line in (SRC / "base.obj").open():
    if line.startswith("v "): V.append([float(x) for x in line.split()[1:4]])
    elif line.startswith("g "): g = line.split()[1]
    elif line.startswith("f "): groups.setdefault(g, []).append([int(t.split("/")[0]) - 1 for t in line.split()[1:]])
V = np.array(V)
groups = {k: np.array(v) for k, v in groups.items()}
rig = json.loads((SRC / "rig.default.json").read_text())
rig = rig.get("bones", rig)
weights = json.loads((SRC / "weights.default.json").read_text())["weights"]


def target(name):
    d = np.zeros_like(V)
    for line in gzip.open(SRC / name, "rt"):
        p = line.split()
        if len(p) == 4 and p[0].isdigit(): d[int(p[0])] = [float(x) for x in p[1:]]
    return d


# ---- skeleton: the bones a musician needs; what hangs on the others goes to their parents
KEEP = """root spine05 spine04 spine03 spine02 spine01 neck01 neck02 neck03 head jaw tongue00 tongue01 tongue02 tongue03 eye.L eye.R
clavicle shoulder01 upperarm01 upperarm02 lowerarm01 lowerarm02 wrist metacarpal1 metacarpal2 metacarpal3 metacarpal4
finger1-1 finger1-2 finger1-3 finger2-1 finger2-2 finger2-3 finger3-1 finger3-2 finger3-3 finger4-1 finger4-2 finger4-3
finger5-1 finger5-2 finger5-3 pelvis upperleg01 upperleg02 lowerleg01 lowerleg02 foot toe1-1""".split()
keep = [b for b in rig if b in KEEP or b[:-2] in KEEP]


def kept(b):
    while b not in keep: b = rig[b]["parent"]
    return b


order, todo = [], list(keep)
while todo:
    for b in list(todo):
        p = rig[b]["parent"]
        p = kept(p) if p else None
        if p is None or p in order: order.append(b); todo.remove(b)
at = order.index
parent = {b: (at(kept(rig[b]["parent"])) if rig[b]["parent"] else -1) for b in order}
W = np.zeros((len(V), len(order)))
for b, pairs in weights.items():
    if b in rig:
        i = at(kept(b) if not b.startswith("toe") else "toe1-1" + b[-2:])
        for v, w in pairs: W[int(v), i] += w


# ---- surfaces
def catmull(P, Q, attrs):
    """One Catmull-Clark step on quads; attrs are carried along by plain averages."""
    E = {}; faces = len(Q); n = len(P)
    fp = P[Q].mean(1); edge = []; ef = []
    for f, q in enumerate(Q):
        for a, b in zip(q, np.roll(q, -1)):
            k = (min(a, b), max(a, b)); e = E.setdefault(k, len(edge))
            if e == len(edge): edge.append(k); ef.append([])
            ef[e].append(f)
    edge = np.array(edge); mid = P[edge].mean(1); ep = mid.copy(); border = np.array([len(x) != 2 for x in ef])
    pair = np.array([x if len(x) == 2 else [x[0], x[0]] for x in ef])
    ep[~border] = (mid[~border] * 2 + fp[pair[~border, 0]] + fp[pair[~border, 1]]) / 4
    val = np.zeros(n); F = np.zeros_like(P); R = np.zeros_like(P); cnt = np.zeros(n)
    for c in range(4): np.add.at(F, Q[:, c], fp); np.add.at(cnt, Q[:, c], 1)
    for c in range(2): np.add.at(R, edge[:, c], mid); np.add.at(val, edge[:, c], 1)
    used = cnt > 0; vp = P.copy(); m = val[used][:, None]
    vp[used] = (F[used] / cnt[used][:, None] + 2 * R[used] / m + (m - 3) * P[used]) / m
    be = edge[border]; bs = np.zeros_like(P); bc = np.zeros(n)
    for c in range(2): np.add.at(bs, be[:, c], P[be[:, 1 - c]]); np.add.at(bc, be[:, c], 1)
    on = bc == 2; vp[on] = 0.75 * P[on] + bs[on] / 8; vp[(bc > 0) & ~on] = P[(bc > 0) & ~on]
    out = [np.concatenate([a, a[Q].mean(1), a[edge].mean(1)]) for a in attrs]
    N = []
    for f, q in enumerate(Q):
        e = [n + faces + E[(min(a, b), max(a, b))] for a, b in zip(q, np.roll(q, -1))]
        for c in range(4): N.append([q[c], e[c], n + f, e[c - 1]])
    return np.concatenate([vp, fp, ep]), np.array(N), out


def compact(P, Q, attrs):
    used = np.unique(Q); new = np.full(len(P), -1); new[used] = np.arange(len(used))
    return P[used], new[Q], [a[used] for a in attrs]


def triangles(Q):
    return np.concatenate([Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]])


def clip(X, T, attrs, f):
    """Keeps the part of the surface where f >= 0, cutting the triangles on the line."""
    f = np.where(np.abs(f) < 1e-4, 1e-4, f); inside = f > 0; made = {}; new = []; out = []
    def cut(a, b):
        k = (min(a, b), max(a, b))
        if k not in made: made[k] = len(X) + len(new); new.append((k[0], k[1], f[k[0]] / (f[k[0]] - f[k[1]])))
        return made[k]
    n = inside[T].sum(1); out.extend(T[n == 3].tolist())
    for t in T[(n == 1) | (n == 2)]:
        lone = inside[t].sum() == 1; k = int(np.flatnonzero(inside[t] == lone)[0]); a, b, c = t[k], t[(k + 1) % 3], t[(k + 2) % 3]
        ab, ca = cut(a, b), cut(c, a)
        out += [[a, ab, ca]] if lone else [[ab, b, c], [ab, c, ca]]
    if new:
        i, j, u = (np.array(x) for x in zip(*new)); mix = lambda A: A[i] + (A[j] - A[i]) * u.reshape((-1,) + (1,) * (A.ndim - 1))
        X, attrs = np.concatenate([X, mix(X)]), [np.concatenate([A, mix(A)]) for A in attrs]
    return compact(X, np.array(out), attrs)


def normals(X, F):
    n = np.zeros_like(X); quad = F.shape[1] == 4
    fn = np.cross(X[F[:, 2]] - X[F[:, 0]], X[F[:, 3]] - X[F[:, 1]]) if quad else np.cross(X[F[:, 1]] - X[F[:, 0]], X[F[:, 2]] - X[F[:, 0]])
    for c in range(F.shape[1]): np.add.at(n, F[:, c], fn)
    return n / (np.linalg.norm(n, axis=1)[:, None] + 1e-9)


def drape(X, Q, puff, rounds, sag=None):
    """Lifts cloth off the skin and lets it forget the body's small shapes, but never sink into them."""
    ij = np.concatenate([Q[:, [k, (k + 1) % 4]] for k in range(4)]); ij = np.unique(np.concatenate([ij, ij[:, ::-1]]), axis=0)
    deg = np.bincount(ij[:, 0], minlength=len(X))[:, None]; n = normals(X, Q); Y = X + n * puff
    for _ in range(rounds):
        s = np.zeros_like(Y); np.add.at(s, ij[:, 0], Y[ij[:, 1]]); Y = 0.45 * Y + 0.55 * s / deg
        short = puff - ((Y - X) * n).sum(1); Y += n * np.clip(short, 0, None)[:, None]
    return Y


def tube(rings):
    """Quads between equal rings of points."""
    r, n = rings.shape[:2]; i, j = np.meshgrid(np.arange(r - 1), np.arange(n), indexing="ij"); i, j = i.ravel(), j.ravel(); k = (j + 1) % n
    return rings.reshape(-1, 3), np.stack([i * n + j, (i + 1) * n + j, (i + 1) * n + k, i * n + k], 1)


MORPHS = {"blinkL": ["eye-left-closure"], "blinkR": ["eye-right-closure"], "open": ["mouth-open"], "part": ["mouth-part-later"],
          "wide": ["mouth-retraction"], "smile": ["mouth-corner-puller"], "round": ["mouth-pursing"], "pout": ["mouth-protusion"],
          "brow": ["eyebrows-left-up", "eyebrows-right-up"], "worry": ["eyebrows-left-inner-up", "eyebrows-right-inner-up"]}
FAR = 9.0


# ---- weights: four bones a point tear cloth where the fourth and the fifth change places
MORE = 8
# these are turned by nothing and nobody, so the bone above moves their points exactly as they would
SAME = {"shoulder01": "clavicle", "pelvis": "root", "metacarpal1": "wrist", "metacarpal2": "wrist", "metacarpal3": "wrist", "metacarpal4": "wrist"}


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def bones_like(pattern):
    return [i for i, b in enumerate(order) if b.split(".")[0].rstrip("0123456789-") in pattern or b.split(".")[0] in pattern]


def merge(w, pairs):
    w = w.copy()
    for a, b in pairs.items(): w[:, at(b)] += w[:, at(a)]; w[:, at(a)] = 0
    return w


def spread(w, T, share, rounds):
    """Averages the weights of neighbouring points; `share` of each point, 0 to 1, takes part."""
    ij = np.concatenate([T[:, [k, (k + 1) % 3]] for k in range(3)]); ij = np.concatenate([ij, ij[:, ::-1]])
    A = coo_matrix((np.ones(len(ij)), (ij[:, 0], ij[:, 1])), shape=(len(w), len(w))).tocsr(); deg = np.asarray(A.sum(1)).ravel()
    A = diags(1 / np.maximum(deg, 1)) @ A; part = (0.5 * share * (deg > 0))[:, None]
    for _ in range(rounds): w = w * (1 - part) + (A @ w) * part
    return w


def smoothed(label, w, T):
    both = {f"{a}.{s}": f"{b}.{s}" if b != "root" else b for a, b in SAME.items() for s in "LR"}
    w = merge(w, both)
    if label == "shirt":
        # cloth stays where the chest is when the head turns
        w = merge(w, {b: "spine01" for b in ("neck01", "neck02", "neck03", "head", "jaw") if b in order})
        return spread(w, T, np.ones(len(w)), 40)
    if label == "skin":
        # only the trunk, the root of the neck and the shoulders: face, hands and forearms keep their own folds
        keep = w[:, bones_like({"head", "jaw", "tongue", "eye", "lowerarm", "wrist", "finger"})].sum(1)
        return spread(w, T, 1 - smooth(keep, 0.0, 0.3), 12)
    return w


def strongest(w, many):
    """The `many` strongest bones of every point as bytes adding up to 255. A bone fades out before another takes its place."""
    rank = np.argsort(-w, 1)[:, : many + 1]; tw = np.take_along_axis(w, rank, 1); tw = np.clip(tw[:, :many] - tw[:, many:], 0, None)
    tw /= tw.sum(1)[:, None] + 1e-12; q = np.round(tw * 255).astype(int); q[:, 0] += 255 - q.sum(1)
    return np.where(q > 0, rank[:, :many], 0), q


# ---- shapes of the mouth that MakeHuman has no unit for, worked out on the finished skin (metres)
def mouth_shapes(X, T, w, lip):
    """The lip line of the resting face and the shapes `closed`, `puff`, `corners` and `buzz`."""
    jaw = w[:, at("jaw")]; marked = X[lip > 0.5]; y0 = marked[:, 1].mean(); front = marked[:, 2].max(); corner = np.abs(marked[:, 0]).max() - 0.001
    near = (np.abs(X[:, 1] - y0) < 0.014) & (X[:, 2] > front - 0.035)
    xs = np.linspace(0, corner, 12); line = []
    for x in xs:
        col = near & (np.abs(np.abs(X[:, 0]) - x) < 0.0018)
        line.append((X[col & (jaw < 0.3), 1].min() + X[col & (jaw >= 0.3), 1].max()) / 2)
    fit = np.polyfit(xs, line, 4); slit = lambda x: np.polyval(fit, np.minimum(np.abs(x), corner))
    x, y, z = X[:, 0], X[:, 1], X[:, 2]; off = y - slit(x); upper = jaw < 0.3
    def point(px):
        sel = near & (np.abs(x - px) < 0.002) & (np.abs(off) < 0.0025); return [float(px), float(slit(px)), float(z[sel].max())]
    mouth = {"center": point(0.0), "L": point(corner), "R": point(-corner)}
    n = normals(X, T)
    bell = lambda c, a, b, d: np.exp(-(((np.abs(x) - c[0]) / a) ** 2) - ((y - c[1]) / b) ** 2 - ((z - c[2]) / d) ** 2)

    # closed: both edges travel to the line and a little past each other
    weight = near * (1 - smooth(np.abs(off), 0.0012, 0.0075)) * (1 - smooth(np.abs(x), corner - 0.0012, corner + 0.0022)) * smooth(z, front - 0.03, front - 0.022)
    goal = np.where(upper, np.maximum(y - 0.0017 * weight, np.minimum(y, slit(x) - 0.00035)), np.minimum(y + 0.0017 * weight, np.maximum(y, slit(x) + 0.00015)))
    closed = np.zeros_like(X); closed[:, 1] = (goal - y) * smooth(weight, 0.0, 0.25)
    # puff: both cheeks swell behind corners that hold
    zc = mouth["L"][2]
    lipfree = smooth(np.hypot(x / 1.6, off), 0.009, 0.017) * smooth(z, front - 0.085, front - 0.07)
    puff = n * ((0.0095 * bell((0.043, y0 - 0.001, zc - 0.022), 0.017, 0.021, 0.034) - 0.0015 * bell((corner + 0.002, y0 - 0.001, zc - 0.004), 0.005, 0.0065, 0.014)) * lipfree)[:, None]
    # corners: drawn in and held, a dimple with a small swelling beside it. Both lips and the skin inside them go one way (`out`, from an
    # axis inside the mouth) and not each along its own normal, or the mouth would open there
    c = (corner, slit(corner), zc)
    out = (X - [0, 0, zc - 0.04]) * [1, 0, 1]; out /= np.linalg.norm(out, axis=1)[:, None] + 1e-9
    corners = out * (-0.0020 * bell(c, 0.007, 0.0075, 0.013) + 0.0012 * bell((corner + 0.0085, c[1], zc - 0.006), 0.0045, 0.008, 0.012))[:, None]
    corners[:, 0] += -np.sign(x) * 0.0009 * bell(c, 0.008, 0.008, 0.012); corners *= smooth(z, front - 0.05, front - 0.035)[:, None]
    # buzz: upper and lower lip come forward, most in the middle; wide and soft, or its edge shows as a crease under the nose
    buzz = np.zeros_like(X); buzz[:, 2] = 0.0017 * np.exp(-((x / (0.62 * corner)) ** 2) - (off / 0.0075) ** 2) * smooth(z, front - 0.03, front - 0.014)
    return mouth, {"closed": closed, "puff": puff, "corners": corners, "buzz": buzz}


def build(who, gender, height, outfit):
    P = V + target(f"t/universal-{gender}-young-averagemuscle-averageweight.target.gz") + 0.7 * target(f"t/{gender}-ideal.target.gz")
    for e in ("caucasian", "asian"): P = P + 0.5 * target(f"{e}-{gender}-young.target.gz")

    def where(e):
        s = e["strategy"]
        return P[np.unique(groups[e["cube_name"]])].mean(0) if s == "CUBE" else P[e["vertex_indices"]].mean(0) if s == "MEAN" else P[e["vertex_index"]]

    heads = np.array([where(rig[b]["head"]) for b in order]); tails = np.array([where(rig[b]["tail"]) for b in order])
    J = lambda b: heads[at(b)]
    whole = groups["body"]; bodyP = P[np.unique(whole)]; low, top = bodyP[:, 1].min(), bodyP[:, 1].max(); scale = height / (top - low)
    cm = 0.01 / scale; place = lambda X: (X - [0, low, 0]) * scale

    morphs = {k: 0.5 * sum(target(f"t/{e}-{u}.target.gz") for u in us for e in ("caucasian", "asian")) for k, us in MORPHS.items()}
    # breathing: the ribs swing up and out, the belly follows a little
    chest = W[:, [at(b) for b in ("spine01", "spine02", "spine03")]].sum(1)[:, None]; belly = W[:, at("spine04")][:, None]
    mid = J("spine02"); out = P - mid; out[:, 1] = 0; out /= np.linalg.norm(out, axis=1)[:, None] + 1e-6
    morphs["breath"] = (out * [0.55, 0, 1.0] * 0.16 + [0, 0.05, 0]) * chest * (P[:, 2:3] > mid[2] - 0.4) + out * [0.2, 0, 0.8] * 0.09 * belly

    # ---- where cloth ends, as distances along the surface in the mesh's own units: positive is cloth
    def limb(X, a, b, cut, radius):
        """Cloth down to `cut` of the way from joint a to joint b, on both sides; what is farther than `radius` from the limb is not concerned."""
        f = np.full(len(X), FAR)
        for s in "LR":
            A, d = J(f"{a}.{s}"), J(f"{b}.{s}") - J(f"{a}.{s}"); n = np.linalg.norm(d); d = d / n; r = X - A; t = r @ d; off = np.linalg.norm(r - t[:, None] * d, axis=1)
            f = np.minimum(f, np.maximum(cut * n - t, (off - radius) * 1.5))
        return f

    neck = J("neck01") + [0, -0.06, 0.13 if gender == "female" else 0.17]
    # fields take the points and the weights they carry: the arm below the elbow, or the hand, never counts as body
    far_arm = [at(f"{b}.{s}") for s in "LR" for b in ("wrist", *(f"metacarpal{k}" for k in range(1, 5)), *(f"finger{i}-{k}" for i in range(1, 6) for k in (1, 2, 3)), *(() if outfit == "long" else ("lowerarm01", "lowerarm02")))]
    arms = sorted({*far_arm, *(at(f"{b}.{s}") for s in "LR" for b in ("upperarm01", "upperarm02", "lowerarm01", "lowerarm02"))})
    bare = lambda w: (0.5 - w[:, far_arm].sum(1)) * 2; trunk = lambda w: (0.4 - w[:, arms].sum(1)) * 4
    collar = lambda X, r: np.minimum(np.linalg.norm((X - neck) * [0.8, 1, 1], axis=1) - r, neck[1] + 0.3 - X[:, 1])
    # The helper cloth ends in a ring about the neck, higher at the nape than in front. A cut that crosses the ring comes out torn, so a
    # neckline is the ring made wider: an ellipsoid about its middle, leaning as it leans.
    q = groups["helper-tights"]; ring, faces = np.unique(np.sort(np.concatenate([q[:, [k, (k + 1) % 4]] for k in range(4)]), 1), axis=0, return_counts=True)
    ring = P[np.unique(ring[faces == 1])]; ring = ring[(np.abs(ring - J("neck01")) < [2, 1, 2]).all(1)]
    tilt, level = np.polyfit(ring[:, 2], ring[:, 1], 1); z = (ring[:, 2].min() + ring[:, 2].max()) / 2; middle = np.array([0, level + tilt * z, z])
    ahead = np.array([0, tilt, 1]) / np.hypot(tilt, 1); upward = np.array([0, 1, -tilt]) / np.hypot(tilt, 1); half = np.abs((ring - middle) @ ahead).max()
    def neckline(X, more, nape):
        """Outside the ring made wider by `more`, at the back by `nape`; the cloth stands 0.075 off the body, so less than 0.12 tears."""
        d = X - middle; wide = np.abs(ring[:, 0]).max() + more; z = d @ ahead; up = d @ upward
        return np.minimum((np.sqrt((d[:, 0] / wide) ** 2 + (z / (half + np.where(z > 0, more, nape))) ** 2 + (up / wide) ** 2) - 1) * wide, 0.3 - up)
    hip_y = J("upperleg01.L")[1]; arm_r = 0.80 if gender == "male" else 0.70
    if outfit == "gown":
        waist = J("spine04")[1] + 0.1
        shirt_f = lambda X, w: np.minimum.reduce([bare(w), collar(X, 1.02), limb(X, "upperarm01", "lowerarm01", 0.03, arm_r), X[:, 1] - (waist - 0.25)])
        lower_f = lambda X, w: np.minimum(waist - X[:, 1], trunk(w))
    else:
        sleeve = (("upperarm01", "lowerarm01", 0.62, arm_r),) if outfit == "tee" else (("lowerarm01", "wrist", 0.88, 0.62),)
        collar_f = lambda X: neckline(X, *((0.26, 0.17) if gender == "male" else (0.19, 0.15)))
        shirt_f = lambda X, w: np.minimum.reduce([bare(w), collar_f(X), *(limb(X, *s) for s in sleeve), X[:, 1] - (hip_y - 0.10)])
        lower_f = lambda X, w: np.minimum.reduce([trunk(w), hip_y + 0.45 - X[:, 1], np.where(X[:, 1] < J("lowerleg01.L")[1], limb(X, "lowerleg01", "foot", 0.84, 9), FAR)])
    # skin goes on under the cloth for 2.2 cm, and for 5 cm about the neck, so that an app can still cut a deeper neckline
    covered = lambda X, w: np.maximum(shirt_f(X, w), lower_f(X, w) if outfit != "gown" else np.minimum(lower_f(X, w), X[:, 1] - J("foot.L")[1] - 1.2))
    skin_f = lambda X, w: np.maximum(2.2 * cm - covered(X, w), -FAR if outfit == "gown" else 5 * cm - collar_f(X))

    # ---- hair: the scalp lifted off the head; the line runs from the forehead over the ears to the nape
    eye = P[np.unique(groups["joint-l-eye"])].mean(0); skull = top - eye[1]; deep = eye[2] - J("head")[2]
    side = bodyP[(np.abs(bodyP[:, 1] - eye[1]) < 0.35 * skull) & (bodyP[:, 0] > 0)]; ear = side[np.argsort(-side[:, 0])[:30]].mean(0)
    back = [-0.6, -0.2, 0.25, 0.7, 1.0, 1.35, 1.7, 2.1, 2.7]
    line = PchipInterpolator(back, [0.50, 0.49, 0.45, 0.32, 0.12, -0.05, -0.30, -0.52, -0.80] if gender == "male" else [0.56, 0.55, 0.49, 0.33, 0.10, 0.0, -0.20, -0.42, -0.62])
    def hair_f(X):
        b = np.clip((eye[2] - X[:, 2]) / deep, back[0], back[-1]); e = (np.abs(X) * [1, 0, 0] + X * [0, 1, 1] - ear) * [0.9, 0.82, 1.0]
        x = np.abs(X[:, 0]); front = np.clip(1 - b / 0.6, 0, 1)  # his line steps back at the temples, hers dips in the middle
        peak = 0.09 * np.exp(-(((x - 0.52) / 0.16) ** 2)) if gender == "male" else -0.035 * np.exp(-((x / 0.2) ** 2)) + 0.03 * np.exp(-(((x - 0.36) / 0.2) ** 2))
        return np.minimum.reduce([X[:, 1] - eye[1] - (line(b) + peak * front) * skull, (np.linalg.norm(e, axis=1) - 0.40 * skull), 1.6 - np.abs(X[:, 0])])

    lips = np.linalg.norm(morphs["pout"], axis=1); lips /= lips.max()
    attrs = [W, *morphs.values(), lips[:, None]]
    region = lambda Q, f, margin: Q[(f[Q] > -margin).any(1)]
    parts = []

    def add(label, X, T, A, edge=None):
        """`edge` is the distance to the hem in centimetres; the glass draws the fold there."""
        parts.append((label, X, T, A, np.full(len(X), FAR) if edge is None else edge))

    X, q, A = compact(P, region(whole, skin_f(P, W), 0.4), attrs); X, q, A = catmull(X, q, A); add("skin", *clip(X, triangles(q), A, skin_f(X, A[0])))
    tights = groups["helper-tights"]
    turns = 192; a = np.arange(turns) / turns * 2 * np.pi; dirs = np.stack([np.sin(a), np.cos(a)], 1); lean = np.cos(a[:, None] - a[None])
    def outline(X, w, y, c):
        """How far a taut band around the trunk stands from the middle at height y, for every direction."""
        sel = (np.abs(X[:, 1] - y) < 0.24) & (w[:, arms].sum(1) < 0.35)
        if sel.sum() < 6: return None
        reach = (dirs @ (X[sel][:, [0, 2]] - c[[0, 2]]).T).max(1); return np.where(lean > 0.2, reach[None] / np.maximum(lean, 0.2), FAR * 9).min(1)
    def garment(label, f, puff, rounds, times=2, hang=None):
        X, q, A = compact(P, region(tights, f(P, W), 0.9), attrs); X = drape(X, q, puff, rounds)
        if hang:  # from the chest down the cloth spans the hollows instead of following them
            y0, y1 = hang; ys = np.linspace(y0, y1 - 0.8, 24); c = np.array([0, 0, X[np.abs(X[:, 1] - y1) < 0.3, 2].mean()]); band = []
            for y in ys: o = outline(X, A[0], y, c); band.append(band[-1] if o is None else o if not band else np.maximum(o, band[-1] * 0.985))
            d = X - c; r = np.hypot(d[:, 0], d[:, 2]); u = np.arctan2(d[:, 0], d[:, 2]) / (2 * np.pi) * turns % turns; row = np.clip((y0 - X[:, 1]) / (y0 - ys[-1]), 0, 1) * 23; i, k = np.minimum(row.astype(int), 22), u.astype(int) % turns; B = np.array(band); v, z = row - i, u - np.floor(u)
            want = (B[i, k] * (1 - z) + B[i, (k + 1) % turns] * z) * (1 - v) + (B[i + 1, k] * (1 - z) + B[i + 1, (k + 1) % turns] * z) * v
            t = np.clip((y0 - X[:, 1]) / (0.7 * (y0 - y1)), 0, 1); t = t * t * (3 - 2 * t) * np.clip(trunk(A[0]), 0, 1); X = X + (d * [1, 0, 1]) * (np.maximum(want / r, 1) - 1)[:, None] * t[:, None]
        for _ in range(times): X, q, A = catmull(X, q, A)
        X, T, A = clip(X, triangles(q), A, f(X, A[0])); add(label, X, T, A, f(X, A[0]) / cm)
    if outfit == "gown": garment("shirt", shirt_f, 0.035, 5)
    else:
        garment("trousers", lower_f, 0.05, 8)
        # a shirt hangs from the chest: from the waist down it stands farther off
        garment("shirt", shirt_f, 0.075, 14, hang=(J("spine02")[1] + 0.6, hip_y - 0.10))
    if outfit == "gown":
        X, q, A = compact(P, tights, attrs); X = drape(X, q, 0.05, 6)
        c = np.array([0, 0, X[np.abs(X[:, 1] - waist) < 0.3, 2].mean()]); ys = np.concatenate([np.linspace(waist + 0.12, hip_y - 0.6, 22), np.linspace(hip_y - 0.8, low + 0.32, 40)]); rings = []; full = np.zeros(turns)
        for y in ys:  # the outline of the body at this height, never narrower than above, wider toward the hem
            o = outline(X, A[0], y, c); k = np.fft.rfft(full if o is None else o); k[9:] = 0; reach = np.fft.irfft(k, turns); d = np.clip((hip_y + 0.4 - y) / (hip_y + 0.4 - low), 0, 1)
            full = np.maximum(reach, full * (0.86 if y > hip_y else 1.0)); fold = np.sin(a * 13 + 1.1 * np.sin(a * 3)) * 0.65 + np.sin(a * 22 + 2 * np.sin(a * 2 + 1)) * 0.35
            r = (full + 0.02) * (1 + 0.62 * d ** 1.5) + fold * (0.012 + 0.26 * d ** 1.2) * np.clip((waist - y) / 1.2, 0, 1); rings.append(np.stack([np.sin(a) * r, np.full(turns, y), np.cos(a) * r], 1) + [c[0], 0, c[2]])
        X, q = tube(np.array(rings)); B = np.zeros((len(X), len(order))); d = np.clip((hip_y - X[:, 1]) / (hip_y - low), 0, 1); up = np.clip((X[:, 1] - hip_y - 0.2) / (waist - hip_y), 0, 1); B[:, at("spine04")] = 0.5 * up; B[:, at("root")] = 1 - 0.5 * up
        for s, sign in (("L", 1), ("R", -1)): B[:, at(f"upperleg01.{s}")] = 0.22 * d * np.clip(X[:, 0] * sign, 0, 1)
        B /= B.sum(1)[:, None]; add("skirt", X, triangles(q), [B] + [np.zeros((len(X),) + m.shape[1:]) for m in attrs[1:]], (X[:, 1] - low - 0.32) / cm)
    for label, name in (("teethUpper", "helper-upper-teeth"), ("teethLower", "helper-lower-teeth"), ("tongue", "helper-tongue")):
        X, q, A = compact(P, groups[name], attrs); X, q, A = catmull(X, q, A)
        if label == "tongue": lo_, hi_ = X.min(0), X.max(0); X = np.stack([X[:, 0] * 0.92, lo_[1] - 0.03 + (X[:, 1] - lo_[1]) * 0.62, lo_[2] + (X[:, 2] - lo_[2]) * 0.93], 1)  # lies low, so that the open mouth has room
        if label == "teethUpper": X[:, 1] -= 0.022
        add(label, X, triangles(q), A)
    X, q, A = compact(P, np.concatenate([groups[k] for k in ("helper-l-eye", "helper-r-eye")]), attrs); X, q, A = catmull(X, q, A); add("eyes", X, triangles(q), A)
    X, q, A = compact(P, np.concatenate([groups[k] for k in ("helper-l-eyelashes-2", "helper-r-eyelashes-2")]), attrs); add("lashes", X, triangles(q), A)
    X, q, A = compact(P, region(whole, hair_f(P), 0.3), attrs); X, q, A = catmull(X, q, A); X, T, A = clip(X, triangles(q), A, hair_f(X)); f = hair_f(X); n = normals(X, T); s = np.clip(f / 0.7, 0, 1); s = s * s * (3 - 2 * s)
    X = X + n * (0.006 + (0.17 if gender == "male" else 0.16) * s)[:, None]; X[:, 1] += (0.07 if gender == "male" else 0.05) * s * np.clip((X[:, 1] - eye[1]) / (top - eye[1]), 0, 1)
    if gender == "female":  # a knot high at the back of the head, seen from the front too
        size = np.array([0.46, 0.40, 0.44]); crown = X[(np.abs(X[:, 0]) < 0.12) & (X[:, 2] < J("head")[2] - 0.35)]; crown = crown[np.argmax(crown[:, 1] - 0.9 * crown[:, 2])]; y = crown[1] + 0.62 * size[1]; z = crown[2] - 0.30 * size[2]; u, v = np.arange(32) / 32 * 2 * np.pi, np.linspace(0.05, np.pi - 0.05, 18)
        swirl = 1 + 0.045 * np.sin(4 * u[None] + 5 * v[:, None]); B = np.stack([np.sin(v)[:, None] * np.cos(u)[None] * swirl, np.sin(v)[:, None] * np.sin(u)[None] * swirl, np.cos(v)[:, None] * np.ones_like(u)[None]], -1) @ np.array([[1, 0, 0], [0, 0.77, 0.64], [0, -0.64, 0.77]]) * size + [0, y, z]
        BX, bq = tube(B); T = np.concatenate([T, triangles(bq) + len(X)]); X = np.concatenate([X, BX]); A = [np.concatenate([m, np.zeros((len(BX),) + m.shape[1:])]) for m in A]
    add("hair", X, T, A)

    # ---- the file
    pos, idx, skin, marks, ranges, base = [], [], [], [], [], 0; mor = {k: [] for k in (*morphs, "closed", "puff", "corners", "buzz")}; mouth = None
    stiff = {"teethUpper": "head", "hair": "head", "teethLower": "jaw"}
    for label, X, T, A, edge in parts:
        ranges.append({"name": label, "start": int(sum(i.size for i in idx)), "count": int(T.size), "vertices": [base, base + len(X)]}); idx.append(T); w = A[0]
        if label == "eyes": left = X[:, 0] > 0; w = np.zeros_like(w); w[left, at("eye.L")] = 1; w[~left, at("eye.R")] = 1
        if label in stiff: w = np.zeros_like(w); w[:, at(stiff[label])] = 1
        still = label in ("eyes", "teethUpper", "teethLower", "hair", "trousers", "skirt")
        for k, d in zip(morphs, A[1:-1]): mor[k].append(d * scale * (0 if still or (label == "shirt" and k != "breath") else 1))
        mine = {}
        if label == "skin": mouth, mine = mouth_shapes(place(X), T, w, A[-1][:, 0])
        for k in ("closed", "puff", "corners", "buzz"): mor[k].append(mine.get(k, np.zeros_like(X)))
        w = smoothed(label, w, T)
        pos.append(place(X)); skin.append(w); marks.append(np.stack([A[-1][:, 0] * (label == "skin"), np.clip(1 - edge / 1.7, 0, 1)], 1)); base += len(X)
    pos = np.concatenate(pos); lo, hi = pos.min(0), pos.max(0); T = np.concatenate(idx); w = np.concatenate(skin)
    # eight bones for skin and cloth, four for what is rigid or nearly so
    soft = np.zeros(len(pos), bool)
    for r in ranges:
        if r["name"] in ("skin", "shirt"): soft[slice(*r["vertices"])] = True
    four, q4 = strongest(w, 4); eight, q8 = strongest(w[soft], MORE); four[soft], q4[soft] = eight[:, :4], q8[:, :4]
    on8 = q8[:, 4:].sum(1) > 0; more = np.flatnonzero(soft)[on8]
    bufs = [("position", np.round((pos - lo) / (hi - lo) * 65535).astype("<u2")), ("index", T.astype("<u2" if max(b - a for a, b in (r["vertices"] for r in ranges)) < 65536 else "<u4")),
            ("skinIndex", four.astype("u1")), ("skinWeight", q4.astype("u1")),
            ("moreVertex", more.astype("<u4")), ("moreIndex", eight[on8, 4:].astype("u1")), ("moreWeight", q8[on8, 4:].astype("u1")), ("marks", np.round(np.concatenate(marks) * 255).astype("u1"))]
    info = []
    for k in mor:
        d = np.concatenate(mor[k]); on = np.flatnonzero(np.linalg.norm(d, axis=1) > 3e-5); m = np.abs(d[on]).max(); info.append({"name": k, "count": int(len(on)), "scale": float(m / 32767)})
        bufs += [(f"morph.{k}.index", on.astype("<u4")), (f"morph.{k}.delta", np.round(d[on] / m * 32767).astype("<i2"))]
    head = {"source": "MakeHuman base mesh, targets, rig and weights (mpfb2), CC0 1.0", "box": [lo.tolist(), hi.tolist()], "mouth": {k: np.round(v, 5).tolist() for k, v in mouth.items()}, "parts": ranges, "morphs": info, "buffers": [],
            "bones": [{"name": b, "parent": parent[b], "head": place(heads[i]).round(5).tolist(), "tail": place(tails[i]).round(5).tolist()} for i, b in enumerate(order)]}
    blob = b""
    for k, a in bufs: head["buffers"].append({"name": k, "type": a.dtype.str[1:], "shape": list(a.shape), "offset": len(blob)}); blob += a.tobytes(); blob += b"\0" * (-len(blob) % 4)
    j = json.dumps(head, separators=(",", ":")).encode(); j += b" " * (-len(j) % 4)
    OUT.mkdir(exist_ok=True); (OUT / f"{who}.bin").write_bytes(struct.pack("<I", len(j)) + j + blob)
    print(who, len(pos), "vertices", len(T), "triangles", round((4 + len(j) + len(blob)) / 1e6, 2), "MB", {r["name"]: r["count"] // 3 for r in ranges})


PEOPLE = {"man": ("male", 1.79, "tee"), "woman": ("female", 1.68, "tee"), "man-stage": ("male", 1.79, "long"), "woman-stage": ("female", 1.68, "gown")}
for name in sys.argv[2:] or PEOPLE: build(name, *PEOPLE[name])
