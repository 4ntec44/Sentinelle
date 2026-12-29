"""Environnement commun : Sentinelle chargée dans un Home Assistant de test."""
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    MockModule,
    mock_integration,
)

from custom_components.sentinelle.const import DOMAIN

CODE = "4821"
MAISON, GARAGE = "zone_maison", "zone_garage"


@pytest.fixture(autouse=True)
def _enable(enable_custom_integrations):
    yield


@pytest.fixture(autouse=True)
def mock_bluetooth_adapters() -> None:
    """Sentinelle n'utilise pas Bluetooth : évite l'erreur habluetooth.util.recover_adapter dans pytest-homeassistant-custom-component."""


@pytest.fixture
async def coord(hass):
    for name in ("frontend", "panel_custom"):
        mock_integration(hass, MockModule(name))
        hass.config.components.add(name)
    assert await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, data={}, title="Sentinelle")
    entry.add_to_hass(hass)
    with patch("homeassistant.components.frontend.add_extra_js_url"), patch(
        "homeassistant.components.panel_custom.async_register_panel", AsyncMock()
    ):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    c = hass.data[DOMAIN][entry.entry_id]
    ok, msg = await c.async_handle_ui_action("add_pin", {"name": "Test", "code": CODE})
    assert ok, msg
    ok, msg = await c.async_handle_ui_action(
        "update_zones_persons",
        {"alarmZones": [{"id": MAISON, "name": "Maison"}, {"id": GARAGE, "name": "Garage"}]},
    )
    assert ok, msg
    for cfg in c.mode_configs.values():
        cfg["exit_delay"] = cfg["entry_delay"] = 0
    await hass.async_block_till_done()
    yield c
    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


def zone(c, zid):
    return c.zone_states[zid]["alarm_state"]


async def arm_both(c, mode="armed_home"):
    for zid in (MAISON, GARAGE):
        ok, msg = await c.async_arm_zone(zid, mode, code=CODE)
        assert ok, msg
