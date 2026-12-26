"""Codes PIN : refus propres, verrouillage."""
import pytest
from homeassistant.exceptions import ServiceValidationError

from .conftest import CODE, GARAGE, MAISON, arm_both, zone


def panels(hass, c):
    return {p["zone_id"]: p["entity_id"] for p in c.get_zone_entities_payload()}


async def call(hass, service, entity_id, **data):
    await hass.services.async_call(
        "alarm_control_panel", service, {"entity_id": entity_id, **data}, blocking=True
    )


@pytest.mark.parametrize("target", ["global", MAISON])
@pytest.mark.parametrize("data", [{}, {"code": "0000"}])
async def test_desarmement_refuse(hass, coord, target, data):
    await arm_both(coord)
    with pytest.raises(ServiceValidationError):
        await call(hass, "alarm_disarm", panels(hass, coord)[target], **data)
    assert zone(coord, MAISON) == "armed_home"


async def test_bon_code_desarme_une_seule_zone(hass, coord):
    await arm_both(coord)
    await call(hass, "alarm_disarm", panels(hass, coord)[GARAGE], code=CODE)
    assert zone(coord, GARAGE) == "disarmed"
    assert zone(coord, MAISON) == "armed_home"
    assert coord.alarm_state == "partially_armed"


async def test_verrouillage_apres_echecs(coord):
    await arm_both(coord)
    for _ in range(5):
        await coord.async_disarm_zone(MAISON, code="0000")
    ok, msg = await coord.async_disarm_zone(MAISON, code=CODE)
    assert not ok, msg
