"""Tests des correctifs Sentinelle alignés sur l'environnement de tests/conftest.py."""
from __future__ import annotations

from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import Context, HomeAssistant, ServiceCall
from homeassistant.exceptions import Unauthorized
from pytest_homeassistant_custom_component.common import (
    async_fire_time_changed,
    async_mock_service,
)

from custom_components.sentinelle.const import (
    DOMAIN,
    MODE_AWAY,
    SERVICE_SET_MODE_CONFIG,
    SERVICE_SET_SENSOR_RULE,
    SIREN_SILENT,
    STATE_ARMED_AWAY,
    STATE_ARMED_HOME,
    STATE_DISARMED,
    STATE_PARTIALLY_ARMED,
    STATE_TRIGGERED,
)

from .conftest import CODE, GARAGE, MAISON, arm_both, zone

JARDIN = "zone_jardin"


async def test_multi_zone_disarm_after_trigger_keeps_maison_armed(hass: HomeAssistant, coord, freezer) -> None:
    turn_on = async_mock_service(hass, "siren", "turn_on")
    turn_off = async_mock_service(hass, "siren", "turn_off")
    coord.custom_sirens = [{"entity_id": "siren.interieure", "location": "interior"}]
    coord.siren_durations = {"siren.interieure": 30}
    coord.logics["disarm_after_trigger"] = True
    coord.async_execute_trigger_actions = AsyncMock()

    await arm_both(coord)
    await coord.async_trigger("Ouverture porte garage", sensor_name="Porte Garage", zone_id=GARAGE)
    assert coord.alarm_state == STATE_TRIGGERED
    assert zone(coord, GARAGE) == STATE_TRIGGERED
    assert zone(coord, MAISON) == STATE_ARMED_HOME
    assert turn_on

    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert zone(coord, GARAGE) == STATE_DISARMED
    assert zone(coord, MAISON) == STATE_ARMED_HOME
    assert coord.alarm_state == STATE_PARTIALLY_ARMED
    assert turn_off


async def test_multi_zone_disarm_after_trigger_disarms_all_triggered_zones_only(
    hass: HomeAssistant, coord, freezer
) -> None:
    async_mock_service(hass, "siren", "turn_on")
    async_mock_service(hass, "siren", "turn_off")
    coord.custom_sirens = [{"entity_id": "siren.interieure", "location": "interior"}]
    coord.siren_durations = {"siren.interieure": 30}
    coord.logics["disarm_after_trigger"] = True
    coord.async_execute_trigger_actions = AsyncMock()

    ok, msg = await coord.async_handle_ui_action(
        "update_zones_persons",
        {
            "alarmZones": [
                {"id": MAISON, "name": "Maison"},
                {"id": GARAGE, "name": "Garage"},
                {"id": JARDIN, "name": "Jardin"},
            ]
        },
    )
    assert ok, msg
    for zid in (MAISON, GARAGE, JARDIN):
        ok, msg = await coord.async_arm_zone(zid, MODE_AWAY, code=CODE)
        assert ok, msg

    await coord.async_trigger("Intrusion garage", sensor_name="Garage", zone_id=GARAGE)
    await coord.async_trigger("Intrusion jardin", sensor_name="Jardin", zone_id=JARDIN)

    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert zone(coord, GARAGE) == STATE_DISARMED
    assert zone(coord, JARDIN) == STATE_DISARMED
    assert zone(coord, MAISON) == STATE_ARMED_AWAY
    assert coord.alarm_state == STATE_PARTIALLY_ARMED


async def test_global_trigger_disarm_after_trigger_disarms_globally(
    hass: HomeAssistant, coord, freezer
) -> None:
    async_mock_service(hass, "siren", "turn_on")
    async_mock_service(hass, "siren", "turn_off")
    coord.custom_sirens = [{"entity_id": "siren.interieure", "location": "interior"}]
    coord.siren_durations = {"siren.interieure": 30}
    coord.logics["disarm_after_trigger"] = True
    coord.zone_states = {}
    coord.alarm_state = STATE_ARMED_AWAY
    coord.target_mode = MODE_AWAY
    coord.async_execute_trigger_actions = AsyncMock()

    await coord.async_trigger("Déclenchement Panic", sensor_name="Bouton Panic", is_24h=True)
    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert coord.alarm_state == STATE_DISARMED


async def test_disarm_after_trigger_disabled_keeps_triggered(
    hass: HomeAssistant, coord, freezer
) -> None:
    async_mock_service(hass, "siren", "turn_on")
    async_mock_service(hass, "siren", "turn_off")
    coord.custom_sirens = [{"entity_id": "siren.interieure", "location": "interior"}]
    coord.siren_durations = {"siren.interieure": 30}
    coord.logics["disarm_after_trigger"] = False
    coord.async_execute_trigger_actions = AsyncMock()

    await arm_both(coord)
    await coord.async_trigger("Intrusion garage", sensor_name="Garage", zone_id=GARAGE)
    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert coord.alarm_state == STATE_TRIGGERED
    assert zone(coord, GARAGE) == STATE_TRIGGERED
    events = [call.args[0] for call in coord.async_execute_trigger_actions.await_args_list]
    assert "trigger_cleared" in events


