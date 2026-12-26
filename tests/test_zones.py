"""Isolation entre zones et déclenchements."""
from datetime import timedelta

import pytest
from pytest_homeassistant_custom_component.common import (
    async_fire_time_changed,
    async_mock_service,
)

from .conftest import CODE, GARAGE, MAISON, arm_both, zone


async def test_une_entite_par_zone(hass, coord):
    ids = [p["entity_id"] for p in coord.get_zone_entities_payload()]
    assert len(ids) == 3
    assert all(hass.states.get(i) for i in ids)


async def test_declenchement_garage_isole(coord):
    await arm_both(coord)
    await coord.async_trigger("test", zone_id=GARAGE)
    assert zone(coord, GARAGE) == "triggered"
    assert zone(coord, MAISON) == "armed_home"


@pytest.mark.parametrize(
    "maison,garage", [("armed_away", "armed_home"), ("armed_home", "armed_away")]
)
async def test_sirene_suit_le_mode_de_la_zone(coord, maison, garage):
    """La politique de sirène doit être celle de la zone déclenchée."""
    await coord.async_arm_zone(GARAGE, garage, code=CODE)
    await coord.async_arm_zone(MAISON, maison, code=CODE)
    seen = []

    async def fake(policy):
        seen.append(policy)

    coord._async_activate_sirens = fake
    await coord.async_trigger("test", zone_id=GARAGE)
    assert seen == [coord.mode_configs[garage]["siren_policy"]]


async def test_desarmement_auto_ne_touche_pas_les_autres_zones(hass, coord, freezer):
    """Fin de sirène avec l'option active : la maison doit rester armée."""
    async_mock_service(hass, "siren", "turn_on")
    async_mock_service(hass, "siren", "turn_off")
    coord.custom_sirens = [{"entity_id": "siren.test", "location": "interior"}]
    coord.logics["disarm_after_trigger"] = True
    await arm_both(coord)
    await coord.async_trigger("test", zone_id=GARAGE)
    assert coord._siren_stop_unsubs, "la sirène de test n'a pas démarré"
    freezer.tick(timedelta(minutes=31))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert zone(coord, GARAGE) == "disarmed"
    assert zone(coord, MAISON) == "armed_home"


async def test_suppression_de_zone_retire_son_entite(hass, coord):
    old = next(p["entity_id"] for p in coord.get_zone_entities_payload() if p["zone_id"] == GARAGE)
    await coord.async_handle_ui_action(
        "update_zones_persons", {"alarmZones": [{"id": MAISON, "name": "Maison"}]}
    )
    await hass.async_block_till_done()
    assert hass.states.get(old) is None
