"""Teléfono del entrenador: registro, Ajustes y chat directo de cada deportista con SU entrenador."""
import pytest

from test_push_notifications import auth, client, world  # noqa: F401  (fixtures compartidos)
import server


@pytest.mark.parametrize("raw,expected", [
    ("600 11 22 33", "34600112233"), ("+34 600-11-22-33", "34600112233"), ("0034600112233", "34600112233"),
    ("+44 7700 900123", "447700900123"), ("34600112233", "34600112233"), ("", ""), (None, ""),
])
def test_normalize_phone(raw, expected):
    assert server.normalize_phone(raw) == expected


@pytest.mark.parametrize("bad", ["123", "abc", "+1234567890123456"])
def test_invalid_phone_is_rejected(bad):
    with pytest.raises(server.HTTPException):
        server.normalize_phone(bad)


def test_register_trainer_with_phone_and_athletes_get_their_own_trainer(client):
    a = client.post("/api/auth/register", json={"email": "coach.a@test.com", "password": "secret123", "name": "Andre", "phone": "600 11 22 33"}).json()
    b = client.post("/api/auth/register", json={"email": "coach.b@test.com", "password": "secret123", "name": "Bea", "phone": "+44 7700 900123"}).json()
    assert a["user"]["phone"] == "34600112233" and b["user"]["phone"] == "447700900123"
    for tok, email in ((a["token"], "ana@test.com"), (b["token"], "eva@test.com")):
        assert client.post("/api/athletes", headers=auth(tok), json={"email": email, "password": "athlete123", "name": email, "gender": "Femenino", "phone": "611 22 33 44"}).status_code == 200
    ana = client.post("/api/auth/login", json={"email": "ana@test.com", "password": "athlete123"}).json()
    eva = client.post("/api/auth/login", json={"email": "eva@test.com", "password": "athlete123"}).json()
    # Cada deportista ve el teléfono de SU entrenador
    assert client.get("/api/my-trainer", headers=auth(ana["token"])).json() == {"id": a["user"]["id"], "name": "Andre", "phone": "34600112233"}
    assert client.get("/api/my-trainer", headers=auth(eva["token"])).json()["phone"] == "447700900123"
    assert ana["user"]["phone"] == "34611223344"  # el de la deportista también, con prefijo


def test_register_without_phone_still_works_and_phone_can_be_added_later(client):
    r = client.post("/api/auth/register", json={"email": "coach.a@test.com", "password": "secret123", "name": "Andre"}).json()
    assert r["user"]["phone"] == ""
    assert client.put("/api/profile", headers=auth(r["token"]), json={"phone": "12"}).status_code == 400
    assert client.put("/api/profile", headers=auth(r["token"]), json={"phone": "699 88 77 66"}).status_code == 200
    assert client.get("/api/my-trainer", headers=auth(r["token"])).json()["phone"] == "34699887766"


def test_athlete_without_trainer_gets_404(client, world):
    import asyncio
    asyncio.run(server.db.users.update_one({"id": world["athlete_id"]}, {"$set": {"trainer_id": None}}))
    assert client.get("/api/my-trainer", headers=auth(world["athlete"])).status_code == 404