async def test_silent_siren_schedules_fallback_auto_disarm_when_enabled(
    hass: HomeAssistant, coord, freezer
) -> None:
    turn_on = async_mock_service(hass, "siren", "turn_on")
    coord.custom_sirens = [{"entity_id": "siren.interieure", "location": "interior"}]
    coord.siren_durations = {"siren.interieure": 30}
    coord.logics["disarm_after_trigger"] = True
    coord.mode_configs[MODE_AWAY]["siren_policy"] = SIREN_SILENT
    coord.async_execute_trigger_actions = AsyncMock()

    await arm_both(coord, mode=MODE_AWAY)
    await coord.async_trigger(
        "Ouverture silencieuse garage",
        sensor_name="Porte Garage",
        zone_id=GARAGE,
        mode=MODE_AWAY,
    )
    assert coord._silent_trigger_stop_unsub is not None
    assert not turn_on

    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert zone(coord, GARAGE) == STATE_DISARMED
    assert zone(coord, MAISON) == STATE_ARMED_AWAY
    assert coord.alarm_state == STATE_PARTIALLY_ARMED


async def test_no_sirens_configured_schedules_fallback_auto_disarm(
    hass: HomeAssistant, coord, freezer
) -> None:
    coord.custom_sirens = []
    coord.siren_durations = {"siren.interieure": 30}
    coord.logics["disarm_after_trigger"] = True
    coord.async_execute_trigger_actions = AsyncMock()

    await arm_both(coord, mode=MODE_AWAY)
    await coord.async_trigger(
        "Intrusion sans sirène",
        sensor_name="Capteur Garage",
        zone_id=GARAGE,
        mode=MODE_AWAY,
    )
    assert coord._silent_trigger_stop_unsub is not None

    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert zone(coord, GARAGE) == STATE_DISARMED
    assert zone(coord, MAISON) == STATE_ARMED_AWAY


async def test_silent_siren_without_disarm_after_trigger_has_no_timer(coord) -> None:
    coord.logics["disarm_after_trigger"] = False
    coord.mode_configs[MODE_AWAY]["siren_policy"] = SIREN_SILENT
    coord.async_execute_trigger_actions = AsyncMock()

    await arm_both(coord, mode=MODE_AWAY)
    await coord.async_trigger(
        "Intrusion silencieuse",
        sensor_name="Porte Garage",
        zone_id=GARAGE,
        mode=MODE_AWAY,
    )
    assert coord._silent_trigger_stop_unsub is None


async def test_camera_fallback_catches_record_error_with_blocking_true(
    hass: HomeAssistant,
    coord,
    caplog: pytest.LogCaptureFixture,
) -> None:
    coord.alarm_state = STATE_TRIGGERED
    coord._get_camera_capture_mode = lambda _cam: "video"

    async def _failing_record(_call: ServiceCall) -> None:
        raise RuntimeError("disk full")

    hass.services.async_register("camera", "record", _failing_record)

    with (
        patch("custom_components.sentinelle.coordinator.os.makedirs"),
        patch.object(type(hass.services), "async_call", autospec=True, side_effect=type(hass.services).async_call) as spy_call,
    ):
        await coord._async_start_camera_on_motion("camera.garage")
        await hass.async_block_till_done()

    assert "camera.garage" not in coord._recording_cameras
    record_calls = [call for call in spy_call.call_args_list if call.args[1:3] == ("camera", "record")]
    assert len(record_calls) == 1
    assert record_calls[0].kwargs.get("blocking") is True
    assert "disk full" in caplog.text


async def test_camera_fallback_handles_already_recording(
    hass: HomeAssistant,
    coord,
    caplog: pytest.LogCaptureFixture,
) -> None:
    coord.alarm_state = STATE_TRIGGERED
    coord._get_camera_capture_mode = lambda _cam: "video"

    async def _already_recording(_call: ServiceCall) -> None:
        raise RuntimeError("Camera is already recording")

    hass.services.async_register("camera", "record", _already_recording)

    with patch("custom_components.sentinelle.coordinator.os.makedirs"):
        await coord._async_start_camera_on_motion("camera.entree")
        await hass.async_block_till_done()

    assert "camera.entree" not in coord._recording_cameras
    assert "Échec camera.record" not in caplog.text


