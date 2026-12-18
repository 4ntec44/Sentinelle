"""Sélecteurs de politique sirènes par mode d'armement (affichés uniquement si des sirènes sont configurées)."""
from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import ARM_MODES, DOMAIN, VALID_SIREN_POLICIES
from .coordinator import SentinelleCoordinator

MODE_LABELS = {
    "armed_home": "Politique sirènes — Présent",
    "armed_away": "Politique sirènes — Absent",
    "armed_night": "Politique sirènes — Nuit",
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    if not coordinator.has_sirens:
        return
    async_add_entities([SentinelleSirenPolicySelect(coordinator, entry, mode) for mode in ARM_MODES])


class SentinelleSirenPolicySelect(SelectEntity):
    _attr_has_entity_name = True
    _attr_options = list(VALID_SIREN_POLICIES)
    _attr_icon = "mdi:bullhorn-variant-outline"

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry, mode: str) -> None:
        self.coordinator = coordinator
        self._mode = mode
        self._attr_unique_id = f"{entry.entry_id}_siren_policy_{mode}"
        self._attr_name = MODE_LABELS[mode]
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def current_option(self) -> str:
        return str(self.coordinator.mode_configs.get(self._mode, {}).get("siren_policy", "all"))

    async def async_select_option(self, option: str) -> None:
        await self.coordinator.async_set_mode_config(self._mode, {"siren_policy": option})
