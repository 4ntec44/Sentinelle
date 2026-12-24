"""Entité AlarmControlPanel officielle pour Sentinelle."""
from __future__ import annotations

from typing import Any

from homeassistant.components.alarm_control_panel import (
    AlarmControlPanelEntity,
    AlarmControlPanelEntityFeature,
    CodeFormat,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

try:
    from homeassistant.components.alarm_control_panel import AlarmControlPanelState
except ImportError:  # Compatibilité versions antérieures
    AlarmControlPanelState = None

from .const import DOMAIN, MODE_AWAY, MODE_HOME, MODE_NIGHT
from .coordinator import SentinelleCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    async_add_entities([SentinelleAlarmControlPanel(coordinator, entry)])


class SentinelleAlarmControlPanel(AlarmControlPanelEntity):
    """Centrale d'alarme domotique multi-modes Sentinelle."""

    _attr_has_entity_name = True
    _attr_name = None
    _attr_code_format = CodeFormat.NUMBER
    _attr_code_arm_required = True
    _attr_supported_features = (
        AlarmControlPanelEntityFeature.ARM_HOME
        | AlarmControlPanelEntityFeature.ARM_AWAY
        | AlarmControlPanelEntityFeature.ARM_NIGHT
        | AlarmControlPanelEntityFeature.TRIGGER
    )

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        self.coordinator = coordinator
        self._entry = entry
        self._attr_unique_id = f"{entry.entry_id}_alarm_panel"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=coordinator.name,
            manufacturer="Sentinelle",
            model="Centrale Domotique Multi-Modes",
            sw_version="1.4.25",
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def alarm_state(self) -> Any:
        state_str = self.coordinator.alarm_state
        if AlarmControlPanelState is not None:
            mapping = {
                "disarmed": AlarmControlPanelState.DISARMED,
                "arming": AlarmControlPanelState.ARMING,
                "armed_home": AlarmControlPanelState.ARMED_HOME,
                "armed_away": AlarmControlPanelState.ARMED_AWAY,
                "armed_night": AlarmControlPanelState.ARMED_NIGHT,
                "partially_armed": AlarmControlPanelState.ARMED_CUSTOM_BYPASS,
                "pending": AlarmControlPanelState.PENDING,
                "triggered": AlarmControlPanelState.TRIGGERED,
            }
            return mapping.get(state_str, AlarmControlPanelState.DISARMED)
        return state_str

    @property
    def state(self) -> str:
        return self.coordinator.alarm_state

    @property
    def changed_by(self) -> str | None:
        return self.coordinator.last_auth_by

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "sentinelle_state": self.coordinator.alarm_state,
            "target_mode": self.coordinator.target_mode,
            "countdown_remaining": self.coordinator.countdown_remaining,
            "trigger_reason": self.coordinator.trigger_reason,
            "trigger_zone_id": self.coordinator.trigger_zone_id,
            "trigger_zone_name": self.coordinator.trigger_zone_name,
            "zone_states": self.coordinator.zone_states,
            "bypassed_sensors": sorted(self.coordinator.bypassed_sensors),
            "mode_configs": self.coordinator.mode_configs,
            "logics": self.coordinator.logics,
            "push_enabled": self.coordinator.push_enabled,
            "sensors_count": len(self.coordinator.all_sensor_entities),
            "cameras_count": len(self.coordinator.cameras),
        }

    def _caller_user_id(self) -> str | None:
        ctx = getattr(self, "_context", None)
        uid = getattr(ctx, "user_id", None) if ctx is not None else None
        return str(uid) if uid else None

    async def async_alarm_disarm(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_disarm(code=code, user_id=self._caller_user_id())
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_arm_home(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_arm(MODE_HOME, code=code, user_id=self._caller_user_id())
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_arm_away(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_arm(MODE_AWAY, code=code, user_id=self._caller_user_id())
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_arm_night(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_arm(MODE_NIGHT, code=code, user_id=self._caller_user_id())
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_trigger(self, code: str | None = None) -> None:
        await self.coordinator.async_trigger("Déclenchement manuel SOS")
