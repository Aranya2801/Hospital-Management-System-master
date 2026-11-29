"""FastAPI app serving the no-show model.

    uvicorn medcore_ml.api:app --port 8001
"""
from __future__ import annotations

import os
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Literal

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, model_validator

from .features import encode

MODEL_PATH = Path(os.environ.get("MODEL_PATH", Path(__file__).resolve().parents[1] / "models" / "noshow.joblib"))



@asynccontextmanager
async def lifespan(_app):
    # load (or train) the model at startup, not on the first request - the
    # backend gives us under a second before it gives up on a prediction
    load_bundle()
    yield


app = FastAPI(title="MedCore ML", version="0.2.0", lifespan=lifespan)


class AppointmentFeatures(BaseModel):
    age: int = Field(ge=0, le=120)
    sex: Literal["F", "M", "O"]
    lead_days: int = Field(ge=0, le=365)
    weekday: int = Field(ge=0, le=6, description="0 = Sunday")
    hour: int = Field(ge=0, le=23)
    sms_reminder: Literal[0, 1]
    prev_appointments: int = Field(ge=0)
    prev_no_shows: int = Field(ge=0)

    @model_validator(mode="after")
    def history_consistent(self):
        if self.prev_no_shows > self.prev_appointments:
            raise ValueError("prev_no_shows can't exceed prev_appointments")
        return self


class Prediction(BaseModel):
    probability: float
    model_version: str


@lru_cache(maxsize=1)
def load_bundle():
    if not MODEL_PATH.exists():
        # first run: train on synthetic data so the service is usable out of the box
        import sys

        sys.path.insert(0, str(MODEL_PATH.parents[1] / "scripts"))
        from train import main as train_main  # type: ignore

        train_main(["--out", str(MODEL_PATH), "--n", "40000"])
    return joblib.load(MODEL_PATH)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/model/info")
def info():
    return load_bundle()["meta"]


@app.post("/predict/no-show", response_model=Prediction)
def predict(feat: AppointmentFeatures):
    bundle = load_bundle()
    X = encode(pd.DataFrame([feat.model_dump()]))
    p = float(bundle["model"].predict_proba(X)[0, 1])
    return Prediction(probability=round(p, 4), model_version=bundle["meta"]["version"])


@app.post("/predict/no-show/batch")
def predict_batch(items: list[AppointmentFeatures]):
    if len(items) > 1000:
        raise HTTPException(413, "max 1000 rows per call")
    bundle = load_bundle()
    X = encode(pd.DataFrame([i.model_dump() for i in items]))
    probs = bundle["model"].predict_proba(X)[:, 1]
    return {"model_version": bundle["meta"]["version"], "probabilities": [round(float(p), 4) for p in probs]}
