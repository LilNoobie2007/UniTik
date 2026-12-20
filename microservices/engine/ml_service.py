"""
UniTik Python ML Service Module (Milestone 22)

Provides local, zero-API-cost inference for:
  1. Booking fraud & scalping risk scoring (IsolationForest when scikit-learn
     is installed, with a calibrated pure-Python z-score anomaly fallback).
  2. Predictive event turnout & volunteer/scanner resource allocation.
  3. Dynamic surge pricing suggestions for paid ticket tiers.
"""

from __future__ import annotations

import math
import threading
from typing import Any, Dict, List, Optional, Tuple

try:
    import numpy as np  # type: ignore
    from sklearn.ensemble import IsolationForest  # type: ignore

    _SKLEARN_AVAILABLE = True
except Exception:
    np = None  # type: ignore
    IsolationForest = None  # type: ignore
    _SKLEARN_AVAILABLE = False

_MODEL_LOCK = threading.Lock()
_ISOLATION_MODEL: Any = None


def _to_float(value: Any, default: float = 0.0) -> float:
    try:
        num = float(value)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def _to_int(value: Any, default: int = 0) -> int:
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return default


def _to_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "t", "yes", "y"}
    return default


def _extract_fraud_vector(features: Dict[str, Any]) -> Tuple[List[float], Dict[str, Any]]:
    same_device = max(0, _to_int(features.get("same_device_accounts"), 1))
    b_5m = max(0, _to_int(features.get("bookings_last_5m"), 0))
    b_1h = max(0, _to_int(features.get("bookings_last_1h"), 0))
    ip_cluster = max(0, _to_int(features.get("ip_account_cluster"), 1))
    age_hours = max(0.0, _to_float(features.get("account_age_hours"), 72.0))
    is_verified = _to_bool(features.get("is_verified"), True)
    qty = max(1, _to_int(features.get("quantity"), 1))
    max_per_user = max(1, _to_int(features.get("max_per_user"), 5))
    ticket_price = max(0.0, _to_float(features.get("ticket_price"), 0.0))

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
    if not _SKLEARN_AVAILABLE:
        return None
    if _ISOLATION_MODEL is not None:
        return _ISOLATION_MODEL

    with _MODEL_LOCK:
        if _ISOLATION_MODEL is not None:
            return _ISOLATION_MODEL

        # Deterministic baseline representing typical campus ticket bookings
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
    # One-sided deviation against normal campus booking priors
    # Features: [same_device, b_5m, b_1h, ip_cluster, log1p_age, unverified, qty_ratio]
    means = [1.15, 0.35, 0.90, 2.20, 5.50, 0.15, 0.35]
    stds = [0.65, 0.70, 1.30, 2.00, 1.80, 0.36, 0.25]

    squared_sum = 0.0
    for idx, val in enumerate(vector):
        if idx == 4:
            # Lower account age is more suspicious
            z = max(0.0, (means[idx] - val) / stds[idx])
        else:
            z = max(0.0, (val - means[idx]) / stds[idx])
        squared_sum += z * z

    return max(0.0, min(1.0, 1.0 - math.exp(-squared_sum / 18.0)))


def _anomaly_score(vector: List[float]) -> Tuple[float, str]:
    model = _get_isolation_model()
    if model is not None and np is not None:
        raw = float(model.decision_function(np.asarray([vector], dtype=float))[0])
        # Typical inliers >= +0.08 -> 0.0; strong outliers <= -0.20 -> 1.0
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

    # Campus Wi-Fi shares NAT IPs, so keep the weight moderate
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


