"""Bandeja de notificaciones y enlaces al detalle de cada aviso; detalle del bienestar; vídeos en varias partes."""
from datetime import date, timedelta

import pytest

from test_push_notifications import auth, client, ep, path, sent, server, to, world  # noqa: F401  (fixtures compartidos)

TODAY = date.today().isoformat()
VID = "https://res.cloudinary.com/slsdfq8t/video/upload/v1/clip_{}.mp4"


@pytest.fixture()
def cloud(monkeypatch):
    deleted = []
    monkeypatch.setattr(server, "delete_cloudinary_video", lambda public_id: deleted.append(public_id) or True)
    return deleted


def inbox(client, token):
    return client.get("/api/notifications", headers=auth(token)).json()


def test_inbox_keeps_notifications_even_without_phone_and_marks_read(client, world, sent):
    T, A = world["trainer"], world["athlete"]
    client.post("/api/push/unsubscribe", headers=auth(T), json={"endpoint": ep("movil-entrenador")})   # sin móvil
    wid = client.post("/api/workouts", headers=auth(T), json={"title": "Fuerza", "date": TODAY, "exercises": [], "athlete_id": world["athlete_id"]}).json()["id"]
    client.put(f"/api/workouts/{wid}", headers=auth(A), json={"completed": True, "completion_data": {"rpe": 7}})
    box = inbox(client, T)
    assert box["unread"] == 1 and box["items"][0]["title"] == "✅ Ana ha terminado «Fuerza»"
    item = box["items"][0]
    assert path(item["url"]) == f"/workout-summary?id={wid}" and f"nid={item['id']}" in item["url"] and item["read"] is False
    assert client.get("/api/notifications/unread-count", headers=auth(T)).json() == {"unread": 1}
    # La deportista tiene su propia bandeja (la sesión nueva), separada
    assert [i["event"] for i in inbox(client, A)["items"]] == ["workout_assigned"]
    assert client.post("/api/notifications/read", headers=auth(T), json={"ids": [item["id"]]}).json() == {"unread": 0}
    assert client.post("/api/notifications/read", headers=auth(A), json={}).json() == {"unread": 0}


def test_disabled_notification_type_is_not_stored(client, world, sent):
    client.put("/api/push/prefs", headers=auth(world["athlete"]), json={"prefs": {"workout_assigned": False}})
    client.post("/api/workouts", headers=auth(world["trainer"]), json={"title": "Fuerza", "date": TODAY, "exercises": [], "athlete_id": world["athlete_id"]})
    assert inbox(client, world["athlete"])["items"] == []


def test_each_notification_links_to_its_detail(client, world, sent, cloud):
    T, A, aid = world["trainer"], world["athlete"], world["athlete_id"]
    # Bienestar → detalle del formulario de ese día
    client.post("/api/wellness", headers=auth(A), json={"fatigue": 5, "stress": 2, "sleep_quality": 4, "soreness": 1})
    assert path(to(sent, "movil-entrenador")[-1]["url"]) == f"/wellness-detail?athlete_id={aid}&date={date.today().isoformat()}" or \
        path(to(sent, "movil-entrenador")[-1]["url"]).startswith(f"/wellness-detail?athlete_id={aid}&date=")
    # Lesión → detalle del bienestar (con la lesión arriba)
    client.put("/api/profile", headers=auth(A), json={"is_injured": True, "injury_notes": "Tobillo"})
    assert path(to(sent, "movil-entrenador")[-1]["url"]) == f"/wellness-detail?athlete_id={aid}"
    # Vídeo de una sesión → los vídeos de esa sesión (para la entrenadora y, al corregir, para la deportista)
    wid = client.post("/api/workouts", headers=auth(T), json={"title": "Fuerza", "date": TODAY, "exercises": [], "athlete_id": aid}).json()["id"]
    v = client.post("/api/videos", headers=auth(A), json={"url": VID.format(1), "workout_id": wid, "exercise_name": "Sentadilla", "exercise_key": "0"}).json()
    assert path(to(sent, "movil-entrenador")[-1]["url"]) == f"/workout-summary?id={wid}&focus=videos"
    client.post(f"/api/videos/{v['id']}/comments", headers=auth(T), json={"text": "Rodillas fuera"})
    assert path(to(sent, "movil-ana")[-1]["url"]) == f"/workout-summary?id={wid}&focus=videos"
    # Sesión nueva / cambiada → su detalle; varias o quitada → calendario
    assert path(to(sent, "movil-ana")[0]["url"]) == f"/workout-summary?id={wid}"
    client.put(f"/api/workouts/{wid}", headers=auth(T), json={"date": (date.today() + timedelta(days=2)).isoformat()})
    assert path(to(sent, "movil-ana")[-1]["url"]) == f"/workout-summary?id={wid}"
    client.post("/api/workouts/bulk", headers=auth(T), json={"workouts": [
        {"title": "B", "date": TODAY, "exercises": [], "athlete_id": aid}, {"title": "C", "date": TODAY, "exercises": [], "athlete_id": aid}]})
    assert path(to(sent, "movil-ana")[-1]["url"]) == "/calendar"
    client.delete(f"/api/workouts/{wid}", headers=auth(T))
    assert path(to(sent, "movil-ana")[-1]["url"]) == "/calendar"


