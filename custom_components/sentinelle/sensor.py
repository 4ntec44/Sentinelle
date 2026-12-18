"""Capteur Journal Sentinelle (expose uniquement le dernier évènement du journal)."""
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
    async_add_entities([SentinelleJournalSensor(coordinator, entry)])


class SentinelleJournalSensor(SensorEntity):
    """Expose le dernier évènement du journal des évènements Sentinelle."""

    _attr_has_entity_name = True
    _attr_name = "Journal"
    _attr_icon = "mdi:text-box-outline"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        self.coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_journal"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def native_value(self) -> str:
        if not self.coordinator.events:
            return "Aucun évènement"
        latest = self.coordinator.events[0]
        title = str(latest.get("title") or "").strip()
        detail = str(latest.get("detail") or "").strip()
        text = title or detail or "Évènement enregistré"
        return text[:250]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        if not self.coordinator.events:
            return {"count": 0}
        latest = self.coordinator.events[0]
        return {
            "title": latest.get("title", ""),
            "detail": latest.get("detail", ""),
            "timestamp": latest.get("timestamp", ""),
            "severity": latest.get("severity", "info"),
            "source": latest.get("source", ""),
            "type": latest.get("type", ""),
            "count": len(self.coordinator.events),
        }
