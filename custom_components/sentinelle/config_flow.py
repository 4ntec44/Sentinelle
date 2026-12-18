"""Assistant de configuration UI (ConfigFlow sans étape initiale & OptionsFlow) pour Sentinelle."""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant import config_entries
from homeassistant.core import callback
from homeassistant.helpers import selector

from .const import (
    CONF_ALEXA_SPEAKERS,
    CONF_BYPASS_OPEN,
    CONF_CAMERAS,
    CONF_DURESS_CODE,
    CONF_EXTERIOR_SIRENS,
    CONF_GEO_AUTO_ARM,
    CONF_GEO_AUTO_DISARM,
    CONF_GEO_DISTANCE,
    CONF_GOOGLE_SPEAKERS,
    CONF_HOME_ZONE,
    CONF_INTERIOR_SIRENS,
    CONF_INTRUSION_CONFIRMATION,
    CONF_INTRUSION_DELAY,
    CONF_MOTION_SENSORS,
    CONF_NOTIFY_SERVICES,
    CONF_OPENING_SENSORS,
    CONF_PERSONS,
    CONF_PIN_CODE,
    CONF_PUSH_ENABLED,
    CONF_RFID_BADGES,
    CONF_TAMPER_SENSORS,
    CONF_TECHNICAL_SENSORS,
    CONF_ZONES,
    DOMAIN,
    PRESET_EXPORT_CONFIG,
)


def _entity_list_selector(domains: list[str], multiple: bool = True) -> selector.EntitySelector:
    return selector.EntitySelector(
        selector.EntitySelectorConfig(domain=domains, multiple=multiple)
    )


def _default_entities_by_cat(category: str) -> list[str]:
    return [
        s["entity_id"]
        for s in PRESET_EXPORT_CONFIG.get("sensors", [])
        if s.get("category") == category and s.get("entity_id")
    ]


class SentinelleConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Installation immédiate sans premier paramétrage requis."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None):
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="Sentinelle", data={})

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: config_entries.ConfigEntry):
        return SentinelleOptionsFlow(config_entry)


