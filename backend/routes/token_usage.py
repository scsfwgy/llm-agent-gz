"""
Token usage API blueprint.
"""
import logging

from flask import Blueprint, jsonify, request

from service.token_usage_service import (
    get_token_usage_account,
    get_token_usage_records,
    get_token_usage_summary,
)

logger = logging.getLogger(__name__)

token_usage_bp = Blueprint("token_usage", __name__, url_prefix="/api/token-usage")


API_KEY_HEADER = "X-Token-Usage-Key"


def _get_override_token_key() -> str:
    token_key = (request.headers.get(API_KEY_HEADER) or "").strip()
    if not token_key:
        raise ValueError("缺少 API Key，请先在页面输入后再查询")
    return token_key


@token_usage_bp.route("/account", methods=["GET"])
def get_account():
    """Return token account quota overview."""
    try:
        return jsonify(get_token_usage_account(_get_override_token_key()))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except PermissionError as e:
        return jsonify({"error": str(e)}), 401
    except Exception as e:
        logger.exception("Failed to load token usage account: %s", e)
        return jsonify({"error": str(e)}), 500


@token_usage_bp.route("/summary", methods=["GET"])
def get_summary():
    """Return aggregated token usage summary."""
    try:
        return jsonify(get_token_usage_summary(_get_override_token_key()))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except PermissionError as e:
        return jsonify({"error": str(e)}), 401
    except Exception as e:
        logger.exception("Failed to load token usage summary: %s", e)
        return jsonify({"error": str(e)}), 500


@token_usage_bp.route("/records", methods=["GET"])
def get_records():
    """Return normalized token usage request records."""
    try:
        records = get_token_usage_records(_get_override_token_key())
        return jsonify({"count": len(records), "records": records})
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except PermissionError as e:
        return jsonify({"error": str(e)}), 401
    except Exception as e:
        logger.exception("Failed to load token usage records: %s", e)
        return jsonify({"error": str(e)}), 500