async def test_render_announcement_rule_replaces_all_variables_single_and_double_braces(coord) -> None:
    coord.tts_rules["custom_single"] = {
        "enabled": True,
        "template": "Alerte {sensor} dans {room} mode {mode} par {actor} ({delay}s)",
    }
    coord.tts_rules["custom_double"] = {
        "enabled": True,
        "template": "Alerte {{sensor}} dans {{room}} mode {{mode}} par {{actor}} ({{delay}}s)",
    }
    coord.tts_rules["custom_unknown"] = {
        "enabled": True,
        "template": "Intrusion {sensor} ({room}) [{unknown}]",
    }

    rendered_single = coord._render_announcement_rule(
        "custom_single",
        sensor="Porte Garage",
        room="Garage",
        mode="Absent",
        actor="Xavier",
        delay=15,
    )
    assert rendered_single == "Alerte Porte Garage dans Garage mode Absent par Xavier (15s)"
    assert "{" not in rendered_single

    rendered_double = coord._render_announcement_rule(
        "custom_double",
        sensor="Détecteur Fumée",
        room="Cuisine",
        mode="Nuit",
        actor="Système",
        delay=0,
    )
    assert rendered_double == "Alerte Détecteur Fumée dans Cuisine mode Nuit par Système (0s)"
    assert "{" not in rendered_double

    rendered_unknown = coord._render_announcement_rule(
        "custom_unknown",
        sensor="Baie vitrée",
        room="Salon",
    )
    assert "Baie vitrée" in rendered_unknown
    assert "Salon" in rendered_unknown
    assert "{sensor}" not in rendered_unknown
    assert "{room}" not in rendered_unknown


async def test_services_require_admin_for_sensor_rule_and_mode_config(
    hass: HomeAssistant,
    coord,
    hass_admin_user,
    hass_read_only_user,
) -> None:
    coord.async_set_sensor_mode_rule = AsyncMock()
    coord.async_set_mode_config = AsyncMock()

    for srv, payload in (
        (
            SERVICE_SET_SENSOR_RULE,
            {"entity_id": "binary_sensor.porte", "mode": MODE_AWAY, "behavior": "instant"},
        ),
        (SERVICE_SET_MODE_CONFIG, {"mode": MODE_AWAY, "exit_delay": 10}),
    ):
        with pytest.raises(Unauthorized):
            await hass.services.async_call(
                DOMAIN,
                srv,
                payload,
                blocking=True,
                context=Context(user_id=hass_read_only_user.id),
            )

        with pytest.raises(Unauthorized):
            await hass.services.async_call(
                DOMAIN,
                srv,
                payload,
                blocking=True,
                context=Context(user_id="unknown-user-id"),
            )

        await hass.services.async_call(
            DOMAIN,
            srv,
            payload,
            blocking=True,
            context=Context(user_id=hass_admin_user.id),
        )

        # Automatisation / script système (user_id=None) autorisé
        await hass.services.async_call(
            DOMAIN,
            srv,
            payload,
            blocking=True,
            context=Context(user_id=None),
        )

    assert coord.async_set_sensor_mode_rule.await_count == 2
    assert coord.async_set_mode_config.await_count == 2


async def test_websocket_commands_enforce_require_admin(
    hass: HomeAssistant,
    coord,
    hass_ws_client,
    hass_read_only_user,
) -> None:
    coord.async_set_sensor_mode_rule = AsyncMock()
    coord.async_set_mode_config = AsyncMock()

    refresh_token = await hass.auth.async_create_refresh_token(hass_read_only_user, "http://example.com/")
    non_admin_token = hass.auth.async_create_access_token(refresh_token)
    non_admin_client = await hass_ws_client(hass, access_token=non_admin_token)

    await non_admin_client.send_json(
        {
            "id": 1,
            "type": f"{DOMAIN}/update_sensor_rule",
            "entity_id": "binary_sensor.porte",
            "mode": MODE_AWAY,
            "behavior": "instant",
        }
    )
    res_rule = await non_admin_client.receive_json()
    assert res_rule["success"] is False
    assert res_rule["error"]["code"] == "unauthorized"

    await non_admin_client.send_json(
        {
            "id": 2,
            "type": f"{DOMAIN}/update_mode_config",
            "mode": MODE_AWAY,
            "exit_delay": 10,
        }
    )
    res_mode = await non_admin_client.receive_json()
    assert res_mode["success"] is False
    assert res_mode["error"]["code"] == "unauthorized"

    admin_client = await hass_ws_client(hass)
    await admin_client.send_json(
        {
            "id": 3,
            "type": f"{DOMAIN}/update_sensor_rule",
            "entity_id": "binary_sensor.porte",
            "mode": MODE_AWAY,
            "behavior": "instant",
        }
    )
    res_admin_rule = await admin_client.receive_json()
    assert res_admin_rule["success"] is True

    await admin_client.send_json(
        {
            "id": 4,
            "type": f"{DOMAIN}/update_mode_config",
            "mode": MODE_AWAY,
            "exit_delay": 10,
        }
    )
    res_admin_mode = await admin_client.receive_json()
    assert res_admin_mode["success"] is True

    assert coord.async_set_sensor_mode_rule.await_count == 1
    assert coord.async_set_mode_config.await_count == 1
