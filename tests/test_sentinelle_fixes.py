"""Tests unitaires ciblés pour les correctifs Sentinelle (multi-zones, sirène silencieuse, caméra, TTS, droits admin)."""
from __future__ import annotations

import asyncio
import importlib
import sys
import types
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _install_ha_stubs() -> None:
    """Installe des stubs Home Assistant minimaux si pytest/unittest tourne hors environnement HA."""
    if "homeassistant" in sys.modules:
        return

    ha = types.ModuleType("homeassistant")
    core = types.ModuleType("homeassistant.core")
    config_entries = types.ModuleType("homeassistant.config_entries")
    exceptions = types.ModuleType("homeassistant.exceptions")
    const = types.ModuleType("homeassistant.const")
    helpers = types.ModuleType("homeassistant.helpers")
    helpers_event = types.ModuleType("homeassistant.helpers.event")
    helpers_storage = types.ModuleType("homeassistant.helpers.storage")
    helpers_area = types.ModuleType("homeassistant.helpers.area_registry")
    helpers_device = types.ModuleType("homeassistant.helpers.device_registry")
    helpers_entity = types.ModuleType("homeassistant.helpers.entity_registry")
    helpers_dispatcher = types.ModuleType("homeassistant.helpers.dispatcher")
    helpers_cv = types.ModuleType("homeassistant.helpers.config_validation")
    components = types.ModuleType("homeassistant.components")
    comp_ws = types.ModuleType("homeassistant.components.websocket_api")
    comp_frontend = types.ModuleType("homeassistant.components.frontend")
    comp_panel_custom = types.ModuleType("homeassistant.components.panel_custom")
    comp_http = types.ModuleType("homeassistant.components.http")
    aiohttp = types.ModuleType("aiohttp")
    aiohttp_web = types.ModuleType("aiohttp.web")
    vol = types.ModuleType("voluptuous")

    class HomeAssistant:
        pass

    class Event:
        def __init__(self, data: dict[str, Any] | None = None) -> None:
            self.data = data or {}

    class ServiceCall:
        def __init__(self, data: dict[str, Any] | None = None, context: Any = None) -> None:
            self.data = data or {}
            self.context = context

    class ConfigEntry:
        pass

    class Unauthorized(Exception):
        def __init__(self, context: Any = None, **kwargs: Any) -> None:
            super().__init__("Unauthorized")
            self.context = context

    class _FakeStore:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def async_load(self) -> Any:
            return None

        async def async_save(self, data: Any) -> None:
            return None

    core.CALLBACK_TYPE = Any
    core.Event = Event
    core.HomeAssistant = HomeAssistant
    core.ServiceCall = ServiceCall
    core.callback = lambda fn: fn

    config_entries.ConfigEntry = ConfigEntry
    exceptions.Unauthorized = Unauthorized

    class Platform:
        ALARM_CONTROL_PANEL = "alarm_control_panel"
        BUTTON = "button"
        SENSOR = "sensor"
        SWITCH = "switch"

    const.Platform = Platform
    const.__version__ = "2025.1.0"

    helpers_event.scheduled_callbacks = []

    def _fake_async_call_later(hass: Any, delay: Any, action: Any) -> Any:
        entry = {"delay": delay, "action": action, "cancelled": False}
        helpers_event.scheduled_callbacks.append(entry)

        def _unsub() -> None:
            entry["cancelled"] = True

        return _unsub

    def _fake_async_track_time_interval(hass: Any, action: Any, interval: Any) -> Any:
        def _unsub() -> None:
            return None

        return _unsub

    def _fake_async_track_state_change_event(hass: Any, entity_ids: Any, action: Any) -> Any:
        def _unsub() -> None:
            return None

        return _unsub

    helpers_event.async_call_later = _fake_async_call_later
    helpers_event.async_track_time_interval = _fake_async_track_time_interval
    helpers_event.async_track_state_change_event = _fake_async_track_state_change_event
    helpers_storage.Store = _FakeStore
    helpers_area.async_get = lambda hass: types.SimpleNamespace(async_get_area=lambda aid: None, areas={})
    helpers_device.async_get = lambda hass: types.SimpleNamespace(async_get=lambda did: None, devices={})
    helpers_entity.async_get = lambda hass: types.SimpleNamespace(async_get=lambda eid: None, entities={})
    helpers_dispatcher.async_dispatcher_send = lambda *args, **kwargs: None
    helpers_cv.string = str
    helpers_cv.boolean = bool
    helpers_cv.entity_id = str
    helpers_cv.positive_int = int

    def _ws_command(schema: Any) -> Any:
        def _dec(fn: Any) -> Any:
            fn._ws_schema = schema
            return fn

        return _dec

    def _require_admin(fn: Any) -> Any:
        fn._require_admin = True
        return fn

    comp_ws.ActiveConnection = Any
    comp_ws.websocket_command = _ws_command
    comp_ws.require_admin = _require_admin
    comp_ws.async_response = lambda fn: fn
    comp_ws.async_register_command = lambda hass, fn: hass._ws_commands.append(fn)

    comp_frontend.async_register_built_in_panel = lambda *args, **kwargs: None
    comp_frontend.async_remove_panel = lambda *args, **kwargs: None
    comp_panel_custom.async_register_panel = lambda *args, **kwargs: None

    class HomeAssistantView:
        pass

    comp_http.HomeAssistantView = HomeAssistantView
    comp_http.StaticPathConfig = lambda *args, **kwargs: (args, kwargs)

    aiohttp.web = aiohttp_web
    aiohttp_web.Request = Any
    aiohttp_web.Response = Any
    aiohttp_web.FileResponse = Any
    aiohttp_web.HTTPNotFound = Exception
    aiohttp_web.HTTPForbidden = Exception

    vol.Schema = lambda schema: schema
    vol.Required = lambda key, default=None: key
    vol.Optional = lambda key, default=None: key
    vol.In = lambda values: values
    vol.Coerce = lambda t: t
    vol.All = lambda *args: args
    vol.Any = lambda *args: args
    vol.Range = lambda **kwargs: kwargs

    components.frontend = comp_frontend
    components.panel_custom = comp_panel_custom
    components.websocket_api = comp_ws
    helpers.area_registry = helpers_area
    helpers.device_registry = helpers_device
    helpers.entity_registry = helpers_entity
    helpers.config_validation = helpers_cv

    modules = {
        "homeassistant": ha,
        "homeassistant.core": core,
        "homeassistant.config_entries": config_entries,
        "homeassistant.exceptions": exceptions,
        "homeassistant.const": const,
        "homeassistant.helpers": helpers,
        "homeassistant.helpers.event": helpers_event,
        "homeassistant.helpers.storage": helpers_storage,
        "homeassistant.helpers.area_registry": helpers_area,
        "homeassistant.helpers.device_registry": helpers_device,
        "homeassistant.helpers.entity_registry": helpers_entity,
        "homeassistant.helpers.dispatcher": helpers_dispatcher,
        "homeassistant.helpers.config_validation": helpers_cv,
        "homeassistant.components": components,
        "homeassistant.components.websocket_api": comp_ws,
        "homeassistant.components.frontend": comp_frontend,
        "homeassistant.components.panel_custom": comp_panel_custom,
        "homeassistant.components.http": comp_http,
        "aiohttp": aiohttp,
        "aiohttp.web": aiohttp_web,
        "voluptuous": vol,
    }
    sys.modules.update(modules)


