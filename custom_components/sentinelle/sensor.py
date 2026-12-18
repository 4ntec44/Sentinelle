"""Capteurs d'état diagnostiques et états des caméras Sentinelle."""
from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .coordinator import SentinelleCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    entities: list[SensorEntity] = [
        SentinelleCountdownSensor(coordinator, entry),
        SentinelleOpenCountSensor(coordinator, entry),
        SentinelleTriggerReasonSensor(coordinator, entry),
    ]
    for cam_entity_id in coordinator.cameras:
        entities.append(SentinelleCameraStateSensor(coordinator, entry, cam_entity_id))

    async_add_entities(entities)


class _BaseSentinelleSensor(SensorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry, suffix: str, name: str) -> None:
        self.coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_{suffix}"
        self._attr_name = name
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()


class SentinelleCountdownSensor(_BaseSentinelleSensor):
    _attr_native_unit_of_measurement = "s"
    _attr_icon = "mdi:timer-outline"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry, "countdown", "Compte à rebours")

    @property
    def native_value(self) -> int:
        return self.coordinator.countdown_remaining


class SentinelleOpenCountSensor(_BaseSentinelleSensor):
    _attr_icon = "mdi:door-open"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry, "open_sensors", "Capteurs ouverts")

    @property
    def native_value(self) -> int:
        return sum(1 for eid in self.coordinator.all_sensor_entities if self.coordinator.is_sensor_open(eid))


class SentinelleTriggerReasonSensor(_BaseSentinelleSensor):
    _attr_icon = "mdi:shield-alert-outline"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        super().__init__(coordinator, entry, "trigger_reason", "Raison déclenchement")

    @property
    def native_value(self) -> str:
        return self.coordinator.trigger_reason or "Aucune"


class SentinelleCameraStateSensor(SensorEntity):
    """Expose l'état en direct de chaque caméra connectée sous Capteurs."""

    _attr_has_entity_name = True
    _attr_icon = "mdi:cctv"

    def __init__(
        self,
        coordinator: SentinelleCoordinator,
        entry: ConfigEntry,
        camera_entity_id: str,
    ) -> None:
        self.coordinator = coordinator
        self._camera_entity_id = camera_entity_id
        slug = camera_entity_id.replace(".", "_")
        self._attr_unique_id = f"{entry.entry_id}_camera_{slug}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    @property
    def name(self) -> str:
        return self.coordinator._friendly_name(self._camera_entity_id)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def native_value(self) -> str:
        st = self.coordinator.hass.states.get(self._camera_entity_id)
        return st.state if st else "unavailable"

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        st = self.coordinator.hass.states.get(self._camera_entity_id)
        return {
            "camera_entity_id": self._camera_entity_id,
            "friendly_name": self.coordinator._friendly_name(self._camera_entity_id),
            "entity_picture": st.attributes.get("entity_picture") if st else None,
        }
