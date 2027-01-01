"""Non-régression des défauts déjà corrigés."""
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.sentinelle.const import STATE_TRIGGERED


async def test_journaux_separes(coord):
    coord._append_event("info", "Média supprimé", "x.mp4", "Médias")
    assert not any(e.get("title") == "Média supprimé" for e in coord.events)


async def test_enregistrement_camera_en_etat_recording(hass, coord, monkeypatch):
    """Une caméra Frigate reste « recording » : camera.record doit quand même partir."""
    hass.states.async_set("camera.garage", "recording")
    calls = async_mock_service(hass, "camera", "record")
    sent = []

    async def fake_sleep(_):
        sent.append(1)
        coord.alarm_state = "disarmed"

    monkeypatch.setattr("custom_components.sentinelle.coordinator.asyncio.sleep", fake_sleep)
    coord.alarm_state = STATE_TRIGGERED
    await coord._async_start_camera_on_motion("camera.garage")
    for task in list(coord._recording_tasks.values()):
        await task
    assert calls


async def test_enregistrement_distant_sans_stockage_local(coord, monkeypatch):
    """Sans stockage local actif, le transit utilise _tmp sous /media/sentinelle (pas /tmp) et conserve les échecs."""
    coord.storage_config["local"]["enabled"] = False
    coord.storage_config["local"]["folder"] = "/media/sentinelle"
    coord.storage_config["webdav"]["enabled"] = True
    coord.storage_config["webdav"]["url"] = "https://cloud.example.local/remote.php/webdav/"

    staging = coord._get_staging_dir(coord.storage_config["local"]["folder"])
    assert staging == "/media/sentinelle/_tmp"
    assert coord._is_staging_path("/media/sentinelle/_tmp/sentinelle_test.mp4") is True
    assert coord._is_staging_path("/media/sentinelle/sentinelle_test.mp4") is False

    def fail_upload(*_args, **_kwargs):
        raise OSError("réseau indisponible")

    monkeypatch.setattr(coord, "_upload_webdav_file_sync", fail_upload)
    ok = await coord._async_upload_file_to_remotes(
        "/media/sentinelle/_tmp/sentinelle_test.mp4", "sentinelle_test.mp4"
    )
    assert ok is False
    assert any(
        u.get("filename") == "sentinelle_test.mp4"
        for u in coord.pending_network_queue.get("uploads", [])
    )
