"""Interrupteurs TTS, Push Mobile, Logiques et auto-contournement par mode."""
from __future__ import annotations

from homeassistant.components.switch import SwitchEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import ARM_MODES, DOMAIN
from .coordinator import SentinelleCoordinator

BYPASS_LABELS = {
    "armed_home": "Auto-contournement — Présent",
    "armed_away": "Auto-contournement — Absent",
    "armed_night": "Auto-contournement — Nuit",
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    entities: list[SwitchEntity] = [
        SentinelleTtsSwitch(coordinator, entry),
        SentinellePushSwitch(coordinator, entry),
        SentinelleLogicSwitch(
            coordinator,
            entry,
            "intrusion_confirmation_enabled",
            "Confirmation d'intrusion",
            "mdi:shield-check-outline",
        ),
        SentinelleLogicSwitch(
            coordinator,
            entry,
            "bypass_open_sensors",
            "Contournement capteurs ouverts",
            "mdi:door-open",
        ),
        SentinelleLogicSwitch(
            coordinator,
            entry,
            "geo_auto_arm_enabled",
            "Armement automatique géolocalisé",
            "mdi:map-marker-radius",
        ),
        SentinelleLogicSwitch(
            coordinator,
            entry,
            "geo_auto_disarm_enabled",
            "Désarmement automatique géolocalisé",
            "mdi:home-account",
        ),
    ]
    for mode in ARM_MODES:
        entities.append(SentinelleAutoBypassSwitch(coordinator, entry, mode))
    async_add_entities(entities)


class SentinelleTtsSwitch(SwitchEntity):
    _attr_has_entity_name = True
    _attr_name = "Annonces vocales TTS"
    _attr_icon = "mdi:account-voice"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        self.coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_tts_enabled"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return self.coordinator.tts_enabled

    async def async_turn_on(self, **kwargs) -> None:
        self.coordinator.tts_enabled = True
        self.coordinator._notify_entities()
        await self.coordinator._async_save()

    async def async_turn_off(self, **kwargs) -> None:
        self.coordinator.tts_enabled = False
        self.coordinator._notify_entities()
        await self.coordinator._async_save()


class SentinellePushSwitch(SwitchEntity):
    _attr_has_entity_name = True
    _attr_name = "Push Mobile"
    _attr_icon = "mdi:cellphone-message"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        self.coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_push_enabled"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return self.coordinator.push_enabled

    async def async_turn_on(self, **kwargs) -> None:
        await self.coordinator.async_set_push_enabled(True)

    async def async_turn_off(self, **kwargs) -> None:
        await self.coordinator.async_set_push_enabled(False)


class SentinelleLogicSwitch(SwitchEntity):
    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: SentinelleCoordinator,
        entry: ConfigEntry,
        logic_key: str,
        name: str,
        icon: str,
    ) -> None:
        self.coordinator = coordinator
        self._logic_key = logic_key
        self._attr_unique_id = f"{entry.entry_id}_logic_{logic_key}"
        self._attr_name = name
        self._attr_icon = icon
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.logics.get(self._logic_key, False))

    async def async_turn_on(self, **kwargs) -> None:
        await self.coordinator.async_set_logics({self._logic_key: True})

    async def async_turn_off(self, **kwargs) -> None:
        await self.coordinator.async_set_logics({self._logic_key: False})


class SentinelleAutoBypassSwitch(SwitchEntity):
    _attr_has_entity_name = True
    _attr_icon = "mdi:shield-sync-outline"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry, mode: str) -> None:
        self.coordinator = coordinator
        self._mode = mode
        self._attr_unique_id = f"{entry.entry_id}_auto_bypass_{mode}"
        self._attr_name = BYPASS_LABELS[mode]
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.mode_configs.get(self._mode, {}).get("auto_bypass_open", False))

    async def async_turn_on(self, **kwargs) -> None:
        await self.coordinator.async_set_mode_config(self._mode, {"auto_bypass_open": True})

    async def async_turn_off(self, **kwargs) -> None:
        await self.coordinator.async_set_mode_config(self._mode, {"auto_bypass_open": False})
