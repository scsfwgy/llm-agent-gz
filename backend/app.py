import os

from flask import Flask, jsonify
from flask_cors import CORS

from routes.token_usage import token_usage_bp


app = Flask(__name__)
CORS(app)


@app.route("/api/health", methods=["GET"])
def health_check():
    return jsonify({"status": "ok"})


app.register_blueprint(token_usage_bp)


if __name__ == "__main__":
    host = os.getenv("WEB3PANEL_HOST", "0.0.0.0")
    port = int(os.getenv("WEB3PANEL_PORT", "8730"))
    mode = os.getenv("WEB3PANEL_MODE", "production").lower()
    debug = mode == "debug"

    app.run(host=host, port=port, debug=debug, use_reloader=debug)
