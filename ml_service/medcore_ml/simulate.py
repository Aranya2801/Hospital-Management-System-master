"""Single-doctor OPD session simulator for comparing overbooking policies.

Setup (deliberately simple so the effect of the policy is easy to see):
  * one doctor, a session of `n_slots` slots of `slot_min` minutes
  * every slot is booked with one patient; a policy may add a second patient
    to some slots (an "overbook")
  * patients who show up arrive exactly at their slot time (punctual)
  * service time ~ lognormal with mean `service_mean` and coefficient of
    variation `service_cv`
  * doctor sees patients first-come-first-served, can't start before the
    session begins, and keeps going until the queue is empty

Outputs per session: patients seen, doctor idle minutes, overtime minutes,
and waiting time for every patient that showed up.

Assumptions that are known to be optimistic (punctuality, no walk-ins, no
cancellations) are listed in docs/research.md under limitations.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class SessionConfig:
    n_slots: int = 16
    slot_min: float = 15.0
    service_mean: float = 13.0
    service_cv: float = 0.4


def _service_times(rng, n, cfg: SessionConfig):
    sigma2 = np.log(1 + cfg.service_cv**2)
    mu = np.log(cfg.service_mean) - sigma2 / 2
    return rng.lognormal(mu, np.sqrt(sigma2), n)


def run_session(slot_of, shows, cfg: SessionConfig, rng):
    """slot_of[i] = slot index of patient i, shows[i] = 1 if they turn up."""
    slot_of = np.asarray(slot_of)
    shows = np.asarray(shows).astype(bool)
    arrivals = np.sort(slot_of[shows] * cfg.slot_min)
    session_end = cfg.n_slots * cfg.slot_min

    t = 0.0
    idle = 0.0
    waits = []
    for a, s in zip(arrivals, _service_times(rng, len(arrivals), cfg)):
        if a > t:
            idle += a - t
            t = a
        waits.append(t - a)
        t += s
    if t < session_end:
        idle += session_end - t
    return {
        "seen": int(len(arrivals)),
        "idle": float(idle),
        "overtime": float(max(0.0, t - session_end)),
        "waits": np.asarray(waits),
        "arrivals": arrivals,
    }


# ---- policies ---------------------------------------------------------------
# each policy gets the predicted risk of the booked patient in every slot and
# returns the slots that get a second patient


def policy_none(risk, rng, **_):
    return np.array([], dtype=int)


def policy_random(risk, rng, k=2, rate=None, **_):
    """Risk-blind overbooking. With `rate`, each slot is overbooked independently
    with that probability (gives a continuous curve for the frontier plots)."""
    if rate is not None:
        return np.flatnonzero(rng.random(len(risk)) < rate)
    return rng.choice(len(risk), size=min(k, len(risk)), replace=False)


def policy_threshold(risk, rng, tau=0.3, k=2, **_):
    """Overbook the riskiest slots, but only those with risk >= tau, at most k."""
    order = np.argsort(-risk)
    chosen = [i for i in order if risk[i] >= tau][:k]
    return np.array(chosen, dtype=int)


def policy_expected_load(risk, rng, k=2, slack=0.0, **_):
    """Add a patient wherever it brings expected load closer to 1 patient/slot.

    Adding someone with show prob q to a slot whose patient shows with prob
    1-r changes the expected load from 1-r to 1-r+q. We only add if the slot
    is short by more than half the newcomer: r > q/2 + slack. Useful as a
    parameter-light alternative to choosing tau by hand.
    """
    q = 1 - np.mean(risk)  # rough show prob of a wait-listed patient
    gap = risk - (q / 2 + slack)
    order = np.argsort(-gap)
    chosen = [i for i in order if gap[i] > 0][:k]
    return np.array(chosen, dtype=int)


POLICIES = {
    "none": policy_none,
    "random": policy_random,
    "threshold": policy_threshold,
    "expected_load": policy_expected_load,
}


def evaluate_policy(
    pool_risk, pool_show, policy, n_sessions=2000, cfg=None, seed=0, extra_pool=None, groups=None, **params
):
    """Monte Carlo over sessions. Patients are drawn from a held-out pool.

    pool_risk : predicted risk for each held-out appointment
    pool_show : what actually happened (1 = showed up)
    extra_pool: (risk, show) for the patients used to fill overbooked slots.
                Defaults to the same pool.
    groups    : optional label per pool patient (e.g. age band). If given, the
                result also has, per group, the share of that group's booked
                patients who ended up sharing their slot with an overbook.
    """
    cfg = cfg or SessionConfig()
    rng = np.random.default_rng(seed)
    pool_risk = np.asarray(pool_risk)
    pool_show = np.asarray(pool_show)
    ex_risk, ex_show = extra_pool if extra_pool is not None else (pool_risk, pool_show)

    seen, idle, over, n_ob = [], [], [], []
    wait_all, wait_ob_slot, wait_normal_slot = [], [], []
    grp_total, grp_ob = {}, {}
    for _ in range(n_sessions):
        idx = rng.integers(0, len(pool_risk), cfg.n_slots)
        risk = pool_risk[idx]
        show = pool_show[idx]
        ob = policy(risk, rng, **params)
        if groups is not None:
            ob_mask = np.zeros(cfg.n_slots, dtype=bool)
            ob_mask[ob] = True
            for g, hit in zip(np.asarray(groups)[idx], ob_mask):
                grp_total[g] = grp_total.get(g, 0) + 1
                grp_ob[g] = grp_ob.get(g, 0) + int(hit)

        slot_of = list(range(cfg.n_slots))
        shows = list(show)
        if len(ob):
            ex = rng.integers(0, len(ex_risk), len(ob))
            slot_of += list(ob)
            shows += list(ex_show[ex])
        res = run_session(slot_of, shows, cfg, rng)

        seen.append(res["seen"])
        idle.append(res["idle"])
        over.append(res["overtime"])
        n_ob.append(len(ob))
        wait_all.extend(res["waits"])

        # split waits by whether the patient's slot was overbooked
        ob_set = set(int(i) for i in ob)
        arr_slots = (res["arrivals"] / cfg.slot_min).astype(int)
        for s, w in zip(arr_slots, res["waits"]):
            (wait_ob_slot if s in ob_set else wait_normal_slot).append(w)

    seen = np.asarray(seen)
    out = {
        "patients_seen": float(seen.mean()),
        "utilisation": float(1 - np.mean(idle) / (cfg.n_slots * cfg.slot_min)),
        "idle_min": float(np.mean(idle)),
        "overtime_min": float(np.mean(over)),
        "p_overtime_gt_15": float(np.mean(np.asarray(over) > 15)),
        "mean_wait": float(np.mean(wait_all)) if wait_all else 0.0,
        "p90_wait": float(np.percentile(wait_all, 90)) if wait_all else 0.0,
        "wait_in_overbooked_slot": float(np.mean(wait_ob_slot)) if wait_ob_slot else float("nan"),
        "wait_in_normal_slot": float(np.mean(wait_normal_slot)) if wait_normal_slot else float("nan"),
        "overbooks_per_session": float(np.mean(n_ob)),
    }
    if groups is not None:
        out["exposure"] = {g: grp_ob[g] / grp_total[g] for g in sorted(grp_total)}
    return out


def cost(row, c_idle=1.0, c_over=1.5, c_wait=0.25):
    """Single scalar for ranking policies. Weights are a judgement call:
    overtime is worse than idle time for the doctor, and a minute of a patient's
    wait counts for a quarter of a doctor-minute. Results are reported for
    other weightings in the sensitivity table."""
    seen = row["patients_seen"]
    return c_idle * row["idle_min"] + c_over * row["overtime_min"] + c_wait * row["mean_wait"] * seen
