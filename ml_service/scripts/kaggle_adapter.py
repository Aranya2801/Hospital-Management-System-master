"""Map the public "Medical Appointment No Shows" dataset onto our features.

Dataset: https://www.kaggle.com/datasets/joniarroba/noshowappointments
(~110k appointments from Vitória, Brazil, 2016). Download KaggleV2-May-2016.csv
yourself - it's not redistributed here.

Things worth knowing about this dataset before trusting any number from it:
  * AppointmentDay has no time component, so `hour` is unknown. We fill a
    constant, which makes the hour features useless (that's fine, the model
    just learns ~0 for them).
  * SMS_received is not random: in the data, SMS seems to only go out for
    bookings made a few days ahead. A naive model learns "SMS -> more no-shows"
    because it's really picking up lead time. Our `sms_effective` feature only
    counts the reminder when lead >= 2 days, which mostly removes that artefact.
  * ScheduledDay is sometimes *after* AppointmentDay by a few hours (same-day
    bookings recorded with a timestamp). Negative lead times are clipped to 0,
    rows more than a day negative are dropped as data errors.
  * Prior appointments are counted within the dataset window only, so
    everyone's history is short.
"""
from __future__ import annotations

import pandas as pd


def load_kaggle(path: str) -> pd.DataFrame:
    raw = pd.read_csv(path)
    raw.columns = [c.strip() for c in raw.columns]

    sched = pd.to_datetime(raw["ScheduledDay"], utc=True)
    appt = pd.to_datetime(raw["AppointmentDay"], utc=True)
    lead = (appt.dt.normalize() - sched.dt.normalize()).dt.days

    df = pd.DataFrame(
        {
            "patient": raw["PatientId"],
            "scheduled": sched,
            "appt_day": appt,
            "age": raw["Age"],
            "sex": raw["Gender"].map({"F": "F", "M": "M"}).fillna("O"),
            "lead_days": lead,
            # pandas dayofweek: Monday=0. we want Sunday=0 like JS
            "weekday": (appt.dt.day_of_week + 1) % 7,
            "hour": 10,
            "sms_reminder": raw["SMS_received"].astype(int),
            "no_show": (raw["No-show"].str.strip().str.lower() == "yes").astype(int),
        }
    )
    df = df[(df["lead_days"] >= -1) & (df["age"] >= 0) & (df["age"] <= 110)].copy()
    df["lead_days"] = df["lead_days"].clip(lower=0)

    # history: earlier appointments of the same patient, ordered by appointment day.
    # (appointments on the same day don't count as history for each other)
    df = df.sort_values(["patient", "appt_day", "scheduled"])
    g = df.groupby("patient", sort=False)
    df["_n_before_incl_today"] = g.cumcount()
    df["_ns_before_incl_today"] = g["no_show"].cumsum() - df["no_show"]
    same_day = df.groupby(["patient", "appt_day"])
    first_today = same_day["_n_before_incl_today"].transform("min")
    ns_first_today = same_day["_ns_before_incl_today"].transform("min")
    df["prev_appointments"] = first_today
    df["prev_no_shows"] = ns_first_today

    keep = ["age", "sex", "lead_days", "weekday", "hour", "sms_reminder", "prev_appointments", "prev_no_shows", "no_show"]
    return df[keep].reset_index(drop=True)
