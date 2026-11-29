"""Feature definitions shared by training, the API and the backend.

The backend builds exactly these keys in backend/src/services/mlClient.js.
If you add a feature here, add it there too.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

RAW_FEATURES = [
    "age",
    "sex",
    "lead_days",
    "weekday",  # 0 = Sunday, same as JS getDay()
    "hour",
    "sms_reminder",
    "prev_appointments",
    "prev_no_shows",
]

TARGET = "no_show"


def encode(df: pd.DataFrame) -> pd.DataFrame:
    """Turn raw columns into a numeric matrix.

    Kept deliberately simple (no fitted state) so the same function works in
    training and at inference time without shipping an extra transformer.
    """
    out = pd.DataFrame(index=df.index)
    out["age"] = df["age"].clip(0, 100)
    out["is_child"] = (df["age"] < 18).astype(int)
    out["is_young_adult"] = ((df["age"] >= 18) & (df["age"] < 30)).astype(int)
    out["is_female"] = (df["sex"] == "F").astype(int)

    lead = df["lead_days"].clip(0, 180)
    out["lead_days"] = lead
    out["log_lead"] = np.log1p(lead)
    out["same_day"] = (lead == 0).astype(int)

    # reminders go out the evening before, so for same-day / next-day bookings the
    # flag doesn't mean anything. This interaction matters (see docs/research.md).
    out["sms_effective"] = ((df["sms_reminder"] == 1) & (lead >= 2)).astype(int)
    out["sms_reminder"] = df["sms_reminder"].astype(int)

    for d, name in enumerate(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]):
        out[f"dow_{name}"] = (df["weekday"] == d).astype(int)

    out["hour"] = df["hour"]
    out["early_slot"] = (df["hour"] < 10).astype(int)
    out["post_lunch"] = ((df["hour"] >= 13) & (df["hour"] < 15)).astype(int)

    prev = df["prev_appointments"].clip(lower=0)
    ns = df["prev_no_shows"].clip(lower=0)
    out["prev_appointments"] = prev
    out["prev_no_shows"] = ns
    # smoothed personal no-show rate. prior of 0.2 with weight 2 so a single miss
    # on a new patient doesn't push the rate to 100%
    out["hist_rate"] = (ns + 0.2 * 2) / (prev + 2)
    out["new_patient"] = (prev == 0).astype(int)
    return out


def validate_row(row: dict) -> dict:
    missing = [f for f in RAW_FEATURES if f not in row]
    if missing:
        raise ValueError(f"missing features: {missing}")
    if row["prev_no_shows"] > row["prev_appointments"]:
        raise ValueError("prev_no_shows can't exceed prev_appointments")
    return row
