import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import database, main, persistence
from app.config import settings
from app.models import StreamDestination


STREAMS = "/api/admin/streams"
AUTH = {"Authorization": "Bearer test-admin-token"}
WORKER_AUTH = {"Authorization": "Bearer test-encoder-token"}
INTERNAL = "/internal/streamer"
SERVER = "rtmps://example.com/live"


@pytest.fixture
def stream_db(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{(tmp_path / 'streams.db').as_posix()}")
    sessions = sessionmaker(bind=engine)
    monkeypatch.setattr(main, "engine", engine)
    for module in (database, main, persistence):
        monkeypatch.setattr(module, "SessionLocal", sessions)
    monkeypatch.setattr(settings, "admin_token", SecretStr("test-admin-token"))
    monkeypatch.setattr(settings, "streamer_token", SecretStr("test-encoder-token"))
    cipher_key = Fernet.generate_key()
    monkeypatch.setattr(settings, "stream_credential_key", SecretStr(cipher_key.decode()))
    yield sessions, Fernet(cipher_key)
    engine.dispose()


def test_stream_admin_requires_token(stream_db, monkeypatch):
    with TestClient(main.app) as client:
        assert client.get("/api/health").status_code == 200
        response = client.get(STREAMS)
        assert response.status_code == 401
        assert response.headers["WWW-Authenticate"] == "Bearer"
        assert client.get(STREAMS, headers={"Authorization": "Bearer wrong"}).status_code == 401
        response = client.put(
            f"{STREAMS}/youtube", json={"server_url": SERVER, "enabled": False}
        )
        assert response.status_code == 401
        monkeypatch.setattr(settings, "admin_token", None)
        assert client.get(STREAMS, headers=AUTH).status_code == 503


def test_key_lifecycle_survives_restart_without_exposing_secrets(stream_db):
    sessions, cipher = stream_db
    address = f"{STREAMS}/tiktok"
    active = {"server_url": SERVER, "enabled": True}
    old_key = "original-test-key"
    new_key = "rotated-test-key?expire=123&sign=abc"

    with TestClient(main.app, headers=AUTH) as client:
        initial = client.get(STREAMS)
        assert [destination["platform"] for destination in initial.json()] == ["youtube", "tiktok"]
        assert initial.headers["Cache-Control"] == "no-store"
        assert client.put(address, json=active).status_code == 409
        response = client.put(address, json={**active, "stream_key": old_key})
        assert response.status_code == 200
        assert response.json() == {"platform": "tiktok", **active, "has_stream_key": True}
        assert old_key not in response.text
        assert client.put(address, json=active).json()["has_stream_key"] is True
        assert client.put(address, json={**active, "server_url": "rtmp://other.example/live"}).status_code == 409
        assert client.put(address, json={**active, "stream_key": new_key}).status_code == 200

    with sessions() as db:
        encrypted = db.get(StreamDestination, "tiktok").encrypted_key
        assert new_key.encode() not in encrypted
        assert cipher.decrypt(encrypted).decode() == new_key

    with TestClient(main.app, headers=AUTH) as client:
        response = client.get(STREAMS)
        assert response.json()[1] == {"platform": "tiktok", **active, "has_stream_key": True}
        assert new_key not in response.text
        assert client.put(address, json={**active, "stream_key": None}).status_code == 409
        response = client.put(address, json={**active, "enabled": False, "stream_key": None})
        assert response.status_code == 200
        assert response.json()["has_stream_key"] is False
        assert client.put(address, json=active).status_code == 409


def test_rejected_updates_never_echo_the_request(stream_db, monkeypatch):
    secret = "unreturned-test-key"
    valid = {"server_url": SERVER, "enabled": False, "stream_key": secret}
    with TestClient(main.app, headers=AUTH) as client:
        for platform, configuration in [
            ("unknown", valid),
            ("youtube", {**valid, "server_url": f"{SERVER}?secret={secret}"}),
            ("youtube", {**valid, "stream_key": f"{secret}\n"}),
            ("youtube", {**valid, "server_url": "rtmp://example.com:bad/live"}),
            ("youtube", {**valid, secret: "unexpected field"}),
        ]:
            response = client.put(f"{STREAMS}/{platform}", json=configuration)
            assert response.status_code == 422
            assert secret not in response.text
        response = client.put(
            f"{STREAMS}/youtube",
            content=f'{{"stream_key":"{secret}",',
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 422
        assert secret not in response.text
        monkeypatch.setattr(settings, "stream_credential_key", SecretStr("invalid"))
        response = client.put(f"{STREAMS}/youtube", json=valid)
        assert response.status_code == 503
        assert secret not in response.text
        assert client.get(STREAMS).json()[0]["has_stream_key"] is False


def test_openapi_documents_admin_auth_and_write_only_key():
    schema = main.app.openapi()
    for path, method in [(STREAMS, "get"), (f"{STREAMS}/{{platform}}", "put")]:
        assert schema["paths"][path][method]["security"] == [{"AdminBearer": []}]
    models = schema["components"]["schemas"]
    assert models["StreamPlatform"]["enum"] == ["youtube", "tiktok"]
    key_schema = models["StreamDestinationIn"]["properties"]["stream_key"]
    assert key_schema["writeOnly"] is True
    assert "stream_key" not in models["StreamDestinationOut"]["properties"]
    assert schema["paths"][f"{STREAMS}/status"]["get"]["security"] == [{"AdminBearer": []}]
    assert all(not path.startswith("/internal/") for path in schema["paths"])


def test_worker_uses_separate_token_to_receive_only_enabled_targets(stream_db, monkeypatch):
    with TestClient(main.app) as client:
        assert client.get(f"{INTERNAL}/destinations", headers=AUTH).status_code == 401
        assert client.get(STREAMS, headers=WORKER_AUTH).status_code == 401
        assert client.get(f"{INTERNAL}/destinations", headers=WORKER_AUTH).json() == []
        client.put(
            f"{STREAMS}/youtube",
            headers=AUTH,
            json={"enabled": True, "server_url": SERVER, "stream_key": "worker-test-key"},
        ).raise_for_status()
        client.put(
            f"{STREAMS}/tiktok",
            headers=AUTH,
            json={"enabled": False, "server_url": SERVER, "stream_key": "disabled-test-key"},
        ).raise_for_status()
        response = client.get(f"{INTERNAL}/destinations", headers=WORKER_AUTH)
        assert response.json() == [
            {"platform": "youtube", "server_url": SERVER, "stream_key": "worker-test-key"}
        ]
        assert response.headers["Cache-Control"] == "no-store"
        assert "worker-test-key" not in client.get(STREAMS, headers=AUTH).text
        monkeypatch.setattr(settings, "streamer_token", settings.admin_token)
        assert client.get(f"{INTERNAL}/destinations", headers=AUTH).status_code == 503


def test_admin_observes_worker_progress_and_expiry(stream_db, monkeypatch):
    from app import stream_admin

    with TestClient(main.app) as client:
        assert client.get(f"{STREAMS}/status", headers=AUTH).json() == {
            "online": False, "destinations": {}
        }
        states = {"youtube": "encoding", "tiktok": "retrying"}
        assert client.post(f"{INTERNAL}/status", headers=AUTH, json=states).status_code == 401
        assert client.post(f"{INTERNAL}/status", headers=WORKER_AUTH, json=states).status_code == 204
        assert client.get(f"{STREAMS}/status", headers=AUTH).json() == {
            "online": True, "destinations": states
        }
        current = stream_admin.monotonic()
        monkeypatch.setattr(stream_admin, "monotonic", lambda: current + 16)
        assert client.get(f"{STREAMS}/status", headers=AUTH).json()["online"] is False
