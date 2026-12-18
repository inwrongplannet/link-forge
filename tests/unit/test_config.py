import pytest

from app.database.config import Settings


@pytest.mark.parametrize("name", ["JWT_SECRET", "JWT_SECRET_KEY"])
def test_signing_key_is_read_from_either_env_name(monkeypatch, name):
    # JWT_SECRET is the documented name. It used to be ignored, which silently left
    # the app signing tokens with the public default key.
    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
    monkeypatch.setenv(name, "from-the-environment")

    assert Settings(_env_file=None).jwt_secret_key == "from-the-environment"
