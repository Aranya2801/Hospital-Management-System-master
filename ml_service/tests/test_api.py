import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    model_path = tmp_path_factory.mktemp("m") / "noshow.joblib"
    from train import main as train_main

    train_main(["--n", "6000", "--out", str(model_path)])
    os.environ["MODEL_PATH"] = str(model_path)

    import importlib

    import medcore_ml.api as api

    importlib.reload(api)
    from fastapi.testclient import TestClient

    return TestClient(api.app)


GOOD = {
    "age": 24,
    "sex": "M",
    "lead_days": 21,
    "weekday": 1,
    "hour": 9,
    "sms_reminder": 0,
    "prev_appointments": 4,
    "prev_no_shows": 2,
}


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_predict_returns_probability(client):
    r = client.post("/predict/no-show", json=GOOD)
    assert r.status_code == 200
    body = r.json()
    assert 0 < body["probability"] < 1
    assert body["model_version"].startswith("logreg-")


def test_risky_profile_scores_higher_than_reliable_one(client):
    reliable = {**GOOD, "age": 70, "lead_days": 0, "sms_reminder": 1, "prev_no_shows": 0, "weekday": 3, "hour": 11}
    hi = client.post("/predict/no-show", json=GOOD).json()["probability"]
    lo = client.post("/predict/no-show", json=reliable).json()["probability"]
    assert hi > lo


def test_bad_history_rejected(client):
    r = client.post("/predict/no-show", json={**GOOD, "prev_no_shows": 9})
    assert r.status_code == 422


def test_batch(client):
    r = client.post("/predict/no-show/batch", json=[GOOD, GOOD])
    assert len(r.json()["probabilities"]) == 2
