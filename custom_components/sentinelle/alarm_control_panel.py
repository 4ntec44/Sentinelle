"""Entités AlarmControlPanel officielles pour Sentinelle (Globale + par zone)."""
from __future__ import annotations

import logging
from typing import Any

from homeassistant.components.alarm_control_panel import (
    AlarmControlPanelEntity,
    AlarmControlPanelEntityFeature,
    CodeFormat,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

try:
    from homeassistant.components.alarm_control_panel import AlarmControlPanelState
except ImportError:  # Compatibilité versions antérieures
    AlarmControlPanelState = None

from .const import DOMAIN, MODE_AWAY, MODE_HOME, MODE_NIGHT, STATE_DISARMED
from .coordinator import SentinelleCoordinator

SW_VERSION = "1.4.38"
_LOGGER = logging.getLogger(__name__)


def _map_alarm_state(state_str: str) -> Any:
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


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    global_entity = SentinelleAlarmControlPanel(coordinator, entry)
    zone_entities: dict[str, SentinelleZoneAlarmControlPanel] = {}

    # Ajoute d'abord la centrale globale + toutes les zones existantes
    initial_entities: list[AlarmControlPanelEntity] = [global_entity]
    for z in coordinator.alarm_zones:
        zid = str(z.get("id") or "").strip()
        if not zid or zid in zone_entities:
            continue
        ent = SentinelleZoneAlarmControlPanel(coordinator, entry, zid)
        zone_entities[zid] = ent
        initial_entities.append(ent)
    async_add_entities(initial_entities)

    async def _sync_zone_entities() -> None:
        desired_ids = {
            str(z.get("id") or "").strip()
            for z in coordinator.alarm_zones
            if str(z.get("id") or "").strip()
        }
        # Ajout des nouvelles zones
        to_add: list[SentinelleZoneAlarmControlPanel] = []
        for zid in desired_ids:
            if zid not in zone_entities:
                ent = SentinelleZoneAlarmControlPanel(coordinator, entry, zid)
                zone_entities[zid] = ent
                to_add.append(ent)
        if to_add:
            async_add_entities(to_add)

        # Suppression des zones retirées
        registry = er.async_get(hass)
        for stale_id in list(zone_entities.keys()):
            if stale_id not in desired_ids:
                ent = zone_entities.pop(stale_id)
                entity_id = getattr(ent, "entity_id", None)
                try:
                    await ent.async_remove()
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug("Impossible de supprimer l'entité de zone %s : %s", entity_id, err)
                if entity_id:
                    try:
                        if registry.async_get(entity_id) is not None:
                            registry.async_remove(entity_id)
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.debug("Impossible de retirer %s du registre : %s", entity_id, err)

        # Purge éventuelle des anciennes entités orphelines dans le registre
        prefix = f"{entry.entry_id}_zone_"
        suffix = "_alarm_panel"
        for reg_entry in list(er.async_entries_for_config_entry(registry, entry.entry_id)):
            if reg_entry.domain != "alarm_control_panel":
                continue
            uid = str(reg_entry.unique_id or "")
            if uid.startswith(prefix) and uid.endswith(suffix):
                zid = uid[len(prefix) : -len(suffix)]
                if zid not in desired_ids:
                    try:
                        registry.async_remove(reg_entry.entity_id)
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.debug("Impossible de purger l'entité orpheline %s : %s", reg_entry.entity_id, err)

        # Rafraîchit les libellés/états des zones conservées (ex. renommage)
        for ent in list(zone_entities.values()):
            if getattr(ent, "hass", None) is not None:
                ent.async_write_ha_state()

    coordinator.set_zone_entities_sync_callback(_sync_zone_entities)
    # Nettoie immédiatement les éventuelles entités de zones supprimées avant redémarrage
    await _sync_zone_entities()


class SentinelleAlarmControlPanel(AlarmControlPanelEntity):
    """Centrale d'alarme domotique multi-modes Sentinelle (Globale)."""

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
            sw_version=SW_VERSION,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def alarm_state(self) -> Any:
        return _map_alarm_state(self.coordinator.alarm_state)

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
            "zone_id": "global",
            "zone_name": "Globale",
            "is_global": True,
            "target_mode": self.coordinator.target_mode,
            "countdown_remaining": self.coordinator.countdown_remaining,
            "trigger_reason": self.coordinator.trigger_reason,
            "trigger_zone_id": self.coordinator.trigger_zone_id,
            "trigger_zone_name": self.coordinator.trigger_zone_name,
            "zone_states": self.coordinator.zone_states,
            "zone_entities": self.coordinator.get_zone_entities_payload(),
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


class SentinelleZoneAlarmControlPanel(AlarmControlPanelEntity):
    """Entité AlarmControlPanel dédiée à une zone Sentinelle individuelle."""

    _attr_has_entity_name = True
    _attr_code_format = CodeFormat.NUMBER
    _attr_code_arm_required = True
    _attr_supported_features = (
        AlarmControlPanelEntityFeature.ARM_HOME
        | AlarmControlPanelEntityFeature.ARM_AWAY
        | AlarmControlPanelEntityFeature.ARM_NIGHT
        | AlarmControlPanelEntityFeature.TRIGGER
    )

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry, zone_id: str) -> None:
        self.coordinator = coordinator
        self._entry = entry
        self._zone_id = zone_id
        self._attr_unique_id = f"{entry.entry_id}_zone_{zone_id}_alarm_panel"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=coordinator.name,
            manufacturer="Sentinelle",
            model="Centrale Domotique Multi-Modes",
            sw_version=SW_VERSION,
        )

    @property
    def name(self) -> str:
        z_name = self.coordinator._zone_name(self._zone_id) or self._zone_id
        return f"Zone {z_name}"

    def _zone_state_dict(self) -> dict[str, Any]:
        zs = self.coordinator.zone_states.get(self._zone_id)
        if isinstance(zs, dict):
            return zs
        return {
            "alarm_state": STATE_DISARMED,
            "target_mode": None,
            "countdown_remaining": 0,
            "trigger_reason": None,
        }

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def alarm_state(self) -> Any:
        return _map_alarm_state(str(self._zone_state_dict().get("alarm_state") or STATE_DISARMED))

    @property
    def state(self) -> str:
        return str(self._zone_state_dict().get("alarm_state") or STATE_DISARMED)

    @property
    def changed_by(self) -> str | None:
        return self.coordinator.last_auth_by

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        zs = self._zone_state_dict()
        z_state = str(zs.get("alarm_state") or STATE_DISARMED)
        z_name = self.coordinator._zone_name(self._zone_id) or self._zone_id
        return {
            "sentinelle_state": z_state,
            "zone_id": self._zone_id,
            "zone_name": z_name,
            "is_global": False,
            "target_mode": zs.get("target_mode"),
            "countdown_remaining": int(zs.get("countdown_remaining") or 0),
            "trigger_reason": zs.get("trigger_reason"),
            "global_state": self.coordinator.alarm_state,
            "sensors_count": sum(
                1 for eid in self.coordinator.all_sensor_entities if self.coordinator._sensor_zone_id(eid) == self._zone_id
            ),
        }

    def _caller_user_id(self) -> str | None:
        ctx = getattr(self, "_context", None)
        uid = getattr(ctx, "user_id", None) if ctx is not None else None
        return str(uid) if uid else None

    async def async_alarm_disarm(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_disarm_zone(
            self._zone_id,
            code=code,
            user_id=self._caller_user_id(),
        )
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_arm_home(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_arm_zone(
            self._zone_id,
            MODE_HOME,
            code=code,
            user_id=self._caller_user_id(),
        )
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_arm_away(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_arm_zone(
            self._zone_id,
            MODE_AWAY,
            code=code,
            user_id=self._caller_user_id(),
        )
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_arm_night(self, code: str | None = None) -> None:
        ok, msg = await self.coordinator.async_arm_zone(
            self._zone_id,
            MODE_NIGHT,
            code=code,
            user_id=self._caller_user_id(),
        )
        if not ok:
            raise ServiceValidationError(msg)

    async def async_alarm_trigger(self, code: str | None = None) -> None:
        z_name = self.coordinator._zone_name(self._zone_id) or self._zone_id
        await self.coordinator.async_trigger(
            f"Déclenchement manuel SOS — {z_name}",
            zone_id=self._zone_id,
            zone_name=z_name,
        )