def predict_event_turnout(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Forecast final seats booked, no-show-adjusted turnout, and gate staffing."""
    capacity = max(0, _to_int(payload.get("capacity"), 0))
    sold = max(0, _to_int(payload.get("sold"), 0))
    page_views = max(0, _to_int(payload.get("page_views"), 0))
    waitlist = max(0, _to_int(payload.get("waitlist_waiting"), 0))
    days_left = max(0.0, _to_float(payload.get("days_until_event"), 0.0))
    avg_price = max(0.0, _to_float(payload.get("avg_price"), 0.0))
    observed_check_in_pct = payload.get("observed_check_in_rate_pct")

    timeline_raw = payload.get("booking_timeline")
    daily_counts: List[int] = []
    if isinstance(timeline_raw, list):
        for pt in timeline_raw[-14:]:
            if isinstance(pt, dict):
                daily_counts.append(max(0, _to_int(pt.get("bookings"), 0)))

    if daily_counts:
        recent = daily_counts[-7:]
        weights = [float(i + 1) for i in range(len(recent))]
        weighted_velocity = sum(c * w for c, w in zip(recent, weights)) / sum(weights)
    elif page_views > 0 and sold == 0 and days_left > 0:
        # Cold-start prior: ~4% view-to-booking conversion spread across remaining days
        weighted_velocity = max(0.2, (page_views * 0.04) / max(1.0, days_left))
    else:
        weighted_velocity = 0.0

    remaining = max(0, capacity - sold)
    if capacity <= 0:
        projected_bookings = sold
        uncapped_demand = sold + waitlist
    elif remaining == 0:
        projected_bookings = capacity
        uncapped_demand = sold + int(round(waitlist * 0.65))
    else:
        raw_future = weighted_velocity * min(days_left, 60.0)
        waitlist_boost = waitlist * 0.60
        projected_future = raw_future + waitlist_boost
        uncapped_demand = int(round(sold + projected_future))
        projected_bookings = min(capacity, int(round(sold + projected_future)))

    # Campus show-up priors: paid tickets have higher attendance than free passes
    show_prior = 0.86 if avg_price > 0 else 0.72
    if observed_check_in_pct is not None and sold >= 10:
        obs = max(0.0, min(1.0, _to_float(observed_check_in_pct, 0.0) / 100.0))
        if obs > 0.0:
            # Blend observed check-in rate only once scanning activity starts
            show_rate = round(0.65 * obs + 0.35 * show_prior, 3)
        else:
            show_rate = show_prior
    else:
        show_rate = show_prior

    projected_turnout = int(round(projected_bookings * show_rate))
    sellout_days: Optional[float] = None
    if remaining == 0 and capacity > 0:
        sellout_days = 0.0
    elif remaining > 0 and weighted_velocity > 0.05:
        sellout_days = round(remaining / weighted_velocity, 1)

    recommended_scanners = max(1, math.ceil(max(1, projected_turnout) / 120))
    recommended_help_desks = max(1, math.ceil(max(1, projected_turnout) / 350))

    if len(daily_counts) >= 5:
        confidence = "high"
    elif len(daily_counts) >= 2 or sold >= 5:
        confidence = "medium"
    else:
        confidence = "low"

    return {
        "ok": True,
        "daily_velocity": round(weighted_velocity, 2),
        "projected_bookings": projected_bookings,
        "uncapped_demand": uncapped_demand,
        "expected_show_rate_pct": round(show_rate * 100.0, 1),
        "projected_turnout": projected_turnout,
        "estimated_sellout_days": sellout_days,
        "recommended_scanners": recommended_scanners,
        "recommended_help_desks": recommended_help_desks,
        "confidence": confidence,
        "model": "python-weighted-velocity-v1",
    }


def recommend_surge_pricing(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Recommend bounded dynamic pricing while leaving free campus passes at ₹0."""
    base_price = max(0.0, _to_float(payload.get("base_price"), 0.0))
    capacity = max(0, _to_int(payload.get("capacity"), 0))
    sold = max(0, _to_int(payload.get("sold"), 0))
    waitlist = max(0, _to_int(payload.get("waitlist_waiting"), 0))
    days_left = max(0.0, _to_float(payload.get("days_until_event"), 0.0))
    daily_velocity = max(0.0, _to_float(payload.get("daily_velocity"), 0.0))

    if base_price <= 0.0:
        return {
            "ok": True,
            "base_price": 0.0,
            "suggested_price": 0.0,
            "multiplier": 1.0,
            "delta_pct": 0.0,
            "demand_tier": "free",
            "scarcity_score": 0.0,
            "demand_pressure": 0.0,
            "reason": "Free campus tier — keep at ₹0 or add a paid VIP/Early Bird tier to use dynamic pricing.",
            "model": "python-surge-elasticity-v1",
        }

    fill_rate = float(sold) / float(capacity) if capacity > 0 else 0.0
    remaining = max(0, capacity - sold)
    needed_daily = float(remaining) / max(1.0, days_left) if days_left > 0 else float(remaining)
    demand_pressure = 2.0 if remaining == 0 else min(2.0, daily_velocity / max(0.5, needed_daily))

    scarcity = min(1.0, fill_rate + (min(waitlist, 50) / 100.0))
    multiplier = 1.0
    reasons: List[str] = []

    if waitlist > 0:
        wl_bump = min(0.20, 0.06 + (waitlist / 80.0))
        multiplier += wl_bump
        reasons.append(f"{waitlist} queued on waitlist")

    if fill_rate >= 0.85:
        multiplier += 0.18
        reasons.append(f"{round(fill_rate * 100)}% seats filled (high scarcity)")
    elif fill_rate >= 0.65:
        multiplier += 0.08
        reasons.append(f"{round(fill_rate * 100)}% seats filled")

    if demand_pressure >= 1.35 and remaining > 0:
        multiplier += 0.10
        reasons.append("booking pace ahead of schedule")
    elif fill_rate < 0.20 and 0.0 < days_left <= 5.0 and waitlist == 0:
        multiplier -= 0.10
        reasons.append("slow fill with under 5 days left")

    multiplier = max(0.90, min(1.50, multiplier))
    raw_price = base_price * multiplier
    suggested_price = max(10.0, round(raw_price / 10.0) * 10.0)
    delta_pct = round(((suggested_price - base_price) / base_price) * 100.0, 1)

    if multiplier >= 1.25:
        demand_tier = "surge"
    elif multiplier >= 1.08:
        demand_tier = "high"
    elif multiplier < 0.98:
        demand_tier = "soft"
    else:
        demand_tier = "steady"

    reason_text = "; ".join(reasons) if reasons else "balanced demand and remaining capacity"

    return {
        "ok": True,
        "base_price": round(base_price, 2),
        "suggested_price": round(suggested_price, 2),
        "multiplier": round(multiplier, 2),
        "delta_pct": delta_pct,
        "demand_tier": demand_tier,
        "scarcity_score": round(scarcity, 2),
        "demand_pressure": round(demand_pressure, 2),
        "reason": reason_text.capitalize() + ".",
        "model": "python-surge-elasticity-v1",
    }