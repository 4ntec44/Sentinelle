"""Point d'entrée de l'intégration personnalisée Home Assistant Sentinelle."""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import voluptuous as vol
from aiohttp import web
from homeassistant.components import frontend, panel_custom, websocket_api
from homeassistant.components.http import HomeAssistantView, StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import entity_registry as er

from .const import (
    ARM_MODES,
    DOMAIN,
    FRONTEND_SCRIPT_URL,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL_PATH,
    PLATFORMS,
    SERVICE_ANNOUNCE_TTS,
    SERVICE_PANIC,
    SERVICE_SCAN_RFID,
    SERVICE_SET_MODE_CONFIG,
    SERVICE_SET_SENSOR_RULE,
    SERVICE_SILENCE_SIRENS,
    VALID_BEHAVIORS,
    VALID_SIREN_POLICIES,
)
from .coordinator import SentinelleCoordinator

_LOGGER = logging.getLogger(__name__)
FRONTEND_DIR = Path(__file__).parent / "frontend"


async def async_setup(hass: HomeAssistant, config: dict[str, Any]) -> bool:
    """Initialise les ressources HTTP, le panneau Lovelace JS et l'API WebSocket."""
    hass.data.setdefault(DOMAIN, {})

    if FRONTEND_DIR.exists():
        await hass.http.async_register_static_paths(
            [
                StaticPathConfig(
                    FRONTEND_SCRIPT_URL,
                    str(FRONTEND_DIR / "sentinelle-card.js"),
                    cache_headers=False,
                )
            ]
        )
        frontend.add_extra_js_url(hass, FRONTEND_SCRIPT_URL)

        try:
            await panel_custom.async_register_panel(
                hass,
                webcomponent_name="sentinelle-panel",
                frontend_url_path=PANEL_URL_PATH,
                sidebar_title=PANEL_TITLE,
                sidebar_icon=PANEL_ICON,
                module_url=FRONTEND_SCRIPT_URL,
                require_admin=True,
            )
        except ValueError:
            pass  # Panneau déjà enregistré

    hass.http.register_view(SentinelleMediaView(hass))
    _register_websocket_commands(hass)
    return True


class SentinelleMediaView(HomeAssistantView):
    """Sert les vidéos et instantanés stockés localement aux administrateurs authentifiés."""

    url = "/api/sentinelle/media/{filename}"
    name = "api:sentinelle:media"
    requires_auth = True

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def get(self, request: web.Request, filename: str) -> web.StreamResponse:
        hass_user = request.get("hass_user")
        if hass_user is None or not getattr(hass_user, "is_admin", False):
            return web.Response(status=403, text="Droits administrateur requis")
        coord = _get_first_coordinator(self.hass)
        if not coord:
            return web.Response(status=404, text="Sentinelle non configuré")
        path, mime_type = await self.hass.async_add_executor_job(coord.resolve_media_path, filename)
        if not path:
            return web.Response(status=404, text="Média introuvable")
        return web.FileResponse(
            path=path,
            headers={"Content-Type": mime_type, "Cache-Control": "private, max-age=60"},
        )


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Configure une entrée d'intégration Sentinelle."""
    coordinator = SentinelleCoordinator(hass, entry)
    await coordinator.async_initialize()

    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coordinator

    # Supprime automatiquement du registre HA les anciennes entités obsolètes (capteurs, sélecteurs, switches)
    allowed_unique_ids = {
        f"{entry.entry_id}_alarm_panel",
        f"{entry.entry_id}_panic_button",
        f"{entry.entry_id}_journal",
        f"{entry.entry_id}_sidebar_enabled",
    }
    ent_reg = er.async_get(hass)
    for reg_entry in list(er.async_entries_for_config_entry(ent_reg, entry.entry_id)):
        if reg_entry.unique_id not in allowed_unique_ids:
            ent_reg.async_remove(reg_entry.entity_id)

    # Respecte l'état mémorisé du switch "Panneau Latéral"
    if not coordinator.sidebar_enabled:
        try:
            frontend.async_remove_panel(hass, PANEL_URL_PATH)
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Impossible de retirer le panneau latéral : %s", err)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    _register_services(hass)
    entry.async_on_unload(entry.add_update_listener(_async_reload_entry))
    return True


async def _async_reload_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Décharge proprement l'intégration."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        coordinator: SentinelleCoordinator | None = hass.data[DOMAIN].pop(entry.entry_id, None)
        if coordinator:
            await coordinator.async_shutdown()
    return unload_ok


def _get_first_coordinator(hass: HomeAssistant) -> SentinelleCoordinator | None:
    entries = hass.data.get(DOMAIN, {})
    for value in entries.values():
        if isinstance(value, SentinelleCoordinator):
            return value
    return None