def test_wellness_detail(client, world):
    T, A, aid = world["trainer"], world["athlete"], world["athlete_id"]
    for i in range(20):
        d = (date.today() - timedelta(days=i)).isoformat()
        client.post("/api/wellness", headers=auth(A), json={"date": d, "fatigue": 1 + i % 5, "stress": 2, "sleep_quality": 3, "soreness": 2, "sleep_hours": "7", "discomforts": {"Rodillas": "leve"} if i == 3 else {}, "notes": f"día {i}"})
    d3 = (date.today() - timedelta(days=3)).isoformat()
    r = client.get(f"/api/wellness/detail?athlete_id={aid}&date={d3}", headers=auth(T)).json()
    assert r["entry"]["date"] == d3 and r["entry"]["discomforts"] == {"Rodillas": "leve"} and r["entry"]["notes"] == "día 3"
    assert len(r["history"]) == 14 and r["history"][0]["date"] == d3 and all(h["date"] <= d3 for h in r["history"])
    assert r["athlete"]["name"] == "Ana" and "password" not in r["athlete"] and "email" not in r["athlete"]
    latest = client.get(f"/api/wellness/detail?athlete_id={aid}", headers=auth(T)).json()
    assert latest["entry"]["date"] == TODAY
    assert client.get(f"/api/wellness/detail?athlete_id={aid}", headers=auth(A)).status_code == 200
    other = client.post("/api/auth/register", json={"email": "coach.b@test.com", "password": "secret123", "name": "B"}).json()["token"]
    assert client.get(f"/api/wellness/detail?athlete_id={aid}", headers=auth(other)).status_code in (403, 404)


def test_long_video_in_parts_kept_together_and_notified_once(client, world, sent, cloud):
    T, A, aid = world["trainer"], world["athlete"], world["athlete_id"]
    wid = client.post("/api/workouts", headers=auth(T), json={"title": "Fuerza", "date": TODAY, "exercises": [], "athlete_id": aid}).json()["id"]
    before = len(to(sent, "movil-entrenador"))
    for n in (1, 2, 3):
        r = client.post("/api/videos", headers=auth(A), json={"url": VID.format(f"g1_{n}"), "workout_id": wid, "exercise_name": "Sentadilla", "exercise_key": "0", "group_id": "g1", "part": n, "parts": 3})
        assert r.status_code == 200 and r.json()["part"] == n and r.json()["parts"] == 3
    vids = client.get(f"/api/videos?workout_id={wid}", headers=auth(T)).json()
    assert [v["part"] for v in vids] == [1, 2, 3] and {v["group_id"] for v in vids} == {"g1"}  # juntas y en orden
    notes = to(sent, "movil-entrenador")[before:]
    assert len(notes) == 1 and "(3 partes)" in notes[0]["body"]
    # Grabarlo otra vez (otro grupo) sustituye a las tres partes anteriores
    client.post("/api/videos", headers=auth(A), json={"url": VID.format("nuevo"), "workout_id": wid, "exercise_name": "Sentadilla", "exercise_key": "0"})
    vids = client.get(f"/api/videos?workout_id={wid}", headers=auth(T)).json()
    assert [v["url"] for v in vids] == [VID.format("nuevo")] and sorted(cloud) == ["clip_g1_1", "clip_g1_2", "clip_g1_3"]


def test_delete_one_and_all_notifications_only_own(client, world, sent):
    T, A, aid = world["trainer"], world["athlete"], world["athlete_id"]
    for title in ("Lunes", "Martes", "Miércoles"):
        client.post("/api/workouts", headers=auth(T), json={"title": title, "date": TODAY, "exercises": [], "athlete_id": aid})
    items = inbox(client, A)["items"]
    assert len(items) == 3
    # Nadie puede borrar avisos de otra persona
    assert client.delete(f"/api/notifications/{items[0]['id']}", headers=auth(T)).status_code == 404
    # Borrar uno
    r = client.delete(f"/api/notifications/{items[0]['id']}", headers=auth(A))
    assert r.status_code == 200 and r.json() == {"status": "deleted", "unread": 2}
    assert [i["id"] for i in inbox(client, A)["items"]] == [i["id"] for i in items[1:]]
    assert client.delete(f"/api/notifications/{items[0]['id']}", headers=auth(A)).status_code == 404
    # Borrar todos: solo los suyos (los del entrenador siguen)
    client.put(f"/api/workouts/{items[1]['url'].split('id=')[1].split('&')[0]}", headers=auth(A), json={"completed": True, "completion_data": {"rpe": 6}})
    assert len(inbox(client, T)["items"]) == 1
    assert client.delete("/api/notifications", headers=auth(A)).json() == {"deleted": 2, "unread": 0}
    assert inbox(client, A) == {"items": [], "unread": 0}
    assert len(inbox(client, T)["items"]) == 1
