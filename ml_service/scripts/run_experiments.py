"""Reproduces every number and figure in docs/research.md.

    cd ml_service
    python scripts/run_experiments.py            # full run, ~2-3 min on a laptop
    python scripts/run_experiments.py --quick    # smaller, for CI / smoke testing

Writes CSV/JSON to results/ and PNGs to ../docs/figures/.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from sklearn.model_selection import train_test_split  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from medcore_ml.model import fit_predict, make_models, reliability, score  # noqa: E402
from medcore_ml.simulate import POLICIES, SessionConfig, evaluate_policy  # noqa: E402
from medcore_ml.synth import generate  # noqa: E402

RESULTS = ROOT / "results"
FIGS = ROOT.parent / "docs" / "figures"


def age_band(a):
    return pd.cut(a, [-1, 17, 29, 44, 64, 200], labels=["0-17", "18-29", "30-44", "45-64", "65+"]).astype(str)


# --------------------------------------------------------------------------
# 1. model comparison over several independent datasets
# --------------------------------------------------------------------------
def exp_models(n, seeds):
    rows = []
    preds = {}
    for seed in seeds:
        df = generate(n, seed=seed)
        tr, te = train_test_split(df, test_size=0.3, random_state=seed, stratify=df["no_show"])
        rows.append({"seed": seed, "model": "oracle (true p)", **score(te["no_show"], te["true_p"]).as_dict()})
        for name, model in make_models(seed).items():
            _, p = fit_predict(model, tr, te)
            rows.append({"seed": seed, "model": name, **score(te["no_show"], p).as_dict()})
            if seed == seeds[0]:
                preds[name] = p
        if seed == seeds[0]:
            preds["oracle"] = te["true_p"].to_numpy()
            test0 = te
    table = pd.DataFrame(rows)
    summary = table.groupby("model").agg(["mean", "std"]).drop(columns="seed")
    return table, summary, preds, test0


def fig_reliability(y, preds):
    fig, ax = plt.subplots(figsize=(5.2, 5))
    ax.plot([0, 1], [0, 1], ls="--", c="grey", lw=1, label="perfect")
    for name, style in [("logreg", "o-"), ("gbm_isotonic", "s-"), ("gbm_balanced", "^-")]:
        r = reliability(y, preds[name]).dropna()
        r = r[r.n >= 30]
        ax.plot(r.mean_pred, r.obs_rate, style, ms=4, label=name)
    ax.set_xlabel("predicted no-show probability")
    ax.set_ylabel("observed no-show rate")
    ax.set_title("Reliability (held-out set)")
    ax.legend(frameon=False)
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    fig.tight_layout()
    fig.savefig(FIGS / "reliability.png", dpi=150)
    plt.close(fig)


# --------------------------------------------------------------------------
# 2. does a threshold mean what it says?
# --------------------------------------------------------------------------
def exp_threshold_meaning(y, preds):
    rows = []
    for name in ["logreg", "gbm_isotonic", "gbm_balanced"]:
        p = preds[name]
        for tau in [0.2, 0.3, 0.4, 0.5]:
            m = p >= tau
            rows.append(
                {
                    "model": name,
                    "tau": tau,
                    "share_flagged": float(m.mean()),
                    "observed_no_show_rate_in_flagged": float(y[m].mean()) if m.any() else np.nan,
                }
            )
    return pd.DataFrame(rows)


# --------------------------------------------------------------------------
# 3. policy frontier + matched-throughput comparison
# --------------------------------------------------------------------------
def frontier(risk, show, n_sessions, cfg, seed, groups=None):
    out = []
    for rate in [0, 0.03, 0.06, 0.09, 0.12, 0.15, 0.2, 0.25]:
        r = evaluate_policy(risk["logreg"], show, POLICIES["random"], n_sessions, cfg, seed, rate=rate)
        out.append({"policy": "random", "param": rate, **r})
    # thresholds are picked per model from quantiles of its own scores, so every
    # model is compared at the same share of flagged slots. (A fixed tau grid
    # makes badly calibrated models look worse than they rank, which is a
    # different problem - see exp_fixed_tau.)
    shares = [0.0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.15, 0.18, 0.22, 0.26]
    for label, key in [("threshold (logreg)", "logreg"), ("threshold (oracle)", "oracle"), ("threshold (gbm_balanced)", "gbm_balanced")]:
        for share in shares:
            tau = 1.01 if share == 0 else float(np.quantile(risk[key], 1 - share))
            r = evaluate_policy(risk[key], show, POLICIES["threshold"], n_sessions, cfg, seed, tau=tau, k=cfg.n_slots)
            out.append({"policy": label, "param": tau, **r})
    r = evaluate_policy(risk["logreg"], show, POLICIES["expected_load"], n_sessions, cfg, seed, k=cfg.n_slots)
    out.append({"policy": "expected_load (logreg)", "param": np.nan, **r})
    return pd.DataFrame(out)


def matched(front, targets, metric):
    """Interpolate `metric` at the given patients_seen for each policy family."""
    rows = []
    for pol, g in front.groupby("policy"):
        g = g.sort_values("patients_seen")
        if len(g) < 3:
            continue
        for t in targets:
            if g.patients_seen.min() <= t <= g.patients_seen.max():
                rows.append({"policy": pol, "patients_seen": t, metric: float(np.interp(t, g.patients_seen, g[metric]))})
    return pd.DataFrame(rows).pivot(index="patients_seen", columns="policy", values=metric)


def fig_frontier(front):
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.2))
    styles = {
        "random": ("grey", "o--"),
        "threshold (logreg)": ("C0", "s-"),
        "threshold (oracle)": ("C2", "^-"),
        "threshold (gbm_balanced)": ("C3", "x:"),
    }
    for ax, metric, ylabel in [
        (axes[0], "mean_wait", "mean patient wait (min)"),
        (axes[1], "overtime_min", "doctor overtime per session (min)"),
    ]:
        for pol, (c, st) in styles.items():
            g = front[front.policy == pol].sort_values("patients_seen")
            ax.plot(g.patients_seen, g[metric], st, c=c, ms=4, label=pol)
        el = front[front.policy == "expected_load (logreg)"]
        ax.plot(el.patients_seen, el[metric], "*", c="k", ms=10, label="expected_load (logreg)")
        ax.set_xlabel("patients seen per 16-slot session")
        ax.set_ylabel(ylabel)
    axes[0].legend(frameon=False, fontsize=8)
    fig.suptitle("Throughput vs congestion for overbooking policies")
    fig.tight_layout()
    fig.savefig(FIGS / "frontier.png", dpi=150)
    plt.close(fig)


def exp_fixed_tau(risk, show, n_sessions, cfg, seed, tau=0.3):
    """What happens if an ops person just types tau=0.3 into the config."""
    rows = []
    for key in ["logreg", "gbm_isotonic", "gbm_balanced"]:
        r = evaluate_policy(risk[key], show, POLICIES["threshold"], n_sessions, cfg, seed, tau=tau, k=cfg.n_slots)
        rows.append({"model": key, "tau": tau, **r})
    rows.append({"model": "no overbooking", "tau": np.nan, **evaluate_policy(risk["logreg"], show, POLICIES["none"], n_sessions, cfg, seed)})
    return pd.DataFrame(rows)


# --------------------------------------------------------------------------
# 4. who absorbs the extra waiting?
# --------------------------------------------------------------------------
def exp_exposure(risk, show, groups, n_sessions, cfg, seed):
    rows = []
    rand = evaluate_policy(risk, show, POLICIES["random"], n_sessions, cfg, seed, groups=groups, rate=0.12)
    thr = evaluate_policy(risk, show, POLICIES["threshold"], n_sessions, cfg, seed, groups=groups, tau=0.3, k=cfg.n_slots)
    for g in rand["exposure"]:
        rows.append({"age_band": g, "random_rate0.12": rand["exposure"][g], "threshold_tau0.3": thr["exposure"][g]})
    return pd.DataFrame(rows), rand, thr


# --------------------------------------------------------------------------
# 5. sensitivity to the service-time assumptions
# --------------------------------------------------------------------------
def exp_sensitivity(risk, show, n_sessions, seed):
    rows = []
    for mean in [12.0, 13.0, 14.0]:
        for cv in [0.2, 0.4, 0.6]:
            cfg = SessionConfig(service_mean=mean, service_cv=cv)
            fr = []
            for rate in [0, 0.05, 0.1, 0.15, 0.2]:
                fr.append({"policy": "random", **evaluate_policy(risk, show, POLICIES["random"], n_sessions, cfg, seed, rate=rate)})
            for share in [0.0, 0.04, 0.08, 0.12, 0.16, 0.22]:
                tau = 1.01 if share == 0 else float(np.quantile(risk, 1 - share))
                fr.append({"policy": "threshold", **evaluate_policy(risk, show, POLICIES["threshold"], n_sessions, cfg, seed, tau=tau, k=16)})
            fr = pd.DataFrame(fr)
            m = matched(fr, [14.0], "mean_wait")
            o = matched(fr, [14.0], "overtime_min")
            if m.empty or "threshold" not in m or "random" not in m:
                continue
            rows.append(
                {
                    "service_mean": mean,
                    "service_cv": cv,
                    "wait_random": m["random"].iloc[0],
                    "wait_threshold": m["threshold"].iloc[0],
                    "wait_reduction_pct": 100 * (1 - m["threshold"].iloc[0] / m["random"].iloc[0]),
                    "overtime_random": o["random"].iloc[0],
                    "overtime_threshold": o["threshold"].iloc[0],
                    "overtime_reduction_pct": 100 * (1 - o["threshold"].iloc[0] / o["random"].iloc[0]),
                }
            )
    return pd.DataFrame(rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    args = ap.parse_args()

    global RESULTS, FIGS
    if args.quick:
        # never overwrite the committed full-run numbers with smoke-test ones
        RESULTS = RESULTS / "quick"
        FIGS = RESULTS / "figures"

    n = 20_000 if args.quick else 80_000
    seeds = [0, 1] if args.quick else [0, 1, 2, 3, 4]
    n_sessions = 400 if args.quick else 4000

    RESULTS.mkdir(exist_ok=True)
    FIGS.mkdir(parents=True, exist_ok=True)

    print(f"[1/5] models on {len(seeds)} datasets of n={n}")
    table, summary, preds, test0 = exp_models(n, seeds)
    table.to_csv(RESULTS / "model_scores_all.csv", index=False)
    summary.round(4).to_csv(RESULTS / "model_scores_summary.csv")
    print(summary.round(3).to_string())
    y = test0["no_show"].to_numpy()
    fig_reliability(y, preds)

    print("[2/5] threshold meaning")
    tm = exp_threshold_meaning(y, preds)
    tm.round(3).to_csv(RESULTS / "threshold_meaning.csv", index=False)
    print(tm.round(3).to_string(index=False))

    print("[3/5] policy frontier")
    cfg = SessionConfig()
    show = 1 - y
    front = frontier(preds, show, n_sessions, cfg, seed=7)
    front.round(4).to_csv(RESULTS / "frontier.csv", index=False)
    fig_frontier(front)
    targets = [13.5, 14.0, 14.5, 15.0]
    mw = matched(front, targets, "mean_wait")
    mo = matched(front, targets, "overtime_min")
    mw.round(2).to_csv(RESULTS / "matched_wait.csv")
    mo.round(2).to_csv(RESULTS / "matched_overtime.csv")
    print("mean wait at matched throughput\n", mw.round(2).to_string())
    print("overtime at matched throughput\n", mo.round(2).to_string())

    ft = exp_fixed_tau(preds, show, n_sessions, cfg, seed=9)
    ft.round(3).to_csv(RESULTS / "fixed_tau.csv", index=False)
    print(ft[["model", "patients_seen", "overbooks_per_session", "mean_wait", "overtime_min", "p_overtime_gt_15"]].round(2).to_string(index=False))

    print("[4/5] exposure by age band")
    groups = age_band(test0["age"]).to_numpy()
    exp, rand, thr = exp_exposure(preds["logreg"], show, groups, n_sessions, cfg, seed=11)
    exp.round(4).to_csv(RESULTS / "exposure_by_age.csv", index=False)
    print(exp.round(3).to_string(index=False))
    summary_ops = {
        k: {kk: vv for kk, vv in v.items() if kk != "exposure"}
        for k, v in {"random_rate0.12": rand, "threshold_tau0.3": thr}.items()
    }

    print("[5/5] sensitivity")
    sens = exp_sensitivity(preds["logreg"], show, max(300, n_sessions // 2), seed=13)
    sens.round(2).to_csv(RESULTS / "sensitivity.csv", index=False)
    print(sens.round(1).to_string(index=False))

    with open(RESULTS / "ops_tau0.3_vs_random.json", "w") as f:
        json.dump(summary_ops, f, indent=2)
    print("done ->", RESULTS)


if __name__ == "__main__":
    main()