def _register_services(hass: HomeAssistant) -> None:
    if hass.services.has_service(DOMAIN, SERVICE_SET_SENSOR_RULE):
        return

    async def _require_service_admin(call: ServiceCall) -> None:
        user_id = getattr(call.context, "user_id", None) if getattr(call, "context", None) else None
        if user_id is None:
            return
        user = await hass.auth.async_get_user(user_id)
        if user is None or not getattr(user, "is_admin", False):
            raise Unauthorized(context=call.context)

    async def handle_set_sensor_rule(call: ServiceCall) -> None:
        await _require_service_admin(call)
        coord = _get_first_coordinator(hass)
        if coord:
            await coord.async_set_sensor_mode_rule(
                call.data["entity_id"], call.data["mode"], call.data["behavior"]
            )

    async def handle_set_mode_config(call: ServiceCall) -> None:
        await _require_service_admin(call)
        coord = _get_first_coordinator(hass)
        if coord:
            await coord.async_set_mode_config(call.data["mode"], dict(call.data))

    async def handle_scan_rfid(call: ServiceCall) -> None:
        await _require_service_admin(call)
        coord = _get_first_coordinator(hass)
        if coord:
            await coord.async_handle_rfid_scan(
                call.data["uid"], call.data.get("target_mode")
            )

    async def handle_announce_tts(call: ServiceCall) -> None:
        await _require_service_admin(call)
        coord = _get_first_coordinator(hass)
        if coord:
            await coord.async_announce_tts(call.data["message"])

    async def handle_silence_sirens(call: ServiceCall) -> None:
        await _require_service_admin(call)
        coord = _get_first_coordinator(hass)
        if coord:
            await coord.async_silence_sirens(explicit=True)

    async def handle_panic(call: ServiceCall) -> None:
        coord = _get_first_coordinator(hass)
        if coord:
            await coord.async_trigger("Déclenchement Panic manuel", sensor_name="Panic", is_24h=True)

    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_SENSOR_RULE,
        handle_set_sensor_rule,
        schema=vol.Schema(
            {
                vol.Required("entity_id"): cv.entity_id,
                vol.Required("mode"): vol.In(ARM_MODES),
                vol.Required("behavior"): vol.In(VALID_BEHAVIORS),
            }
        ),
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_MODE_CONFIG,
        handle_set_mode_config,
        schema=vol.Schema(
            {
                vol.Required("mode"): vol.In(ARM_MODES),
                vol.Optional("exit_delay"): vol.All(vol.Coerce(int), vol.Range(min=0, max=120)),
                vol.Optional("entry_delay"): vol.All(vol.Coerce(int), vol.Range(min=0, max=120)),
                vol.Optional("siren_policy"): vol.In(VALID_SIREN_POLICIES),
                vol.Optional("auto_bypass_open"): cv.boolean,
            }
        ),
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_SCAN_RFID,
        handle_scan_rfid,
        schema=vol.Schema(
            {
                vol.Required("uid"): cv.string,
                vol.Optional("target_mode"): vol.In(ARM_MODES),
            }
        ),
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_ANNOUNCE_TTS,
        handle_announce_tts,
        schema=vol.Schema({vol.Required("message"): cv.string}),
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_SILENCE_SIRENS,
        handle_silence_sirens,
        schema=vol.Schema({}),
    )

    hass.services.async_register(
        DOMAIN,
        SERVICE_PANIC,
        handle_panic,
        schema=vol.Schema({}),
    )


