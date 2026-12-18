import logging
import json
import sys

class JsonFormatter(logging.Formatter):
    def format(self, record):
        payload = {
            "level": record.levelname,
            "message": record.getMessage(),
            "logger": record.name,
            "time": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload)

def configure_logging():
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    
    # Configure root logger
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    
    # Configure uvicorn loggers to use the JSON formatter
    for logger_name in ("uvicorn", "uvicorn.access", "uvicorn.error"):
        logger = logging.getLogger(logger_name)
        logger.handlers = [handler]
        logger.propagate = False

    # Per-request access lines cost CPU on the redirect hot path (and flood stdout
    # under load). Prometheus already records every request; keep warnings only.
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
