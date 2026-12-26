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