_install_ha_stubs()

const_mod = importlib.import_module("custom_components.sentinelle.const")
coord_mod = importlib.import_module("custom_components.sentinelle.coordinator")
init_mod = importlib.import_module("custom_components.sentinelle")
helpers_event = sys.modules["homeassistant.helpers.event"]
Unauthorized = sys.modules["homeassistant.exceptions"].Unauthorized


class _FakeServices:
    def __init__(self) -> None:
        self.handlers: dict[tuple[str, str], Any] = {}
        self.calls: list[dict[str, Any]] = []
        self.available: set[tuple[str, str]] = {
            ("siren", "turn_on"),
            ("siren", "turn_off"),
            ("camera", "record"),
            ("camera", "snapshot"),
        }
        self.side_effects: dict[tuple[str, str], Exception] = {}

    def has_service(self, domain: str, service: str) -> bool:
        return (domain, service) in self.available or (domain, service) in self.handlers

    def async_register(self, domain: str, service: str, handler: Any, schema: Any = None) -> None:
        self.handlers[(domain, service)] = handler
        self.available.add((domain, service))

    async def async_call(
        self,
        domain: str,
        service: str,
        data: dict[str, Any] | None = None,
        blocking: bool = False,
    ) -> None:
        self.calls.append(
            {"domain": domain, "service": service, "data": dict(data or {}), "blocking": blocking}
        )
        err = self.side_effects.get((domain, service))
        if err is not None:
            raise err


