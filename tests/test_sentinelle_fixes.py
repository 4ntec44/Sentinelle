"""Tests des correctifs Sentinelle alignés sur l'environnement de tests/conftest.py."""
from __future__ import annotations

import time
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import Context, HomeAssistant, ServiceCall
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
    async_mock_service,
)

from custom_components.sentinelle.const import (
    CATEGORY_OPENING,
    CATEGORY_TAMPER,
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


def _register_test_sensor(hass: HomeAssistant, coord, platform: str, unique_id: str, category: str = CATEGORY_OPENING) -> str:
    ent_reg = er.async_get(hass)
    cfg = MockConfigEntry(domain=platform, data={}, title=platform)
    cfg.add_to_hass(hass)
    entry = ent_reg.async_get_or_create(
        "binary_sensor",
        platform,
        unique_id,
        config_entry=cfg,
    )
    coord.sensor_categories[entry.entity_id] = category
    coord.sensor_zones[entry.entity_id] = GARAGE
    return entry.entity_id


async def test_offline_sensor_debounced_60s_and_ignored_if_recovered(
    hass: HomeAssistant, coord, freezer
) -> None:
    coord._startup_grace_until = 0.0
    coord.async_send_push = AsyncMock()
    coord.events.clear()

    eid = _register_test_sensor(hass, coord, "mqtt", "porte_garage_flap")
    hass.states.async_set(eid, "unavailable")
    await coord._async_handle_sensor_unavailable(eid, "unavailable")

    assert not any("hors ligne" in str(e.get("title", "")).lower() for e in coord.events)
    assert coord.async_send_push.await_count == 0

    # Le capteur revient en ligne avant 60 s : aucune alerte ne doit être émise.
    freezer.tick(timedelta(seconds=30))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    hass.states.async_set(eid, "off")
    coord._pending_unavailable_sensors.discard(eid)

    freezer.tick(timedelta(seconds=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert not any("hors ligne" in str(e.get("title", "")).lower() for e in coord.events)
    assert coord.async_send_push.await_count == 0


async def test_offline_sensors_grouped_per_integration(
    hass: HomeAssistant, coord, freezer
) -> None:
    coord._startup_grace_until = 0.0
    coord.logics["jamming_detection_enabled"] = False
    coord.async_send_push = AsyncMock()
    coord.events.clear()
    await arm_both(coord, mode=MODE_AWAY)

    coord.async_send_push.reset_mock()

    mqtt_ids = [
        _register_test_sensor(hass, coord, "mqtt", f"mqtt_capteur_{i}") for i in range(3)
    ]
    zha_ids = [
        _register_test_sensor(hass, coord, "zha", f"zha_capteur_{i}") for i in range(2)
    ]
    for eid in mqtt_ids + zha_ids:
        hass.states.async_set(eid, "unavailable")
        await coord._async_handle_sensor_unavailable(eid, "unavailable")

    # Aucune entrée immédiate avant la fin du délai de 60 s.
    assert not any("hors ligne" in str(e.get("title", "")).lower() for e in coord.events)

    freezer.tick(timedelta(seconds=61))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    offline_events = [e for e in coord.events if "hors ligne" in str(e.get("title", "")).lower()]
    assert len(offline_events) == 2
    titles = {str(e.get("title", "")) for e in offline_events}
    assert any("3 capteurs hors ligne (mqtt)" in t for t in titles)
    assert any("2 capteurs hors ligne (zha)" in t for t in titles)
    assert coord.async_send_push.await_count == 2


async def test_offline_sensor_suppressed_during_startup_then_reported_if_persistent(
    hass: HomeAssistant, coord, freezer
) -> None:
    coord._startup_grace_until = time.monotonic() + 90.0
    coord.async_send_push = AsyncMock()
    coord.events.clear()

    eid = _register_test_sensor(hass, coord, "mqtt", "capteur_boot_persist")
    hass.states.async_set(eid, "unavailable")
    await coord._async_handle_sensor_unavailable(eid, "unavailable")

    # Pendant la période de grâce de démarrage, aucun signalement n'est émis.
    freezer.tick(timedelta(seconds=61))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert not any("hors ligne" in str(e.get("title", "")).lower() for e in coord.events)
    assert coord.async_send_push.await_count == 0
    assert eid in coord._pending_unavailable_sensors

    # Une fois le démarrage terminé, le capteur toujours hors ligne est bien signalé.
    coord._startup_grace_until = 0.0
    freezer.tick(timedelta(seconds=91))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    offline_events = [e for e in coord.events if "hors ligne" in str(e.get("title", "")).lower()]
    assert len(offline_events) == 1
    assert "(mqtt)" in str(offline_events[0].get("detail", ""))


async def test_single_durable_offline_sensor_logged_when_disarmed(
    hass: HomeAssistant, coord, freezer
) -> None:
    coord._startup_grace_until = 0.0
    coord.async_send_push = AsyncMock()
    coord.events.clear()

    eid = _register_test_sensor(hass, coord, "zwave_js", "capteur_brouillage")
    hass.states.async_set(eid, "unavailable")
    await coord._async_handle_sensor_unavailable(eid, "unavailable")

    freezer.tick(timedelta(seconds=61))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    offline_events = [e for e in coord.events if "hors ligne" in str(e.get("title", "")).lower()]
    assert len(offline_events) == 1
    assert offline_events[0].get("severity") == "warning"
    assert coord.async_send_push.await_count == 0


async def test_real_tamper_detected_triggers_immediately_during_startup_grace(
    hass: HomeAssistant, coord
) -> None:
    coord._startup_grace_until = time.monotonic() + 90.0
    coord.async_trigger = AsyncMock()

    eid = _register_test_sensor(hass, coord, "mqtt", "sabotage_couvercle", category=CATEGORY_TAMPER)
    hass.states.async_set(eid, "unavailable")
    old_state = hass.states.get(eid)
    hass.states.async_set(eid, "detected")
    new_state = hass.states.get(eid)

    event = type("Evt", (), {"data": {"entity_id": eid, "old_state": old_state, "new_state": new_state}})()
    coord._async_on_sensor_change(event)
    await hass.async_block_till_done()

    assert coord.async_trigger.await_count == 1
    assert coord.async_trigger.await_args.kwargs.get("category") == CATEGORY_TAMPER
    assert coord.async_trigger.await_args.kwargs.get("is_24h") is True


async def test_capteur_tardif_attend_ses_60_secondes(hass, coord, freezer) -> None:
    coord._startup_grace_until = 0.0
    coord.events.clear()
    a = _register_test_sensor(hass, coord, "mqtt", "tardif_a")
    b = _register_test_sensor(hass, coord, "mqtt", "tardif_b")

    async def drop(eid):
        hass.states.async_set(eid, "unavailable")
        await coord._async_handle_sensor_unavailable(eid, "unavailable")

    async def step(seconds):
        freezer.tick(timedelta(seconds=seconds))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()

    await drop(a)
    await step(55)
    await drop(b)
    await step(6)
    offline = [e for e in coord.events if "hors ligne" in str(e.get("title", "")).lower()]
    assert len(offline) == 1
    hass.states.async_set(b, "off")
    await step(60)
    offline = [e for e in coord.events if "hors ligne" in str(e.get("title", "")).lower()]
    assert len(offline) == 1


async def test_short_outage_logged_in_diagnostic_without_notification(
    hass: HomeAssistant, coord, freezer
) -> None:
    coord._startup_grace_until = 0.0
    coord.async_send_push = AsyncMock()
    coord.events.clear()
    coord.diagnostic_events.clear()

    eid = _register_test_sensor(hass, coord, "zwave_js", "zwave_micro_coupure")
    hass.states.async_set(eid, "unavailable")
    old_state = hass.states.get(eid)
    await coord._async_handle_sensor_unavailable(eid, "unavailable")

    freezer.tick(timedelta(seconds=15))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    hass.states.async_set(eid, "off")
    new_state = hass.states.get(eid)
    event = type("Evt", (), {"data": {"entity_id": eid, "old_state": old_state, "new_state": new_state}})()
    coord._async_on_sensor_change(event)

    freezer.tick(timedelta(seconds=50))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert not any("hors ligne" in str(e.get("title", "")).lower() for e in coord.events)
    assert coord.async_send_push.await_count == 0
    diag = [e for e in coord.diagnostic_events if e.get("type") == "sensor_offline_short"]
    assert len(diag) == 1
    assert "15 s" in str(diag[0].get("detail", ""))
    assert "(zwave_js)" in str(diag[0].get("detail", ""))


