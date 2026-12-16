import os
import uvicorn
from nemoguardrails.server import api

CONFIG_DIR = os.path.dirname(os.path.abspath(__file__))

api.app.rails_config_path = CONFIG_DIR
api.set_default_config_id(os.path.basename(CONFIG_DIR))

if __name__ == "__main__":
    port = int(os.environ.get("NEMO_GUARDRAILS_PORT", "8000"))
    uvicorn.run(api.app, host="127.0.0.1", port=port)