class _FakeStates:
    def __init__(self) -> None:
        self._states: dict[str, Any] = {}

    def get(self, entity_id: str) -> Any:
        return self._states.get(entity_id)

    def async_all(self, domain: str | None = None) -> list[Any]:
        return list(self._states.values())


class _FakeHass:
    def __init__(self) -> None:
        self.services = _FakeServices()
        self.states = _FakeStates()
        self.data: dict[str, Any] = {const_mod.DOMAIN: {}}
        self._ws_commands: list[Any] = []
        self.created_tasks: list[asyncio.Task[Any]] = []
        self._users: dict[str, Any] = {}
        self.auth = types.SimpleNamespace(async_get_user=self._async_get_user)

    async def _async_get_user(self, user_id: str) -> Any:
        return self._users.get(user_id)

    def async_create_task(self, coro: Any) -> asyncio.Task[Any]:
        task = asyncio.create_task(coro)
        self.created_tasks.append(task)
        return task

    async def async_add_executor_job(self, func: Any, *args: Any) -> Any:
        return func(*args)


def _make_coordinator(hass: _FakeHass | None = None) -> Any:
    hass = hass or _FakeHass()
    entry = types.SimpleNamespace(entry_id="test_entry", data={}, options={})
    coord = coord_mod.SentinelleCoordinator(hass, entry)
    coord._async_save = AsyncMock()
    coord._notify_entities = lambda: None
    coord.async_send_push = AsyncMock()
    coord.async_announce_tts = AsyncMock()
    coord.async_execute_trigger_actions = AsyncMock()
    coord._stop_alarm_recording = lambda: None
    coord.storage_config = {
        "local": {"enabled": False},
        "webdav": {"enabled": False},
        "ftp": {"enabled": False},
        "samba": {"enabled": False},
    }
    coord.custom_sirens = [{"entity_id": "siren.interieure", "location": "interior"}]
    coord.siren_durations = {"siren.interieure": 30}
    coord.alarm_zones = [
        {"id": "zone_maison", "name": "Maison"},
        {"id": "zone_garage", "name": "Garage"},
        {"id": "zone_jardin", "name": "Jardin"},
    ]
    coord.zone_states = {
        "zone_maison": {
            "id": "zone_maison",
            "name": "Maison",
            "alarm_state": const_mod.STATE_ARMED_AWAY,
            "target_mode": const_mod.MODE_AWAY,
            "countdown_remaining": 0,
            "trigger_reason": None,
        },
        "zone_garage": {
            "id": "zone_garage",
            "name": "Garage",
            "alarm_state": const_mod.STATE_ARMED_AWAY,
            "target_mode": const_mod.MODE_AWAY,
            "countdown_remaining": 0,
            "trigger_reason": None,
        },
        "zone_jardin": {
            "id": "zone_jardin",
            "name": "Jardin",
            "alarm_state": const_mod.STATE_DISARMED,
            "target_mode": None,
            "countdown_remaining": 0,
            "trigger_reason": None,
        },
    }
    coord.alarm_state = const_mod.STATE_ARMED_AWAY
    coord.target_mode = const_mod.MODE_AWAY
    return coord