class SentinelleOptionsFlow(config_entries.OptionsFlow):
    """Permet de configurer capteurs, caméras, zones, personnes, logiques et alertes après installation."""

    def __init__(self, config_entry: config_entries.ConfigEntry) -> None:
        self._config_entry = config_entry

    async def async_step_init(self, user_input: dict[str, Any] | None = None):
        if user_input is not None:
            return self.async_create_entry(title="", data=user_input)

        current = {**self._config_entry.data, **self._config_entry.options}
        preset_logics = PRESET_EXPORT_CONFIG.get("logics", {})

        schema = vol.Schema(
            {
                vol.Optional(
                    CONF_PIN_CODE,
                    default=current.get(CONF_PIN_CODE, ""),
                ): selector.TextSelector(selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)),
                vol.Optional(
                    CONF_DURESS_CODE,
                    default=current.get(CONF_DURESS_CODE, ""),
                ): selector.TextSelector(selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)),
                vol.Optional(
                    CONF_OPENING_SENSORS,
                    default=current.get(CONF_OPENING_SENSORS, _default_entities_by_cat("opening")),
                ): _entity_list_selector(["binary_sensor"]),
                vol.Optional(
                    CONF_MOTION_SENSORS,
                    default=current.get(CONF_MOTION_SENSORS, _default_entities_by_cat("motion")),
                ): _entity_list_selector(["binary_sensor"]),
                vol.Optional(
                    CONF_TAMPER_SENSORS,
                    default=current.get(CONF_TAMPER_SENSORS, _default_entities_by_cat("tamper")),
                ): _entity_list_selector(["binary_sensor"]),
                vol.Optional(
                    CONF_TECHNICAL_SENSORS,
                    default=current.get(CONF_TECHNICAL_SENSORS, _default_entities_by_cat("technical")),
                ): _entity_list_selector(["binary_sensor"]),
                vol.Optional(
                    CONF_INTERIOR_SIRENS,
                    default=current.get(CONF_INTERIOR_SIRENS, PRESET_EXPORT_CONFIG.get("interior_sirens", [])),
                ): _entity_list_selector(["siren", "switch"]),
                vol.Optional(
                    CONF_EXTERIOR_SIRENS,
                    default=current.get(CONF_EXTERIOR_SIRENS, PRESET_EXPORT_CONFIG.get("exterior_sirens", [])),
                ): _entity_list_selector(["siren", "switch"]),
                vol.Optional(
                    CONF_GOOGLE_SPEAKERS,
                    default=current.get(CONF_GOOGLE_SPEAKERS, PRESET_EXPORT_CONFIG.get("google_speakers", [])),
                ): _entity_list_selector(["media_player"]),
                vol.Optional(
                    CONF_ALEXA_SPEAKERS,
                    default=current.get(
                        CONF_ALEXA_SPEAKERS,
                        ", ".join(PRESET_EXPORT_CONFIG.get("alexa_speakers", []))
                        if isinstance(PRESET_EXPORT_CONFIG.get("alexa_speakers"), list)
                        else "",
                    ),
                ): str,
                vol.Optional(
                    CONF_CAMERAS,
                    default=current.get(CONF_CAMERAS, PRESET_EXPORT_CONFIG.get("cameras", [])),
                ): _entity_list_selector(["camera"]),
                vol.Optional(
                    CONF_HOME_ZONE,
                    default=current.get(CONF_HOME_ZONE, "zone.home"),
                ): _entity_list_selector(["zone"], multiple=False),
                vol.Optional(
                    CONF_ZONES,
                    default=current.get(CONF_ZONES, PRESET_EXPORT_CONFIG.get("zones", ["zone.home"])),
                ): _entity_list_selector(["zone"]),
                vol.Optional(
                    CONF_PERSONS,
                    default=current.get(CONF_PERSONS, PRESET_EXPORT_CONFIG.get("persons", [])),
                ): _entity_list_selector(["person"]),
                vol.Optional(
                    CONF_INTRUSION_CONFIRMATION,
                    default=current.get(
                        CONF_INTRUSION_CONFIRMATION,
                        bool(preset_logics.get("intrusion_confirmation_enabled", False)),
                    ),
                ): bool,
                vol.Optional(
                    CONF_INTRUSION_DELAY,
                    default=current.get(
                        CONF_INTRUSION_DELAY,
                        int(preset_logics.get("intrusion_confirmation_delay_sec", 30)),
                    ),
                ): vol.All(vol.Coerce(int), vol.Range(min=5, max=300)),
                vol.Optional(
                    CONF_BYPASS_OPEN,
                    default=current.get(
                        CONF_BYPASS_OPEN,
                        bool(preset_logics.get("bypass_open_sensors", False)),
                    ),
                ): bool,
                vol.Optional(
                    CONF_GEO_AUTO_ARM,
                    default=current.get(
                        CONF_GEO_AUTO_ARM,
                        bool(preset_logics.get("geo_auto_arm_enabled", False)),
                    ),
                ): bool,
                vol.Optional(
                    CONF_GEO_DISTANCE,
                    default=current.get(
                        CONF_GEO_DISTANCE,
                        int(preset_logics.get("geo_reminder_distance_meters", 250)),
                    ),
                ): vol.All(vol.Coerce(int), vol.Range(min=20, max=5000)),
                vol.Optional(
                    CONF_GEO_AUTO_DISARM,
                    default=current.get(
                        CONF_GEO_AUTO_DISARM,
                        bool(preset_logics.get("geo_auto_disarm_enabled", False)),
                    ),
                ): bool,
                vol.Optional(
                    CONF_PUSH_ENABLED,
                    default=current.get(CONF_PUSH_ENABLED, True),
                ): bool,
                vol.Optional(
                    CONF_NOTIFY_SERVICES,
                    default=current.get(CONF_NOTIFY_SERVICES, "notify.mobile_app_telephone"),
                ): str,
                vol.Optional(
                    CONF_RFID_BADGES,
                    default=current.get(CONF_RFID_BADGES, ""),
                ): str,
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema)
