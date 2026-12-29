"""Interrupteur de configuration Panneau Latéral Sentinelle."""
from __future__ import annotations

import logging

from homeassistant.components import frontend, panel_custom
from homeassistant.components.switch import SwitchEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity import EntityCategory
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import (
    DOMAIN,
    FRONTEND_SCRIPT_URL,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL_PATH,
)
from .coordinator import SentinelleCoordinator

_LOGGER = logging.getLogger(__name__)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    coordinator: SentinelleCoordinator = hass.data[DOMAIN][entry.entry_id]
    async_add_entities([SentinelleSidebarSwitch(coordinator, entry)])


class SentinelleSidebarSwitch(SwitchEntity):
    """Permet d'ajouter ou retirer le tableau de bord Sentinelle de la barre latérale."""

    _attr_has_entity_name = True
    _attr_name = "Panneau Latéral"
    _attr_icon = "mdi:dock-left"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: SentinelleCoordinator, entry: ConfigEntry) -> None:
        self.coordinator = coordinator
        self._attr_unique_id = f"{entry.entry_id}_sidebar_enabled"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)})

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.coordinator.async_add_listener(self._handle_update))

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()

    @property
    def is_on(self) -> bool:
        return bool(self.coordinator.sidebar_enabled)

    async def async_turn_on(self, **kwargs) -> None:
        self.coordinator.sidebar_enabled = True
        try:
            await panel_custom.async_register_panel(
                self.hass,
                webcomponent_name="sentinelle-panel",
                frontend_url_path=PANEL_URL_PATH,
                sidebar_title=PANEL_TITLE,
                sidebar_icon=PANEL_ICON,
                module_url=FRONTEND_SCRIPT_URL,
                require_admin=True,
            )
        except ValueError:
            pass
        self.coordinator._notify_entities()
        await self.coordinator._async_save()

    async def async_turn_off(self, **kwargs) -> None:
        self.coordinator.sidebar_enabled = False
        try:
            frontend.async_remove_panel(self.hass, PANEL_URL_PATH)
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Impossible de retirer le panneau latéral : %s", err)
        self.coordinator._notify_entities()
        await self.coordinator._async_save()