@callback
def _register_websocket_commands(hass: HomeAssistant) -> None:
    if getattr(hass.data.setdefault(DOMAIN, {}), "_ws_registered", False):
        return
    hass.data[DOMAIN]["_ws_registered"] = True

    @websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/get_state"})
    @websocket_api.async_response
    async def ws_get_state(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        try:
            is_admin = bool(connection.user and getattr(connection.user, "is_admin", False))
            if is_admin:
                await coord.async_refresh_scripts()
                await coord.async_refresh_available_storage_folders()
            connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=is_admin))
        except Exception as err:
            _LOGGER.exception("Erreur lors de la sérialisation de l'état Sentinelle")
            connection.send_error(msg["id"], "serialize_error", str(err))

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/update_sensor_rule",
            vol.Required("entity_id"): str,
            vol.Required("mode"): vol.In(ARM_MODES),
            vol.Required("behavior"): vol.In(VALID_BEHAVIORS),
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_update_sensor_rule(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        await coord.async_set_sensor_mode_rule(msg["entity_id"], msg["mode"], msg["behavior"])
        connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=True))

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/update_mode_config",
            vol.Required("mode"): vol.In(ARM_MODES),
            vol.Optional("exit_delay"): int,
            vol.Optional("entry_delay"): int,
            vol.Optional("siren_policy"): vol.In(VALID_SIREN_POLICIES),
            vol.Optional("auto_bypass_open"): bool,
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_update_mode_config(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        await coord.async_set_mode_config(msg["mode"], msg)
        connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=True))

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/update_logics",
            vol.Optional("intrusion_confirmation_enabled"): bool,
            vol.Optional("intrusion_confirmation_delay_sec"): int,
            vol.Optional("bypass_open_sensors"): bool,
            vol.Optional("geo_auto_arm_enabled"): bool,
            vol.Optional("geo_reminder_distance_meters"): int,
            vol.Optional("geo_auto_disarm_enabled"): bool,
            vol.Optional("geo_leave_notify_enabled"): bool,
            vol.Optional("trigger_actions"): list,
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_update_logics(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        await coord.async_set_logics(msg)
        connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=True))

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/set_push",
            vol.Required("enabled"): bool,
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_set_push(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        await coord.async_set_push_enabled(msg["enabled"])
        connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=True))

    @websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/trigger_panic"})
    @websocket_api.async_response
    async def ws_trigger_panic(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        is_admin = bool(connection.user and getattr(connection.user, "is_admin", False))
        await coord.async_trigger("Déclenchement Panic manuel", sensor_name="Bouton Panic", is_24h=True)
        connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=is_admin))

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/scan_rfid",
            vol.Required("uid"): str,
            vol.Optional("target_mode"): vol.In(ARM_MODES),
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_scan_rfid(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        ok, err = await coord.async_handle_rfid_scan(msg["uid"], msg.get("target_mode"))
        if not ok:
            connection.send_error(msg["id"], "rfid_rejected", err)
            return
        connection.send_result(msg["id"], coord.serialize_for_frontend(is_admin=True))

    @websocket_api.websocket_command(
        {
            vol.Required("type"): f"{DOMAIN}/ui_action",
            vol.Required("action"): str,
            vol.Optional("payload", default={}): dict,
        }
    )
    @websocket_api.async_response
    async def ws_ui_action(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        action = str(msg.get("action") or "")
        is_admin = bool(connection.user and getattr(connection.user, "is_admin", False))
        if action not in ("pin_action", "trigger_panic") and not is_admin:
            connection.send_error(
                msg["id"],
                "unauthorized",
                "Droits administrateur Home Assistant requis pour cette action.",
            )
            return
        try:
            caller_user_id = (
                str(connection.user.id)
                if connection.user and getattr(connection.user, "id", None)
                else None
            )
            ok, err = await coord.async_handle_ui_action(
                action,
                dict(msg.get("payload") or {}),
                user_id=caller_user_id,
            )
            if not ok:
                connection.send_error(msg["id"], "action_failed", err)
                return
            result = coord.serialize_for_frontend(is_admin=is_admin)
            if action in ("test_storage", "test_camera_recording", "test_push", "test_mqtt", "publish_mqtt", "simulate_person", "clear_person_simulation"):
                result["_action_message"] = err
            connection.send_result(msg["id"], result)
        except Exception as err:
            _LOGGER.exception("Erreur lors de l'action UI Sentinelle (%s)", action)
            connection.send_error(msg["id"], "action_exception", str(err))

    @websocket_api.websocket_command({vol.Required("type"): "sentinelle/list_media"})
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_list_media(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_result(msg["id"], {"items": [], "folder": "/media/sentinelle", "localEnabled": False})
            return
        data = await coord.async_list_media_files()
        connection.send_result(msg["id"], data)

    @websocket_api.websocket_command(
        {
            vol.Required("type"): "sentinelle/delete_media",
            vol.Required("filename"): str,
        }
    )
    @websocket_api.require_admin
    @websocket_api.async_response
    async def ws_delete_media(
        hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
    ) -> None:
        coord = _get_first_coordinator(hass)
        if not coord:
            connection.send_error(msg["id"], "not_ready", "Sentinelle non configuré.")
            return
        ok, err = await coord.async_delete_media_file(msg["filename"])
        if not ok:
            connection.send_error(msg["id"], "delete_failed", err)
            return
        data = await coord.async_list_media_files()
        connection.send_result(msg["id"], {"ok": True, **data})

    websocket_api.async_register_command(hass, ws_get_state)
    websocket_api.async_register_command(hass, ws_update_sensor_rule)
    websocket_api.async_register_command(hass, ws_update_mode_config)
    websocket_api.async_register_command(hass, ws_update_logics)
    websocket_api.async_register_command(hass, ws_set_push)
    websocket_api.async_register_command(hass, ws_trigger_panic)
    websocket_api.async_register_command(hass, ws_scan_rfid)
    websocket_api.async_register_command(hass, ws_ui_action)
    websocket_api.async_register_command(hass, ws_list_media)
    websocket_api.async_register_command(hass, ws_delete_media)
