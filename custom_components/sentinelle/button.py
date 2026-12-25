"""Boutons de contrôle Sentinelle (Bouton Panic d'urgence)."""
from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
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
    async_add_entities([SentinellePanicButton(coordinator, entry)])


class SentinellePanicButton(ButtonEntity):
    """Bouton Panic permettant de déclencher immédiatement l'alarme en cas d'intrusion."""

    _attr_has_entity_name = True
    _attr_translation_key = "panic"
    _attr_name = "Panic"
    _attr_icon = "mdi:alert-octagon"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        self.coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_panic_button"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_press(self) -> None:
        """Déclenche immédiatement l'alarme d'intrusion (urgence Panic)."""
        await self.coordinator.async_trigger(
            "Déclenchement Panic manuel",
            sensor_name="Bouton Panic",
            is_24h=True,
        )
