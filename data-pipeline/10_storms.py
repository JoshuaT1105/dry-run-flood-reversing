"""Step 10. Rain for the model: pattern and timing from radar, amounts from the rain gauge.

1. The radar rain rate is multiplied, window by window, so that the rate at the gauge adds up to
   what the gauge measured in every published window. The same factor is used everywhere.
2. That field (minutes x cells) is split into two maps with one rate each,
       rain(x, t) = a(t) A(x) + b(t) B(x),
   by non-negative matrix factorisation, because the flood solver can then hold the whole storm in
   two numbers per step. The share of the field this keeps is printed and stored.
Output: out/storms.json"""
import json
from datetime import datetime

import numpy as np

from common import OUT

IN = 25.4
# Gauge windows in minutes of local time after midnight, inches. Each list is processed innermost
# first; the part of a window not covered by earlier ones gets one factor of its own.
GAUGE = {
    # NWS table of maximum rainfall by duration, gauge ELYM2, as published by WTOP
    "2016": dict(day=datetime(2016, 7, 30), start=18 * 60 + 40, minutes=170, windows=[
        (1190, 1195, 0.80), (1190, 1200, 1.44), (1186, 1201, 2.04), (1184, 1204, 2.48), (1176, 1206, 3.16),
        (1170, 1230, 4.56), (1140, 1230, 5.52), (1125, 1245, 5.92), (1120, 1290, 6.50)]),
    # NWS review as summarised by WTOP, and USGS Fact Sheet 2021-3025 for the total
    "2018": dict(day=datetime(2018, 5, 27), start=15 * 60 + 5, minutes=195, windows=[
        (966, 981, 1.44), (920, 980, 2.68), (1020, 1080, 2.84), (915, 1095, 6.56)]),
}


def factorise(V, rng, iters=4000):
    W, H = rng.random((V.shape[0], 2)) + 0.1, rng.random((2, V.shape[1])) + 0.5
    for _ in range(iters):
        H *= (W.T @ V) / (W.T @ W @ H + 1e-9)
        W *= (V @ H.T) / (W @ H @ H.T + 1e-9)
    return W, H


def main():
    radar = json.loads((OUT / "radar.json").read_text())
    out = dict(note="rain(x, t) = a(t) A(x) + b(t) B(x), mm/h; A and B on the grid of radar.json, row 0 = south; a, b per minute",
               x=radar["x"], y=radar["y"], storms={})
    for name, g in GAUGE.items():
        s = radar["storms"][name]
        t = np.array([(datetime.fromisoformat(v) - g["day"]).total_seconds() / 60 - 240 for v in s["times_utc"]])
        m = np.arange(g["start"], g["start"] + g["minutes"])
        at = lambda y: np.interp(m + 0.5, t, y, left=0, right=0)
        gauge = at(s["gauge"])
        cells = np.array(s["rate"])
        field = np.stack([at(cells[:, k]) for k in range(cells.shape[1])], 1)
        factor, done = np.full(len(m), np.nan), np.zeros(len(m), bool)
        for a, b, inches in g["windows"]:
            inside = (m >= a) & (m < b)
            new = inside & ~done
            have = (gauge * np.nan_to_num(factor))[inside & done].sum() / 60
            factor[new] = max(inches * IN - have, 0) / max(gauge[new].sum() / 60, 1e-6)
            done |= inside
        factor = np.nan_to_num(factor)
        field *= factor[:, None]
        gauge = gauge * factor
        W, H = factorise(field, np.random.default_rng(1))
        # scale each map to average 1, order by time, and restore each cell's storm total
        k = H.mean(1)
        W, H = W * k, H / k[:, None]
        order = np.argsort((W * m[:, None]).sum(0) / W.sum(0))
        W, H = W[:, order], H[order]
        fit = W @ H
        H *= field.sum(0) / fit.sum(0)
        fit = W @ H
        kept = 1 - ((field - fit) ** 2).sum() / (field ** 2).sum()
        total = field.sum(0) / 60
        out["storms"][name] = dict(
            start_minute=int(g["start"]), minutes=int(g["minutes"]), kept=round(float(kept), 3),
            gauge_mm=round(float(gauge.sum() / 60), 1), mean_mm=round(float(total.mean()), 1),
            a=W[:, 0].round(2).tolist(), b=W[:, 1].round(2).tolist(), A=H[0].round(3).tolist(), B=H[1].round(3).tolist(),
            gauge_rate=gauge.round(1).tolist(), factors=[round(float(v), 2) for v in sorted(set(factor.round(3)))])
        print(name, "kept", round(kept, 3), "gauge", gauge.sum().round(0) / 60, "mm; factors", out["storms"][name]["factors"])
        print("  5-min gauge rates", gauge[: len(gauge) // 5 * 5].reshape(-1, 5).mean(1).round(0).astype(int).tolist())
        best = max(gauge[i:i + 30].sum() / 60 for i in range(len(gauge) - 30))
        print("  largest 30 min at the gauge", round(best / IN, 2), "in")
        print((total.reshape(len(radar["y"]), -1)[::-1]).round(0).astype(int))
    (OUT / "storms.json").write_text(json.dumps(out))


if __name__ == "__main__":
    main()
