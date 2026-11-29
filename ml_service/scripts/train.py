"""Train the model the API serves and save it to models/noshow.joblib.

    python scripts/train.py                      # synthetic data
    python scripts/train.py --kaggle path.csv    # real data (see kaggle_adapter.py)

Logistic regression is what ships. On every dataset I tried it matched or beat
the gradient boosted model (results/model_scores_summary.csv), it's calibrated
out of the box, and a doctor can actually read its coefficients.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
from sklearn.model_selection import train_test_split

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from medcore_ml import __version__  # noqa: E402
from medcore_ml.features import RAW_FEATURES, TARGET, encode  # noqa: E402
from medcore_ml.model import make_models, score  # noqa: E402
from medcore_ml.synth import generate  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--kaggle", help="path to KaggleV2-May-2016.csv")
    ap.add_argument("--n", type=int, default=80_000)
    ap.add_argument("--out", default=str(ROOT / "models" / "noshow.joblib"))
    args = ap.parse_args(argv)

    if args.kaggle:
        from kaggle_adapter import load_kaggle  # noqa: E402

        df, source = load_kaggle(args.kaggle), "kaggle-brazil-2016"
    else:
        df, source = generate(args.n, seed=42), f"synthetic-v1 (n={args.n})"

    tr, te = train_test_split(df, test_size=0.2, random_state=42, stratify=df[TARGET])
    model = make_models()["logreg"]
    model.fit(encode(tr), tr[TARGET])
    metrics = score(te[TARGET], model.predict_proba(encode(te))[:, 1]).as_dict()

    # refit on everything before saving
    model.fit(encode(df), df[TARGET])

    version = f"logreg-{datetime.now(timezone.utc):%Y%m%d}"
    meta = {
        "version": version,
        "package_version": __version__,
        "trained_on": source,
        "n_rows": int(len(df)),
        "base_rate": float(df[TARGET].mean()),
        "holdout_metrics": metrics,
        "features": RAW_FEATURES,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model, "meta": meta}, out)
    print(json.dumps(meta, indent=2))
    return meta


if __name__ == "__main__":
    main()
