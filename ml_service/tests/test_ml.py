import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from medcore_ml.features import RAW_FEATURES, encode  # noqa: E402
from medcore_ml.model import ece, fit_predict, make_models, recall_at_top, score  # noqa: E402
from medcore_ml.simulate import POLICIES, SessionConfig, evaluate_policy, run_session  # noqa: E402
from medcore_ml.synth import generate  # noqa: E402


@pytest.fixture(scope="module")
def data():
    return generate(8000, seed=123)


def test_generator_is_deterministic_and_plausible(data):
    again = generate(8000, seed=123)
    pd.testing.assert_frame_equal(data, again)
    assert 0.12 < data.no_show.mean() < 0.28
    assert (data.prev_no_shows <= data.prev_appointments).all()


def test_lead_time_and_reminder_direction(data):
    long_lead = data[data.lead_days > 14].no_show.mean()
    same_day = data[data.lead_days == 0].no_show.mean()
    assert long_lead > same_day
    eligible = data[data.lead_days >= 2]
    assert eligible[eligible.sms_reminder == 1].no_show.mean() < eligible[eligible.sms_reminder == 0].no_show.mean()


def test_encode_has_no_missing_and_sms_only_counts_with_lead(data):
    X = encode(data)
    assert not X.isna().any().any()
    assert (X.loc[data.lead_days < 2, "sms_effective"] == 0).all()


def test_ece_zero_for_perfect_and_large_for_shifted():
    rng = np.random.default_rng(0)
    p = rng.random(20000)
    y = (rng.random(20000) < p).astype(int)
    assert ece(y, p) < 0.02
    assert ece(y, np.clip(p + 0.3, 0, 1)) > 0.2


def test_recall_at_top():
    y = np.array([1, 0, 0, 0, 1, 0, 0, 0, 0, 0])
    p = np.array([0.9, 0.1, 0.1, 0.1, 0.8, 0.1, 0.1, 0.1, 0.1, 0.1])
    assert recall_at_top(y, p, 0.2) == 1.0


def test_logreg_beats_history_and_is_calibrated(data):
    tr, te = data.iloc[:6000], data.iloc[6000:]
    models = make_models()
    _, p_lr = fit_predict(models["logreg"], tr, te)
    _, p_hist = fit_predict(models["history_rate"], tr, te)
    s_lr, s_hist = score(te.no_show, p_lr), score(te.no_show, p_hist)
    assert s_lr.auc > s_hist.auc
    assert s_lr.ece < 0.05


def test_session_no_overbook_no_overtime_when_service_short():
    cfg = SessionConfig(n_slots=4, slot_min=15, service_mean=5, service_cv=0.01)
    res = run_session([0, 1, 2, 3], [1, 1, 1, 1], cfg, np.random.default_rng(0))
    assert res["seen"] == 4
    assert res["overtime"] == 0
    assert res["waits"].max() == 0
    assert res["idle"] == pytest.approx(60 - 4 * 5, abs=0.5)


def test_session_double_booked_slot_creates_wait():
    cfg = SessionConfig(n_slots=2, slot_min=15, service_mean=15, service_cv=0.01)
    res = run_session([0, 0], [1, 1], cfg, np.random.default_rng(0))
    assert res["waits"][1] == pytest.approx(15, abs=0.5)


def test_threshold_policy_respects_tau_and_k():
    risk = np.array([0.1, 0.5, 0.35, 0.8, 0.2])
    chosen = POLICIES["threshold"](risk, None, tau=0.3, k=2)
    assert list(chosen) == [3, 1]
    assert len(POLICIES["threshold"](risk, None, tau=0.9, k=5)) == 0


def test_overbooking_raises_throughput(data):
    risk = data.true_p.to_numpy()
    show = 1 - data.no_show.to_numpy()
    base = evaluate_policy(risk, show, POLICIES["none"], n_sessions=200, seed=1)
    ob = evaluate_policy(risk, show, POLICIES["threshold"], n_sessions=200, seed=1, tau=0.3, k=16)
    assert ob["patients_seen"] > base["patients_seen"]
    assert ob["mean_wait"] >= base["mean_wait"]


def test_kaggle_adapter_on_fixture():
    from kaggle_adapter import load_kaggle

    df = load_kaggle(str(ROOT / "tests" / "fixtures" / "kaggle_sample.csv"))
    assert set(RAW_FEATURES) <= set(df.columns)
    assert (df.age >= 0).all()  # the -1 age row is dropped
    assert len(df) == 5  # and the booking that's 3 days in the past
    p111 = df[df.age == 62].sort_values("prev_appointments")
    assert list(p111.prev_appointments) == [0, 1, 2]
    assert list(p111.prev_no_shows) == [0, 0, 1]
    kids = df[df.age == 8]
    # two appointments on the same day shouldn't be each other's history
    assert list(kids.prev_appointments) == [0, 0]
