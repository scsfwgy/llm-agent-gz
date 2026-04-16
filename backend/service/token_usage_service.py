"""
Token usage service for fetching and aggregating remote token logs.
"""
import json
import logging
import time
from datetime import datetime
from typing import Any, Dict, List

import requests

logger = logging.getLogger(__name__)

TOKEN_USAGE_API_URL = "https://huawei.llm-agent.cc/api/log/token"
TOKEN_USAGE_ACCOUNT_API_URL = "https://huawei.llm-agent.cc/api/usage/token/"
REQUEST_TIMEOUT = 30


def _resolve_token_key(override_token_key: str | None = None) -> str:
    token_key = str(override_token_key or "").strip()
    if not token_key:
        raise ValueError("缺少 API Key，请先在页面输入后再查询")
    return token_key


def _parse_int(value: Any) -> int:
    try:
        if value in (None, ""):
            return 0
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def _parse_other(value: Any) -> Dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _format_timestamp(timestamp: int) -> tuple[str, str]:
    if timestamp <= 0:
        return "", ""
    dt = datetime.fromtimestamp(timestamp)
    return dt.strftime("%Y-%m-%d %H:%M:%S"), dt.strftime("%Y-%m-%d")


def _request_token_usage_api(url: str, override_token_key: str | None = None) -> Dict[str, Any]:
    token_key = _resolve_token_key(override_token_key)

    response = requests.get(
        url,
        params={"_ts": int(time.time() * 1000)},
        headers={"authorization": f"Bearer {token_key}"},
        timeout=REQUEST_TIMEOUT,
    )
    if response.status_code == 401:
        raise PermissionError("API Key 无效或已过期")
    response.raise_for_status()
    payload = response.json()

    if not isinstance(payload, dict):
        raise ValueError("Invalid token usage payload")

    return payload


def _load_token_usage_payload(override_token_key: str | None = None) -> Dict[str, Any]:
    payload = _request_token_usage_api(TOKEN_USAGE_API_URL, override_token_key)
    data = payload.get("data", [])
    if not isinstance(data, list):
        raise ValueError("Invalid token usage payload: data must be a list")

    logger.info("Fetched token usage payload with %s records", len(data))
    return payload


def _normalize_record(row: Dict[str, Any]) -> Dict[str, Any]:
    other = _parse_other(row.get("other"))
    created_at = _parse_int(row.get("created_at"))
    created_at_text, date_text = _format_timestamp(created_at)
    prompt_tokens = _parse_int(row.get("prompt_tokens"))
    completion_tokens = _parse_int(row.get("completion_tokens"))
    total_tokens = prompt_tokens + completion_tokens
    quota = _parse_int(row.get("quota"))
    use_time = _parse_int(row.get("use_time"))

    return {
        "id": _parse_int(row.get("id")),
        "user_id": _parse_int(row.get("user_id")),
        "username": row.get("username", "") or "",
        "token_id": _parse_int(row.get("token_id")),
        "token_name": row.get("token_name", "") or "",
        "model_name": row.get("model_name", "Unknown") or "Unknown",
        "group": row.get("group", "") or "",
        "type": _parse_int(row.get("type")),
        "channel": _parse_int(row.get("channel")),
        "channel_name": row.get("channel_name", "") or "",
        "request_id": row.get("request_id", "") or "",
        "created_at": created_at,
        "created_at_ms": created_at * 1000,
        "created_at_text": created_at_text,
        "date": date_text,
        "quota": quota,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "use_time": use_time,
        "is_stream": bool(row.get("is_stream", False)),
        "cache_tokens": _parse_int(other.get("cache_tokens")),
        "cache_creation_tokens": _parse_int(other.get("cache_creation_tokens")),
        "frt": _parse_int(other.get("frt")),
        "request_path": other.get("request_path", "") or "",
        "usage_semantic": other.get("usage_semantic", "") or "",
    }


