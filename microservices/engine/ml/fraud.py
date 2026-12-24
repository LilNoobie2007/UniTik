"""Booking fraud & scalping risk scoring (IsolationForest + z-score fallback)."""

from __future__ import annotations

import math
import threading
from typing import Any, Dict, List, Tuple

from .coerce import to_bool, to_float, to_int

try:
    import numpy as np  # type: ignore
    from sklearn.ensemble import IsolationForest  # type: ignore

    SKLEARN_AVAILABLE = True
except Exception:
    np = None  # type: ignore
    IsolationForest = None  # type: ignore
    SKLEARN_AVAILABLE = False

_MODEL_LOCK = threading.Lock()
_ISOLATION_MODEL: Any = None


def _extract_fraud_vector(features: Dict[str, Any]) -> Tuple[List[float], Dict[str, Any]]:
    same_device = max(0, to_int(features.get("same_device_accounts"), 1))
    b_5m = max(0, to_int(features.get("bookings_last_5m"), 0))
    b_1h = max(0, to_int(features.get("bookings_last_1h"), 0))
    ip_cluster = max(0, to_int(features.get("ip_account_cluster"), 1))
    age_hours = max(0.0, to_float(features.get("account_age_hours"), 72.0))
    is_verified = to_bool(features.get("is_verified"), True)
    qty = max(1, to_int(features.get("quantity"), 1))
    max_per_user = max(1, to_int(features.get("max_per_user"), 5))
    ticket_price = max(0.0, to_float(features.get("ticket_price"), 0.0))

    vector = [
        float(same_device),
        float(b_5m),
        float(b_1h),
        float(ip_cluster),
        math.log1p(age_hours),
        0.0 if is_verified else 1.0,
        min(1.0, float(qty) / float(max_per_user)),
    ]
    parsed = {
        "same_device_accounts": same_device,
        "bookings_last_5m": b_5m,
        "bookings_last_1h": b_1h,
        "ip_account_cluster": ip_cluster,
        "account_age_hours": age_hours,
        "is_verified": is_verified,
        "quantity": qty,
        "max_per_user": max_per_user,
        "ticket_price": ticket_price,
    }
    return vector, parsed


def _get_isolation_model() -> Any:
    global _ISOLATION_MODEL
    if not SKLEARN_AVAILABLE:
        return None
    if _ISOLATION_MODEL is not None:
        return _ISOLATION_MODEL

    with _MODEL_LOCK:
        if _ISOLATION_MODEL is not None:
            return _ISOLATION_MODEL

        rng = np.random.default_rng(42)
        n_normal = 180
        baseline = np.column_stack(
            [
                rng.choice([1.0, 1.0, 1.0, 1.0, 2.0], size=n_normal),
                rng.choice([0.0, 0.0, 0.0, 1.0, 2.0], size=n_normal),
                rng.choice([0.0, 0.0, 1.0, 1.0, 2.0, 3.0], size=n_normal),
                rng.choice([1.0, 1.0, 2.0, 2.0, 3.0, 4.0], size=n_normal),
                rng.uniform(math.log1p(12.0), math.log1p(4000.0), size=n_normal),
                rng.choice([0.0, 0.0, 0.0, 0.0, 1.0], size=n_normal),
                rng.uniform(0.1, 0.6, size=n_normal),
            ]
        )
        model = IsolationForest(
            n_estimators=60,
            contamination=0.06,
            random_state=42,
        )
        model.fit(baseline)
        _ISOLATION_MODEL = model
        return _ISOLATION_MODEL


def _stdlib_anomaly_score(vector: List[float]) -> float:
    means = [1.15, 0.35, 0.90, 2.20, 5.50, 0.15, 0.35]
    stds = [0.65, 0.70, 1.30, 2.00, 1.80, 0.36, 0.25]

    squared_sum = 0.0
    for idx, val in enumerate(vector):
        if idx == 4:
            z = max(0.0, (means[idx] - val) / stds[idx])
        else:
            z = max(0.0, (val - means[idx]) / stds[idx])
        squared_sum += z * z

    return max(0.0, min(1.0, 1.0 - math.exp(-squared_sum / 18.0)))


def _anomaly_score(vector: List[float]) -> Tuple[float, str]:
    model = _get_isolation_model()
    if model is not None and np is not None:
        raw = float(model.decision_function(np.asarray([vector], dtype=float))[0])
        norm = max(0.0, min(1.0, (0.08 - raw) / 0.28))
        return norm, "isolation-forest"
    return _stdlib_anomaly_score(vector), "zscore-anomaly"


def score_booking_fraud(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Compute a normalized [0.00, 1.00] fraud risk score, level, and reason flags."""
    vector, p = _extract_fraud_vector(payload)
    heuristic = 0.0
    flags: List[str] = []

    if p["same_device_accounts"] >= 4:
        heuristic += 0.35
        flags.append("multi_account_device_high")
    elif p["same_device_accounts"] >= 2:
        heuristic += 0.18
        flags.append("shared_device_detected")

    if p["bookings_last_5m"] >= 4:
        heuristic += 0.28
        flags.append("velocity_burst_5m")
    elif p["bookings_last_5m"] >= 2:
        heuristic += 0.12
        flags.append("elevated_burst_5m")

    if p["bookings_last_1h"] >= 8:
        heuristic += 0.20
        flags.append("velocity_spike_1h")

    if p["ip_account_cluster"] >= 6:
        heuristic += 0.16
        flags.append("shared_ip_cluster")

    if not p["is_verified"]:
        heuristic += 0.14
        flags.append("unverified_account")

    if p["account_age_hours"] < 1.0:
        heuristic += 0.15
        flags.append("brand_new_account")
    elif p["account_age_hours"] < 24.0:
        heuristic += 0.06
        flags.append("recent_account")

    if p["max_per_user"] > 1 and p["quantity"] >= p["max_per_user"]:
        heuristic += 0.10
        flags.append("max_cap_booking")

    if p["ticket_price"] > 0 and p["quantity"] >= 3 and not p["is_verified"]:
        heuristic += 0.10
        flags.append("paid_bulk_unverified")

    heuristic_clamped = min(1.0, heuristic)
    anomaly, anomaly_model = _anomaly_score(vector)
    blended = round(max(0.0, min(1.0, 0.72 * heuristic_clamped + 0.28 * anomaly)), 2)

    if blended >= 0.70:
        level = "high"
    elif blended >= 0.35:
        level = "medium"
    else:
        level = "low"

    return {
        "ok": True,
        "fraud_risk_score": blended,
        "risk_level": level,
        "heuristic_score": round(heuristic_clamped, 3),
        "anomaly_score": round(anomaly, 3),
        "flags": flags,
        "model": f"python-{anomaly_model}",
    }