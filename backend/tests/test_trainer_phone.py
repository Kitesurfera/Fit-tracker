"""Teléfono del entrenador y cómo quiere recibir los resúmenes (notificación en la app y/o WhatsApp)."""
import pytest

from test_push_notifications import auth, client, ep, sent, to, world  # noqa: F401  (fixtures compartidos)
import server


@pytest.mark.parametrize("raw,expected", [
    ("+34 600 11 22 33", "+34600112233"), ("0034600112233", "+34600112233"),
    ("+44 7700 900123", "+447700900123"), ("+1 (415) 555-0100", "+14155550100"), ("", ""), (None, ""),
])
def test_normalize_phone_keeps_the_chosen_prefix(raw, expected):
    assert server.normalize_phone(raw) == expected


@pytest.mark.parametrize("bad", ["600112233", "+12", "abc", "+1234567890123456"])
def test_phone_without_prefix_or_invalid_is_rejected(bad):
    with pytest.raises(server.HTTPException):
        server.normalize_phone(bad)


def test_no_default_prefix_for_old_athlete_phones():
    # Teléfonos de deportistas de versiones antiguas: se guardan tal cual, sin inventar el país
    assert server.normalize_phone("600 11 22 33", require_prefix=False) == "600112233"


def register(client, email, **kw):
    r = client.post("/api/auth/register", json={"email": email, "password": "secret123", "name": email.split("@")[0].capitalize(), **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_register_app_only_without_phone(client):
    r = register(client, "coach.a@test.com", summary_app=True, summary_whatsapp=False)
    assert r["user"]["phone"] == "" and r["user"]["summary_whatsapp"] is False
    cfg = client.get("/api/push/config", headers=auth(r["token"])).json()
    assert cfg["prefs"]["workout_completed"] is True


def test_register_whatsapp_needs_phone_with_prefix(client):
    bad = client.post("/api/auth/register", json={"email": "coach.a@test.com", "password": "secret123", "name": "A", "summary_whatsapp": True})
    assert bad.status_code == 400 and "teléfono" in bad.json()["detail"]
    bad = client.post("/api/auth/register", json={"email": "coach.a@test.com", "password": "secret123", "name": "A", "summary_whatsapp": True, "phone": "600112233"})
    assert bad.status_code == 400 and "prefijo" in bad.json()["detail"]
    r = register(client, "coach.a@test.com", summary_whatsapp=True, summary_app=False, phone="+351 912 345 678")
    assert r["user"]["phone"] == "+351912345678"
    cfg = client.get("/api/push/config", headers=auth(r["token"])).json()
    assert cfg["prefs"]["workout_completed"] is False   # eligió solo WhatsApp


def test_each_athlete_gets_her_own_trainer_and_choice(client):
    a = register(client, "coach.a@test.com", summary_whatsapp=True, summary_app=True, phone="+34600112233")
    b = register(client, "coach.b@test.com", summary_whatsapp=False, summary_app=True)
    for tok, email in ((a["token"], "ana@test.com"), (b["token"], "eva@test.com")):
        assert client.post("/api/athletes", headers=auth(tok), json={"email": email, "password": "athlete123", "name": email, "gender": "Femenino", "phone": "+34 611 22 33 44"}).status_code == 200
    ana = client.post("/api/auth/login", json={"email": "ana@test.com", "password": "athlete123"}).json()
    eva = client.post("/api/auth/login", json={"email": "eva@test.com", "password": "athlete123"}).json()
    assert client.get("/api/my-trainer", headers=auth(ana["token"])).json() == {"id": a["user"]["id"], "name": "Coach.a", "phone": "+34600112233", "whatsapp": True}
    assert client.get("/api/my-trainer", headers=auth(eva["token"])).json()["whatsapp"] is False
    assert ana["user"]["phone"] == "+34611223344"


def test_trainers_who_never_chose_keep_whatsapp_and_old_app_can_register(client):
    r = register(client, "coach.a@test.com")   # versión antigua de la app: sin teléfono ni elección
    assert "summary_whatsapp" not in r["user"]
    assert client.get("/api/my-trainer", headers=auth(r["token"])).json() == {"id": r["user"]["id"], "name": "Coach.a", "phone": "", "whatsapp": True}


def test_settings_switch_whatsapp_and_phone(client):
    r = register(client, "coach.a@test.com", summary_app=True, summary_whatsapp=False)
    h = auth(r["token"])
    assert client.put("/api/profile", headers=h, json={"summary_whatsapp": True}).status_code == 400   # sin teléfono
    assert client.put("/api/profile", headers=h, json={"phone": "600112233"}).status_code == 400      # sin prefijo
    assert client.put("/api/profile", headers=h, json={"phone": "+34 699 88 77 66", "summary_whatsapp": True}).status_code == 200
    assert client.get("/api/my-trainer", headers=h).json()["whatsapp"] is True
    # Borrar el teléfono desactiva WhatsApp
    assert client.put("/api/profile", headers=h, json={"phone": ""}).status_code == 200
    assert client.get("/api/my-trainer", headers=h).json() == {"id": r["user"]["id"], "name": "Coach.a", "phone": "", "whatsapp": False}


def test_athlete_phone_from_old_app_without_prefix_is_kept(client, world):
    assert client.put(f"/api/athletes/{world['athlete_id']}", headers=auth(world["trainer"]), json={"phone": "611 22 33 44"}).status_code == 200


def test_get_one_workout_with_athlete_name_and_access(client, world):
    wid = client.post("/api/workouts", headers=auth(world["trainer"]), json={"title": "Fuerza", "date": "2026-12-01", "exercises": [], "athlete_id": world["athlete_id"]}).json()["id"]
    w = client.get(f"/api/workouts/{wid}", headers=auth(world["trainer"])).json()
    assert w["title"] == "Fuerza" and w["athlete_name"] == "Ana" and w["athlete_gender"] == "Femenino"
    assert client.get(f"/api/workouts/{wid}", headers=auth(world["athlete"])).status_code == 200
    other = register(client, "coach.b@test.com")
    assert client.get(f"/api/workouts/{wid}", headers=auth(other["token"])).status_code in (403, 404)


def test_athlete_without_trainer_gets_404(client, world):
    import asyncio
    asyncio.run(server.db.users.update_one({"id": world["athlete_id"]}, {"$set": {"trainer_id": None}}))
    assert client.get("/api/my-trainer", headers=auth(world["athlete"])).status_code == 404
