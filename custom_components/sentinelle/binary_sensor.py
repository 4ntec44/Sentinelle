"""Capteurs binaires Sentinelle (Alertes 24h + État de tous les capteurs surveillés)."""
from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import ARM_MODES, CATEGORY_MOTION, CATEGORY_OPENING, CATEGORY_TAMPER, CATEGORY_TECHNICAL, DOMAIN
from .coordinator import SentinelleCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    entities: list[BinarySensorEntity] = [
        SentinelleCategoryAlertBinarySensor(
            coordinator,
            entry,
            "tamper_alert",
            "Alerte Sabotage 24h",
            CATEGORY_TAMPER,
            BinarySensorDeviceClass.TAMPER,
        ),
        SentinelleCategoryAlertBinarySensor(
            coordinator,
            entry,
            "technical_alert",
            "Alerte Technique 24h",
            CATEGORY_TECHNICAL,
            BinarySensorDeviceClass.SAFETY,
        ),
    ]

    for eid in coordinator.all_sensor_entities:
        entities.append(SentinelleIndividualSensorEntity(coordinator, entry, eid))

    async_add_entities(entities)


class SentinelleCategoryAlertBinarySensor(BinarySensorEntity):
    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: SentinelleCoordinator,
        entry: ConfigEntry,
        suffix: str,
        name: str,
        category: str,
        device_class: BinarySensorDeviceClass,
    ) -> None:
        self.coordinator = coordinator
        self._category = category
        self._attr_unique_id = f"{entry.entry_id}_{suffix}"
        self._attr_name = name
        self._attr_device_class = device_class
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return any(
            self.coordinator.is_sensor_open(eid)
            for eid, cat in self.coordinator.sensor_categories.items()
            if cat == self._category
        )


class SentinelleIndividualSensorEntity(BinarySensorEntity):
    """Expose l'état en direct de chaque capteur rattaché à l'alarme sous Capteurs."""

    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: SentinelleCoordinator,
        entry: ConfigEntry,
        source_entity_id: str,
    ) -> None:
        self.coordinator = coordinator
        self._source_entity_id = source_entity_id
        slug = source_entity_id.replace(".", "_")
        self._attr_unique_id = f"{entry.entry_id}_sensor_{slug}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

        cat = coordinator.sensor_categories.get(source_entity_id, CATEGORY_OPENING)
        if cat == CATEGORY_MOTION:
            self._attr_device_class = BinarySensorDeviceClass.MOTION
        elif cat == CATEGORY_TAMPER:
            self._attr_device_class = BinarySensorDeviceClass.TAMPER
        elif cat == CATEGORY_TECHNICAL:
            self._attr_device_class = BinarySensorDeviceClass.SAFETY
        else:
            self._attr_device_class = BinarySensorDeviceClass.DOOR

    @property
    def name(self) -> str:
        return self.coordinator._friendly_name(self._source_entity_id)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return self.coordinator.is_sensor_open(self._source_entity_id)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        cat = self.coordinator.sensor_categories.get(self._source_entity_id, CATEGORY_OPENING)
        return {
            "source_entity_id": self._source_entity_id,
            "category": cat,
            "bypassed": self._source_entity_id in self.coordinator.bypassed_sensors,
            "always_24h": cat in (CATEGORY_TAMPER, CATEGORY_TECHNICAL),
            "mode_rules": {
                mode: self.coordinator.get_sensor_behavior(self._source_entity_id, mode)
                for mode in ARM_MODES
            },
        }
