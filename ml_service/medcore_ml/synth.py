"""Synthetic outpatient appointment generator.

Why synthetic: real appointment logs are patient data and I can't publish them.
The generator is written so that the *direction* of each effect matches what is
commonly reported in the no-show literature (long lead time and past no-shows
raise risk, reminders lower it, young adults miss more often than children or
the elderly, etc). The magnitudes are my own choices and are NOT estimates from
any real hospital. Every number reported from this data should be read as
"behaviour of the method on a plausible world", not as a clinical result.

There is also an unobserved patient-level propensity `u`. It drives both the
patient's past record and today's outcome, which is what makes history useful,
and it also caps how well any model can do (the irreducible part of the noise).

For a real-data check see scripts/kaggle_adapter.py.
"""
from __future__ import annotations

import numpy as np
import pandas as pd


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


def true_logit(df: pd.DataFrame, u: np.ndarray) -> np.ndarray:
    age = df["age"].to_numpy()
    lead = df["lead_days"].to_numpy()

    # U-ish shape in age: kids come with parents, elderly are regulars,
    # 18-30 is the worst group.
    age_eff = np.select(
        [age < 18, age < 30, age < 45, age < 65],
        [-0.15, 0.45, 0.15, -0.1],
        default=-0.3,
    )
    lead_eff = 0.55 * np.log1p(lead)
    # long waits have diminishing extra effect, plus a bump for very long lead
    # (people book a slot "just in case" and forget about it)
    lead_eff += 0.3 * (lead > 30)

    dow = df["weekday"].to_numpy()
    dow_eff = np.select([dow == 1, dow == 5, dow == 6], [0.12, 0.18, 0.25], default=0.0)

    hour = df["hour"].to_numpy()
    hour_eff = np.where(hour < 10, 0.15, 0.0) + np.where((hour >= 13) & (hour < 15), 0.1, 0.0)

    sms_eff = np.where((df["sms_reminder"].to_numpy() == 1) & (lead >= 2), -0.45, 0.0)
    sex_eff = np.where(df["sex"].to_numpy() == "M", 0.05, 0.0)

    return -2.55 + age_eff + lead_eff + dow_eff + hour_eff + sms_eff + sex_eff + u


def generate(n: int = 50_000, seed: int = 0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    # age: a chunk of paediatric visits, the rest roughly adult-heavy
    kids = rng.random(n) < 0.18
    age = np.where(kids, rng.integers(0, 18, n), np.clip(rng.normal(45, 18, n), 18, 95)).astype(int)
    sex = np.where(rng.random(n) < 0.55, "F", "M")

    # lead time: lots of same-day walk-ins, then a long tail
    same_day = rng.random(n) < 0.3
    lead = np.where(same_day, 0, np.minimum(rng.geometric(1 / 11, n), 120))

    weekday = rng.choice([1, 2, 3, 4, 5, 6], size=n, p=[0.2, 0.18, 0.18, 0.17, 0.17, 0.10])
    hour = rng.choice(np.arange(9, 17), size=n)
    sms = (rng.random(n) < 0.7).astype(int)

    u = rng.normal(0, 0.9, n)
    # history generated from the same propensity. new patients ~25%
    prev = np.where(rng.random(n) < 0.25, 0, rng.poisson(4, n))
    hist_p = _sigmoid(-1.7 + u)
    prev_ns = rng.binomial(prev, hist_p)

    df = pd.DataFrame(
        {
            "age": age,
            "sex": sex,
            "lead_days": lead,
            "weekday": weekday,
            "hour": hour,
            "sms_reminder": sms,
            "prev_appointments": prev,
            "prev_no_shows": prev_ns,
        }
    )
    p = _sigmoid(true_logit(df, u))
    df["true_p"] = p  # kept for analysis only, never used as a feature
    df["no_show"] = (rng.random(n) < p).astype(int)
    return df
