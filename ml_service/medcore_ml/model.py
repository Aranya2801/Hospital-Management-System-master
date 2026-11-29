"""Models and evaluation for no-show prediction."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from .features import TARGET, encode


class HistoryBaseline:
    """What a lot of clinics actually do: use the patient's own past no-show rate.

    No fitting, except the population base rate used for new patients.
    """

    def fit(self, X, y):
        self.base_ = float(np.mean(y))
        return self

    def predict_proba(self, X):
        # hist_rate already has a 0.2 prior baked in; swap it for the real base rate
        prev = X["prev_appointments"].to_numpy()
        ns = X["prev_no_shows"].to_numpy()
        p = (ns + self.base_ * 2) / (prev + 2)
        return np.column_stack([1 - p, p])


def make_models(seed: int = 0) -> dict:
    lr = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, C=1.0))
    gbm = HistGradientBoostingClassifier(
        max_iter=300,
        learning_rate=0.05,
        max_leaf_nodes=31,
        min_samples_leaf=40,
        l2_regularization=1.0,
        early_stopping=True,
        validation_fraction=0.15,
        random_state=seed,
    )
    # class_weight='balanced' is the usual "fix" people reach for with imbalanced
    # data. It helps recall but wrecks calibration, which is exactly what the
    # overbooking rule depends on. Included on purpose as a cautionary model.
    gbm_balanced = HistGradientBoostingClassifier(
        max_iter=300,
        learning_rate=0.05,
        max_leaf_nodes=31,
        min_samples_leaf=40,
        l2_regularization=1.0,
        class_weight="balanced",
        early_stopping=True,
        validation_fraction=0.15,
        random_state=seed,
    )
    gbm_iso = CalibratedClassifierCV(
        HistGradientBoostingClassifier(
            max_iter=300, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=40,
            l2_regularization=1.0, random_state=seed,
        ),
        method="isotonic",
        cv=5,
    )
    return {
        "history_rate": HistoryBaseline(),
        "logreg": lr,
        "gbm": gbm,
        "gbm_balanced": gbm_balanced,
        "gbm_isotonic": gbm_iso,
    }


def ece(y, p, bins: int = 10) -> float:
    """Expected calibration error with equal-width bins."""
    y = np.asarray(y)
    p = np.asarray(p)
    idx = np.minimum((p * bins).astype(int), bins - 1)
    total = 0.0
    for b in range(bins):
        m = idx == b
        if m.any():
            total += m.mean() * abs(p[m].mean() - y[m].mean())
    return float(total)


def reliability(y, p, bins: int = 10) -> pd.DataFrame:
    y = np.asarray(y)
    p = np.asarray(p)
    idx = np.minimum((p * bins).astype(int), bins - 1)
    rows = []
    for b in range(bins):
        m = idx == b
        rows.append(
            {
                "bin": b,
                "n": int(m.sum()),
                "mean_pred": float(p[m].mean()) if m.any() else np.nan,
                "obs_rate": float(y[m].mean()) if m.any() else np.nan,
            }
        )
    return pd.DataFrame(rows)


def recall_at_top(y, p, frac: float = 0.2) -> float:
    """Of all actual no-shows, what share is in the top `frac` by predicted risk.

    This is the number a scheduler cares about if they can only act on (call,
    overbook) a fixed share of the day's appointments.
    """
    y = np.asarray(y)
    k = max(1, int(len(p) * frac))
    top = np.argsort(-np.asarray(p))[:k]
    return float(y[top].sum() / max(1, y.sum()))


@dataclass
class Scores:
    auc: float
    brier: float
    logloss: float
    ece: float
    recall_top20: float

    def as_dict(self):
        return self.__dict__.copy()


def score(y, p) -> Scores:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return Scores(
        auc=roc_auc_score(y, p),
        brier=brier_score_loss(y, p),
        logloss=log_loss(y, p),
        ece=ece(y, p),
        recall_top20=recall_at_top(y, p, 0.2),
    )


def fit_predict(model, train: pd.DataFrame, test: pd.DataFrame):
    Xtr, Xte = encode(train), encode(test)
    model.fit(Xtr, train[TARGET].to_numpy())
    return model, model.predict_proba(Xte)[:, 1]