def get_token_usage_account(override_token_key: str | None = None) -> Dict[str, Any]:
    """Return token account quota overview."""
    payload = _request_token_usage_api(TOKEN_USAGE_ACCOUNT_API_URL, override_token_key)
    data = payload.get("data")
    if not isinstance(data, dict):
        raise ValueError("Invalid token usage account payload: data must be an object")

    total_granted = _parse_int(data.get("total_granted"))
    total_used = _parse_int(data.get("total_used"))
    total_available = _parse_int(data.get("total_available"))

    return {
        "name": data.get("name", "") or "",
        "object": data.get("object", "") or "",
        "unlimited_quota": bool(data.get("unlimited_quota", False)),
        "model_limits_enabled": bool(data.get("model_limits_enabled", False)),
        "expires_at": _parse_int(data.get("expires_at")),
        "expires_at_text": _format_timestamp(_parse_int(data.get("expires_at")))[0],
        "total_granted": total_granted,
        "total_used": total_used,
        "total_available": total_available,
        "usage_percent": round((total_used / total_granted) * 100, 2) if total_granted > 0 else 0,
    }


def get_token_usage_records(override_token_key: str | None = None) -> List[Dict[str, Any]]:
    """Return normalized token usage records sorted by newest first."""
    payload = _load_token_usage_payload(override_token_key)
    records = [_normalize_record(row) for row in payload.get("data", []) if isinstance(row, dict)]
    records.sort(key=lambda item: item["created_at"], reverse=True)
    return records


def _build_daily_totals(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    groups: Dict[str, Dict[str, Any]] = {}

    for record in records:
        date_key = record.get("date")
        if not date_key:
            continue

        if date_key not in groups:
            groups[date_key] = {
                "date": date_key,
                "requests": 0,
                "quota": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "total_tokens": 0,
                "cache_tokens": 0,
            }

        group = groups[date_key]
        group["requests"] += 1
        group["quota"] += record["quota"]
        group["prompt_tokens"] += record["prompt_tokens"]
        group["completion_tokens"] += record["completion_tokens"]
        group["total_tokens"] += record["total_tokens"]
        group["cache_tokens"] += record["cache_tokens"]

    return [groups[key] for key in sorted(groups.keys())]


def _build_model_totals(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    groups: Dict[str, Dict[str, Any]] = {}

    for record in records:
        model_name = record.get("model_name") or "Unknown"
        if model_name not in groups:
            groups[model_name] = {
                "model_name": model_name,
                "requests": 0,
                "quota": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "total_tokens": 0,
                "cache_tokens": 0,
                "avg_use_time": 0,
                "_use_time_total": 0,
            }

        group = groups[model_name]
        group["requests"] += 1
        group["quota"] += record["quota"]
        group["prompt_tokens"] += record["prompt_tokens"]
        group["completion_tokens"] += record["completion_tokens"]
        group["total_tokens"] += record["total_tokens"]
        group["cache_tokens"] += record["cache_tokens"]
        group["_use_time_total"] += record["use_time"]

    results = []
    for group in groups.values():
        requests_count = group["requests"]
        group["avg_use_time"] = round(group["_use_time_total"] / requests_count, 2) if requests_count else 0
        del group["_use_time_total"]
        results.append(group)

    results.sort(key=lambda item: item["total_tokens"], reverse=True)
    return results


def _build_summary_from_records(records: List[Dict[str, Any]]) -> Dict[str, Any]:
    ordered_records = sorted(records, key=lambda item: item["created_at"])

    total_requests = len(records)
    total_quota = sum(record["quota"] for record in records)
    total_prompt_tokens = sum(record["prompt_tokens"] for record in records)
    total_completion_tokens = sum(record["completion_tokens"] for record in records)
    total_tokens = sum(record["total_tokens"] for record in records)
    total_cache_tokens = sum(record["cache_tokens"] for record in records)
    unique_models = len({record["model_name"] for record in records if record.get("model_name")})

    date_range = {
        "start": ordered_records[0]["created_at_text"] if ordered_records else "",
        "end": ordered_records[-1]["created_at_text"] if ordered_records else "",
    }

    return {
        "total_requests": total_requests,
        "total_quota": total_quota,
        "total_prompt_tokens": total_prompt_tokens,
        "total_completion_tokens": total_completion_tokens,
        "total_tokens": total_tokens,
        "total_cache_tokens": total_cache_tokens,
        "unique_models": unique_models,
        "last_updated": records[0]["created_at_text"] if records else "",
        "date_range": date_range,
        "daily_totals": _build_daily_totals(ordered_records),
        "model_totals": _build_model_totals(records),
    }


def get_token_usage_summary(override_token_key: str | None = None) -> Dict[str, Any]:
    """Return aggregated token usage summary for dashboard rendering."""
    return _build_summary_from_records(get_token_usage_records(override_token_key))