class TestSentinelleFixes(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        helpers_event.scheduled_callbacks.clear()

    async def test_multi_zone_disarm_after_trigger_keeps_maison_armed(self) -> None:
        coord = _make_coordinator()
        coord.logics["disarm_after_trigger"] = True

        await coord.async_trigger(
            "Ouverture porte garage",
            sensor_name="Porte Garage",
            zone_id="zone_garage",
            zone_name="Garage",
            mode=const_mod.MODE_AWAY,
        )
        self.assertEqual(coord.alarm_state, const_mod.STATE_TRIGGERED)
        self.assertEqual(coord.zone_states["zone_garage"]["alarm_state"], const_mod.STATE_TRIGGERED)
        self.assertEqual(coord.zone_states["zone_maison"]["alarm_state"], const_mod.STATE_ARMED_AWAY)
        self.assertEqual(len(helpers_event.scheduled_callbacks), 1)

        await helpers_event.scheduled_callbacks[0]["action"](None)

        self.assertEqual(coord.zone_states["zone_garage"]["alarm_state"], const_mod.STATE_DISARMED)
        self.assertEqual(coord.zone_states["zone_maison"]["alarm_state"], const_mod.STATE_ARMED_AWAY)
        self.assertEqual(coord.alarm_state, const_mod.STATE_PARTIALLY_ARMED)

    async def test_multi_zone_disarm_after_trigger_disarms_all_triggered_zones_only(self) -> None:
        coord = _make_coordinator()
        coord.logics["disarm_after_trigger"] = True
        coord.zone_states["zone_jardin"]["alarm_state"] = const_mod.STATE_ARMED_AWAY
        coord.zone_states["zone_jardin"]["target_mode"] = const_mod.MODE_AWAY

        await coord.async_trigger("Intrusion garage", sensor_name="Garage", zone_id="zone_garage", zone_name="Garage")
        await coord.async_trigger("Intrusion jardin", sensor_name="Jardin", zone_id="zone_jardin", zone_name="Jardin")

        active_callbacks = [cb for cb in helpers_event.scheduled_callbacks if not cb["cancelled"]]
        self.assertEqual(len(active_callbacks), 1)
        await active_callbacks[0]["action"](None)

        self.assertEqual(coord.zone_states["zone_garage"]["alarm_state"], const_mod.STATE_DISARMED)
        self.assertEqual(coord.zone_states["zone_jardin"]["alarm_state"], const_mod.STATE_DISARMED)
        self.assertEqual(coord.zone_states["zone_maison"]["alarm_state"], const_mod.STATE_ARMED_AWAY)
        self.assertEqual(coord.alarm_state, const_mod.STATE_PARTIALLY_ARMED)

    async def test_global_trigger_disarm_after_trigger_disarms_globally(self) -> None:
        coord = _make_coordinator()
        coord.logics["disarm_after_trigger"] = True
        coord.zone_states = {}

        await coord.async_trigger("Déclenchement Panic", sensor_name="Bouton Panic", is_24h=True)
        await helpers_event.scheduled_callbacks[-1]["action"](None)

        self.assertEqual(coord.alarm_state, const_mod.STATE_DISARMED)

    async def test_disarm_after_trigger_disabled_keeps_triggered(self) -> None:
        coord = _make_coordinator()
        coord.logics["disarm_after_trigger"] = False

        await coord.async_trigger("Intrusion garage", sensor_name="Garage", zone_id="zone_garage", zone_name="Garage")
        await helpers_event.scheduled_callbacks[-1]["action"](None)

        self.assertEqual(coord.alarm_state, const_mod.STATE_TRIGGERED)
        self.assertEqual(coord.zone_states["zone_garage"]["alarm_state"], const_mod.STATE_TRIGGERED)
        events = [call.args[0] for call in coord.async_execute_trigger_actions.await_args_list]
        self.assertIn("trigger_cleared", events)

    async def test_silent_siren_schedules_fallback_auto_disarm_when_enabled(self) -> None:
        coord = _make_coordinator()
        coord.logics["disarm_after_trigger"] = True
        coord.mode_configs[const_mod.MODE_AWAY]["siren_policy"] = const_mod.SIREN_SILENT

        await coord.async_trigger(
            "Ouverture silencieuse garage",
            sensor_name="Porte Garage",
            zone_id="zone_garage",
            zone_name="Garage",
            mode=const_mod.MODE_AWAY,
        )
        self.assertIsNotNone(coord._silent_trigger_stop_unsub)
        self.assertEqual(len(helpers_event.scheduled_callbacks), 1)
        # Aucune sirène ne doit être allumée en politique silencieuse.
        self.assertFalse(
            any(c["domain"] == "siren" and c["service"] == "turn_on" for c in coord.hass.services.calls)
        )

        await helpers_event.scheduled_callbacks[0]["action"](None)

        self.assertEqual(coord.zone_states["zone_garage"]["alarm_state"], const_mod.STATE_DISARMED)
        self.assertEqual(coord.zone_states["zone_maison"]["alarm_state"], const_mod.STATE_ARMED_AWAY)
        self.assertEqual(coord.alarm_state, const_mod.STATE_PARTIALLY_ARMED)

    async def test_no_sirens_configured_schedules_fallback_auto_disarm(self) -> None:
        coord = _make_coordinator()
        coord.custom_sirens = []
        coord.logics["disarm_after_trigger"] = True

        await coord.async_trigger(
            "Intrusion sans sirène",
            sensor_name="Capteur Garage",
            zone_id="zone_garage",
            zone_name="Garage",
            mode=const_mod.MODE_AWAY,
        )
        self.assertIsNotNone(coord._silent_trigger_stop_unsub)
        await helpers_event.scheduled_callbacks[0]["action"](None)

        self.assertEqual(coord.zone_states["zone_garage"]["alarm_state"], const_mod.STATE_DISARMED)
        self.assertEqual(coord.zone_states["zone_maison"]["alarm_state"], const_mod.STATE_ARMED_AWAY)

    async def test_silent_siren_without_disarm_after_trigger_has_no_timer(self) -> None:
        coord = _make_coordinator()
        coord.logics["disarm_after_trigger"] = False
        coord.mode_configs[const_mod.MODE_AWAY]["siren_policy"] = const_mod.SIREN_SILENT

        await coord.async_trigger(
            "Intrusion silencieuse",
            sensor_name="Porte Garage",
            zone_id="zone_garage",
            zone_name="Garage",
            mode=const_mod.MODE_AWAY,
        )
        self.assertIsNone(coord._silent_trigger_stop_unsub)
        self.assertEqual(helpers_event.scheduled_callbacks, [])

    async def test_camera_fallback_catches_record_error_with_blocking_true(self) -> None:
        hass = _FakeHass()
        hass.services.side_effects[("camera", "record")] = RuntimeError("disk full")
        coord = _make_coordinator(hass)
        coord.alarm_state = const_mod.STATE_TRIGGERED
        coord._get_camera_capture_mode = lambda cam: "video"

        await coord._async_start_camera_on_motion("camera.garage")
        await asyncio.gather(*hass.created_tasks)

        self.assertNotIn("camera.garage", coord._recording_cameras)
        record_calls = [c for c in hass.services.calls if c["domain"] == "camera" and c["service"] == "record"]
        self.assertEqual(len(record_calls), 1)
        self.assertTrue(record_calls[0]["blocking"])

    async def test_camera_fallback_handles_already_recording(self) -> None:
        hass = _FakeHass()
        hass.services.side_effects[("camera", "record")] = RuntimeError("Camera is already recording")
        coord = _make_coordinator(hass)
        coord.alarm_state = const_mod.STATE_TRIGGERED
        coord._get_camera_capture_mode = lambda cam: "video"

        await coord._async_start_camera_on_motion("camera.entree")
        await asyncio.gather(*hass.created_tasks)

        self.assertNotIn("camera.entree", coord._recording_cameras)

    async def test_render_announcement_rule_replaces_all_variables_single_and_double_braces(self) -> None:
        coord = _make_coordinator()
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
        self.assertEqual(rendered_single, "Alerte Porte Garage dans Garage mode Absent par Xavier (15s)")
        self.assertNotIn("{", rendered_single)

        rendered_double = coord._render_announcement_rule(
            "custom_double",
            sensor="Détecteur Fumée",
            room="Cuisine",
            mode="Nuit",
            actor="Système",
            delay=0,
        )
        self.assertEqual(rendered_double, "Alerte Détecteur Fumée dans Cuisine mode Nuit par Système (0s)")
        self.assertNotIn("{", rendered_double)

        rendered_unknown = coord._render_announcement_rule(
            "custom_unknown",
            sensor="Baie vitrée",
            room="Salon",
        )
        self.assertIn("Baie vitrée", rendered_unknown)
        self.assertIn("Salon", rendered_unknown)
        self.assertNotIn("{sensor}", rendered_unknown)
        self.assertNotIn("{room}", rendered_unknown)

    async def test_services_require_admin_for_sensor_rule_and_mode_config(self) -> None:
        hass = _FakeHass()
        hass._users["admin_1"] = types.SimpleNamespace(id="admin_1", is_admin=True)
        hass._users["user_1"] = types.SimpleNamespace(id="user_1", is_admin=False)
        coord = _make_coordinator(hass)
        coord.async_set_sensor_mode_rule = AsyncMock()
        coord.async_set_mode_config = AsyncMock()
        hass.data[const_mod.DOMAIN]["entry_1"] = coord

        init_mod._register_services(hass)
        ServiceCall = sys.modules["homeassistant.core"].ServiceCall

        for srv, payload in (
            (
                const_mod.SERVICE_SET_SENSOR_RULE,
                {"entity_id": "binary_sensor.porte", "mode": const_mod.MODE_AWAY, "behavior": "instant"},
            ),
            (const_mod.SERVICE_SET_MODE_CONFIG, {"mode": const_mod.MODE_AWAY, "exit_delay": 10}),
        ):
            handler = hass.services.handlers[(const_mod.DOMAIN, srv)]

            # Utilisateur non-admin refusé
            with self.assertRaises(Unauthorized):
                await handler(ServiceCall(payload, types.SimpleNamespace(user_id="user_1")))

            # Utilisateur inconnu refusé
            with self.assertRaises(Unauthorized):
                await handler(ServiceCall(payload, types.SimpleNamespace(user_id="unknown")))

            # Administrateur autorisé
            await handler(ServiceCall(payload, types.SimpleNamespace(user_id="admin_1")))

            # Automatisation / script (user_id=None) autorisé
            await handler(ServiceCall(payload, types.SimpleNamespace(user_id=None)))

        self.assertEqual(coord.async_set_sensor_mode_rule.await_count, 2)
        self.assertEqual(coord.async_set_mode_config.await_count, 2)

    def test_websocket_commands_enforce_require_admin(self) -> None:
        hass = _FakeHass()
        init_mod._register_websocket_commands(hass)
        by_type = {getattr(fn, "_ws_schema", {}).get("type"): fn for fn in hass._ws_commands}

        for cmd_type in (
            f"{const_mod.DOMAIN}/update_sensor_rule",
            f"{const_mod.DOMAIN}/update_mode_config",
        ):
            self.assertIn(cmd_type, by_type)
            self.assertTrue(getattr(by_type[cmd_type], "_require_admin", False))


if __name__ == "__main__":
    unittest.main()
