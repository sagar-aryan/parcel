"""Runtime configuration, read from environment (.env loaded in main)."""
import os
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent      # ~/parcel/backend
PARCEL = BASE.parent                               # ~/parcel


class Settings:
    db_path         = os.getenv("DB_PATH", str(PARCEL / "data" / "locker.db"))
    photos_dir      = os.getenv("PHOTOS_DIR", str(PARCEL / "photos"))
    ca_cert         = os.getenv("CA_CERT", str(PARCEL / "ca.crt"))

    mqtt_host       = os.getenv("MQTT_HOST", "127.0.0.1")
    mqtt_port       = int(os.getenv("MQTT_PORT", "1883"))
    mqtt_user       = os.getenv("MQTT_USER", "pi-backend")
    mqtt_pass       = os.getenv("MQTT_PASS", "")

    jwt_secret      = os.getenv("JWT_SECRET", "dev-insecure-secret")
    jwt_ttl_min     = int(os.getenv("JWT_TTL_MIN", "720"))
    owner_user      = os.getenv("OWNER_USER", "owner")
    owner_pass_hash = os.getenv("OWNER_PASS_HASH", "")

    otp_max_attempts = int(os.getenv("OTP_MAX_ATTEMPTS", "5"))
    otp_lockout_s    = int(os.getenv("OTP_LOCKOUT_S", "60"))
    otp_default_ttl_min = int(os.getenv("OTP_DEFAULT_TTL_MIN", "1440"))  # 24h to enter


settings = Settings()
