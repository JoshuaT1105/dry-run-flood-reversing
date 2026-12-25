"""Step 7. PNG previews, drawn from the files in out/ exactly as shipped."""
import gzip
import json

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import ListedColormap

from common import *

COL = {0: "#ffffff", 1: "#2b6cb0", 2: "#3b3b3b", 3: "#8a8a8a", 4: "#a9a29a", 5: "#cdbfa8", 6: "#b9d59a", 7: "#e3d78f", 8: "#5f8f56",
       9: "#a3b46c", 10: "#d8c4a0", 11: "#7fb5ac", 12: "#6d5a52", 13: "#3f8fd2"}


def layer(man, res, name):
    v = man["grids"][str(res)]["layers"][name]
    raw = (OUT / v["file"]).read_bytes()
    a = np.frombuffer(gzip.decompress(raw) if v["gzip"] else raw, dtype=v["dtype"]).reshape(v["shape"])
    if "decode" in v:
        a = a * v["decode"]["scale"] + v["decode"]["offset"]
    return a


def hillshade(z, res, zf=1.5):
    gy, gx = np.gradient(z, res)
    s = np.arctan(zf * np.hypot(gx, gy))
    asp = np.arctan2(-gx, gy)
    return np.clip(np.sin(0.75) * np.cos(s) + np.cos(0.75) * np.sin(s) * np.cos(np.radians(315) - asp), 0, 1)


def draw(man, res, box, path, width=1500, labels=True, zoom=False):
    x0, y0, x1, y1 = box
    d = man["domain"]
    r0, r1 = int((d["ymax"] - y1) / res), int((d["ymax"] - y0) / res)
    c0, c1 = int((x0 - d["xmin"]) / res), int((x1 - d["xmin"]) / res)
    s = (slice(r0, r1), slice(c0, c1))
    z, sfc, pas, shed, wat = (layer(man, res, k)[s] for k in ("z16", "surface", "passage", "watershed", "water"))
    fig = plt.figure(figsize=(width / 100, width / 100 * (y1 - y0) / (x1 - x0)), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    e = (x0, x1, y0, y1)
    ax.imshow(sfc, extent=e, cmap=ListedColormap([COL[k] for k in range(14)]), vmin=-0.5, vmax=13.5, interpolation="nearest")
    ax.imshow(hillshade(z, res), extent=e, cmap="gray", alpha=0.45, vmin=0.1, vmax=1, interpolation="nearest")
    p = np.ma.masked_equal(pas, 0)
    ax.imshow(p, extent=e, cmap=ListedColormap(["#ff7a00", "#e0007a"]), vmin=0.5, vmax=2.5, interpolation="nearest")
    ax.contour(np.linspace(x0 + res / 2, x1 - res / 2, shed.shape[1]), np.linspace(y1 - res / 2, y0 + res / 2, shed.shape[0]), shed, levels=[0.5], colors="#c00000", linewidths=2.2)
    if zoom:
        ax.contour(np.linspace(x0 + res / 2, x1 - res / 2, z.shape[1]), np.linspace(y1 - res / 2, y0 + res / 2, z.shape[0]), z, levels=np.arange(30, 170, 1), colors="k", linewidths=0.35, alpha=0.6)
        for b in man_b["buildings"]:
            q = np.array(b["ring"]).reshape(-1, 2) / 10 + [d["xmin"], d["ymin"]]
            ax.plot(*np.vstack([q, q[:1]]).T, color="#c00000" if b.get("status") else "k", lw=2 if b.get("status") else 0.7)
    ax.set_xlim(x0, x1), ax.set_ylim(y0, y1), ax.axis("off")
    ax.plot([x0 + (x1 - x0) * 0.04, x0 + (x1 - x0) * 0.04 + (100 if zoom else 500)], [y0 + (y1 - y0) * 0.03] * 2, "k", lw=5)
    ax.text(x0 + (x1 - x0) * 0.04, y0 + (y1 - y0) * 0.036, "100 m" if zoom else "500 m", fontsize=14, weight="bold")
    fig.savefig(path)
    plt.close(fig)


def channel(path):
    runs = {r["stream"]: r["stations"] for r in json.loads((RAW / "work" / "main_channel.json").read_text())}
    st = runs["Tiber Hudson River"]
    s = np.array([v["s"] for v in st])
    fig, ax = plt.subplots(figsize=(13, 5), dpi=100)
    ax.plot(s, [v["dem"] for v in st], color="#8a5a2b", lw=2, label="lowest 1 m DEM ground within 3 m of the stream line")
    ax.plot(s, [v["bed"] for v in st], color="#1f6fb5", lw=2.5, label="stream bed used (lowest lidar returns, gaps interpolated)")
    m = [v["measured"] for v in st]
    ax.plot(s[m], np.array([v["bed"] for v in st])[m], ".", color="#1f6fb5", ms=6)
    for key, c, lab in (("tunnel", "#ff7a00", "mapped culvert"), ("building", "#e0007a", "building above")):
        f = np.array([bool(v[key]) for v in st])
        ax.fill_between(s, 33.5, 34.2 if key == "tunnel" else 33.9, where=f, color=c, label=lab, step="mid")
    ax.set_xlabel("metres along the stream, from the Hudson-Tiber confluence to the Patapsco")
    ax.set_ylabel("elevation, m NAVD88")
    ax.set_title("The stream below lower Main Street, Ellicott City (lidar of 3 December 2018)", loc="left")
    ax.grid(alpha=0.25), ax.legend(frameon=False), ax.set_ylim(33.5, 54)
    for k in ("top", "right"):
        ax.spines[k].set_visible(False)
    fig.tight_layout()
    fig.savefig(path)


if __name__ == "__main__":
    man = json.loads((OUT / "manifest.json").read_text())
    man_b = json.loads((OUT / "buildings.json").read_text())
    P = OUT / "preview"
    P.mkdir(exist_ok=True)
    draw(man, 4, DOMAIN, P / "domain_4m.png", 1300)
    draw(man, 2, (344500, 4347760, 345300, 4348260), P / "main_street_2m.png", 1800, zoom=True)
    draw(man, 4, (344500, 4347760, 345300, 4348260), P / "main_street_4m.png", 1200, zoom=True)
    draw(man, 8, (344504, 4347760, 345304, 4348264), P / "main_street_8m.png", 1200, zoom=True)
    draw(man, 2, (342640, 4348200, 343640, 4349700), P / "interchange_2m.png", 1100, zoom=True)
    channel(P / "main_street_channel_profile.png")
