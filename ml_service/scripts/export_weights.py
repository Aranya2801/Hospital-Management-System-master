"""Write the shipped logistic regression as plain JSON for the browser demo.

    python scripts/export_weights.py

Trains the same model as train.py, folds the StandardScaler into the
coefficients and writes frontend/src/demo/noshow-weights.json. The static demo
on GitHub Pages has no Python service, so it scores bookings with these weights
(frontend/src/demo/risk.js repeats encode() from medcore_ml/features.py).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from medcore_ml.features import TARGET, encode  # noqa: E402
from medcore_ml.model import make_models  # noqa: E402
from medcore_ml.synth import generate  # noqa: E402

DEFAULT_OUT = ROOT.parent / "frontend" / "src" / "demo" / "noshow-weights.json"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=80_000)
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    args = ap.parse_args(argv)

    df = generate(args.n, seed=42)
    X = encode(df)
    model = make_models()["logreg"]
    model.fit(X, df[TARGET])

    scaler, lr = model[0], model[-1]
    coef = lr.coef_[0] / scaler.scale_
    intercept = float(lr.intercept_[0] - (lr.coef_[0] * scaler.mean_ / scaler.scale_).sum())

    out = {
        "version": "logreg-demo",
        "trained_on": f"synthetic-v1 (n={args.n})",
        "intercept": round(intercept, 6),
        "weights": {name: round(float(w), 6) for name, w in zip(X.columns, coef)},
    }
    Path(args.out).write_text(json.dumps(out, indent=2) + "\n")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
