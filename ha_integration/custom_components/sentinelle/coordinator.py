"""Coordinateur central Python pour l'alarme domotique Sentinelle."""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta
import logging
import math
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval
from homeassistant.helpers.storage import Store

from .const import (
    ARM_MODES,
    BEHAVIOR_DELAYED,
    BEHAVIOR_INSTANT,
    BEHAVIOR_OFF,
    CATEGORY_MOTION,
    CATEGORY_OPENING,
    CATEGORY_TAMPER,
    CATEGORY_TECHNICAL,
    CONF_ALEXA_SPEAKERS,
    CONF_BYPASS_OPEN,
    CONF_CAMERAS,
    CONF_DURESS_CODE,
    CONF_EXTERIOR_SIRENS,
    CONF_GEO_AUTO_ARM,
    CONF_GEO_AUTO_DISARM,
    CONF_GEO_DISTANCE,
    CONF_GOOGLE_SPEAKERS,
    CONF_HOME_ZONE,
    CONF_INTERIOR_SIRENS,
    CONF_INTRUSION_CONFIRMATION,
    CONF_INTRUSION_DELAY,
    CONF_MODE_CONFIGS,
    CONF_MOTION_SENSORS,
    CONF_NAME,
    CONF_NOTIFY_SERVICES,
    CONF_OPENING_SENSORS,
    CONF_PERSONS,
    CONF_PIN_CODE,
    CONF_PIN_USERS,
    CONF_PUSH_ENABLED,
    CONF_RFID_BADGES,
    CONF_SENSOR_RULES,
    CONF_TAMPER_SENSORS,
    CONF_TECHNICAL_SENSORS,
    CONF_TTS_ENABLED,
    CONF_TTS_RULES,
    CONF_ZONES,
    DEFAULT_LOGICS,
    DEFAULT_MODE_CONFIGS,
    DEFAULT_TTS_RULES,
    DOMAIN,
    MODE_AWAY,
    MODE_HOME,
    MODE_NIGHT,
    PRESET_EXPORT_CONFIG,
    SIREN_ALL,
    SIREN_SILENT,
    STATE_ARMED_AWAY,
    STATE_ARMED_HOME,
    STATE_ARMED_NIGHT,
    STATE_ARMING,
    STATE_DISARMED,
    STATE_PENDING,
    STATE_TRIGGERED,
    STORAGE_KEY,
    STORAGE_VERSION,
)

_LOGGER = logging.getLogger(__name__)

OPEN_STATES = {"on", "open", "detected", "true", "unsafe", "triggered"}

_OPENING_DEVICE_CLASSES = {"door", "window", "opening", "garage_door", "lock"}
_MOTION_DEVICE_CLASSES = {"motion", "occupancy", "presence", "moving", "vibration"}
_TAMPER_DEVICE_CLASSES = {"tamper"}
_TECHNICAL_DEVICE_CLASSES = {"smoke", "gas", "carbon_monoxide", "moisture", "heat", "safety"}


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


class SentinelleCoordinator:
    """Gère l'état de l'alarme, capteurs, caméras, sirènes, TTS, push, RFID et logiques."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.store = Store(hass, STORAGE_VERSION, f"{STORAGE_KEY}.{entry.entry_id}")

        self._listeners: list[CALLBACK_TYPE] = []
        self._unsub_state_track: CALLBACK_TYPE | None = None
        self._unsub_person_track: CALLBACK_TYPE | None = None
        self._unsub_camera_track: CALLBACK_TYPE | None = None
        self._unsub_tag_event: CALLBACK_TYPE | None = None
        self._unsub_timer: CALLBACK_TYPE | None = None

        self.alarm_state: str = STATE_DISARMED
        self.target_mode: str | None = None
        self.countdown_remaining: int = 0
        self.trigger_reason: str | None = None
        self.last_auth_by: str | None = None
        self.last_updated_at: str = datetime.now().isoformat()

        self.tts_enabled: bool = True
        self.push_enabled: bool = True
        self.bypassed_sensors: set[str] = set()
        self.mode_configs: dict[str, dict[str, Any]] = deepcopy(DEFAULT_MODE_CONFIGS)
        self.logics: dict[str, Any] = deepcopy(DEFAULT_LOGICS)
        self.sensor_rules: dict[str, dict[str, str]] = {}
        self.sensor_categories: dict[str, str] = {}
        self.pin_users: list[dict[str, Any]] = []
        self.duress_code: str = ""
        self.rfid_badges: list[dict[str, Any]] = []
        self.tts_rules: dict[str, dict[str, Any]] = deepcopy(DEFAULT_TTS_RULES)
        self.events: list[dict[str, Any]] = []
        self._recent_sensor_triggers: dict[str, datetime] = {}

    @property
    def name(self) -> str:
        return str(self._merged_opt(CONF_NAME, "Sentinelle"))

    @property
    def all_sensor_entities(self) -> list[str]:
        return list(self.sensor_categories.keys())

    @property
    def interior_sirens(self) -> list[str]:
        return list(self._merged_opt(CONF_INTERIOR_SIRENS, PRESET_EXPORT_CONFIG.get("interior_sirens", [])))

    @property
    def exterior_sirens(self) -> list[str]:
        return list(self._merged_opt(CONF_EXTERIOR_SIRENS, PRESET_EXPORT_CONFIG.get("exterior_sirens", [])))

    @property
    def has_sirens(self) -> bool:
        return len(self.interior_sirens) + len(self.exterior_sirens) > 0

    @property
    def google_speakers(self) -> list[str]:
        return list(self._merged_opt(CONF_GOOGLE_SPEAKERS, PRESET_EXPORT_CONFIG.get("google_speakers", [])))

    @property
    def alexa_speakers(self) -> list[str]:
        raw = self._merged_opt(CONF_ALEXA_SPEAKERS, PRESET_EXPORT_CONFIG.get("alexa_speakers", []))
        if isinstance(raw, str):
            return [s.strip() for s in raw.split(",") if s.strip()]
        return list(raw)

    @property
    def notify_services(self) -> list[str]:
        raw = self._merged_opt(CONF_NOTIFY_SERVICES, [])
        if isinstance(raw, str):
            return [s.strip() for s in raw.split(",") if s.strip()]
        return list(raw)

    @property
    def cameras(self) -> list[str]:
        configured = list(self._merged_opt(CONF_CAMERAS, PRESET_EXPORT_CONFIG.get("cameras", [])))
        if configured:
            return configured
        return [st.entity_id for st in self.hass.states.async_all("camera")]

    @property
    def home_zone(self) -> str:
        return str(self._merged_opt(CONF_HOME_ZONE, "zone.home") or "zone.home")

    @property
    def zones(self) -> list[str]:
        configured = list(self._merged_opt(CONF_ZONES, PRESET_EXPORT_CONFIG.get("zones", [])))
        if configured:
            return configured
        return [st.entity_id for st in self.hass.states.async_all("zone")]

    @property
    def persons(self) -> list[str]:
        configured = list(self._merged_opt(CONF_PERSONS, PRESET_EXPORT_CONFIG.get("persons", [])))
        if configured:
            return configured
        return [st.entity_id for st in self.hass.states.async_all("person")]

    def _merged_opt(self, key: str, default: Any = None) -> Any:
        if key in self.entry.options:
            return self.entry.options[key]
        if key in self.entry.data:
            return self.entry.data[key]
        return default

    def _own_entity_ids(self) -> set[str]:
        registry = er.async_get(self.hass)
        return {
            ent.entity_id
            for ent in er.async_entries_for_config_entry(registry, self.entry.entry_id)
        }

    def _build_sensor_catalog(self) -> None:
        self.sensor_categories.clear()
        mapping = [
            (CONF_OPENING_SENSORS, CATEGORY_OPENING),
            (CONF_MOTION_SENSORS, CATEGORY_MOTION),
            (CONF_TAMPER_SENSORS, CATEGORY_TAMPER),
            (CONF_TECHNICAL_SENSORS, CATEGORY_TECHNICAL),
        ]
        for conf_key, category in mapping:
            for eid in self._merged_opt(conf_key, []) or []:
                self.sensor_categories[eid] = category

        for preset_sensor in PRESET_EXPORT_CONFIG.get("sensors", []):
            eid = preset_sensor.get("entity_id")
            cat = preset_sensor.get("category", CATEGORY_OPENING)
            if eid and eid not in self.sensor_categories:
                self.sensor_categories[eid] = cat
                if eid not in self.sensor_rules and isinstance(preset_sensor.get("mode_rules"), dict):
                    self.sensor_rules[eid] = dict(preset_sensor["mode_rules"])

        # Découverte automatique lors d'une installation zéro-config sans capteurs restreints
        if not self.sensor_categories:
            own_ids = self._own_entity_ids()
            for st in self.hass.states.async_all("binary_sensor"):
                if st.entity_id in own_ids or st.entity_id.startswith("binary_sensor.sentinelle_"):
                    continue
                dc = str(st.attributes.get("device_class", "")).lower()
                if dc in _TAMPER_DEVICE_CLASSES:
                    cat = CATEGORY_TAMPER
                elif dc in _TECHNICAL_DEVICE_CLASSES:
                    cat = CATEGORY_TECHNICAL
                elif dc in _MOTION_DEVICE_CLASSES:
                    cat = CATEGORY_MOTION
                elif dc in _OPENING_DEVICE_CLASSES:
                    cat = CATEGORY_OPENING
                else:
                    continue
                self.sensor_categories[st.entity_id] = cat

        for eid, cat in self.sensor_categories.items():
            if eid not in self.sensor_rules:
                self.sensor_rules[eid] = {
                    mode: self.mode_configs[mode]["category_defaults"].get(cat, BEHAVIOR_INSTANT)
                    for mode in ARM_MODES
                }

    async def async_initialize(self) -> None:
        """Charge l'état persisté et démarre les écouteurs Home Assistant."""
        saved = await self.store.async_load() or {}

        preset_modes = PRESET_EXPORT_CONFIG.get("mode_configs") or DEFAULT_MODE_CONFIGS
        self.mode_configs = deepcopy(saved.get("mode_configs") or self._merged_opt(CONF_MODE_CONFIGS) or preset_modes)
        self.sensor_rules = deepcopy(saved.get("sensor_rules") or self._merged_opt(CONF_SENSOR_RULES) or {})
        self.tts_enabled = bool(saved.get("tts_enabled", self._merged_opt(CONF_TTS_ENABLED, True)))
        self.push_enabled = bool(saved.get("push_enabled", self._merged_opt(CONF_PUSH_ENABLED, True)))
        self.tts_rules = deepcopy(saved.get("tts_rules") or self._merged_opt(CONF_TTS_RULES) or DEFAULT_TTS_RULES)
        self.bypassed_sensors = set(saved.get("bypassed_sensors", []))
        self.events = list(saved.get("events", []))[:60]

        preset_logics = PRESET_EXPORT_CONFIG.get("logics") or DEFAULT_LOGICS
        base_logics = deepcopy(saved.get("logics") or preset_logics)
        self.logics = {
            "intrusion_confirmation_enabled": bool(
                self._merged_opt(CONF_INTRUSION_CONFIRMATION, base_logics.get("intrusion_confirmation_enabled", False))
            ),
            "intrusion_confirmation_delay_sec": int(
                self._merged_opt(CONF_INTRUSION_DELAY, base_logics.get("intrusion_confirmation_delay_sec", 30))
            ),
            "bypass_open_sensors": bool(
                self._merged_opt(CONF_BYPASS_OPEN, base_logics.get("bypass_open_sensors", False))
            ),
            "geo_auto_arm_enabled": bool(
                self._merged_opt(CONF_GEO_AUTO_ARM, base_logics.get("geo_auto_arm_enabled", False))
            ),
            "geo_reminder_distance_meters": int(
                self._merged_opt(CONF_GEO_DISTANCE, base_logics.get("geo_reminder_distance_meters", 250))
            ),
            "geo_auto_disarm_enabled": bool(
                self._merged_opt(CONF_GEO_AUTO_DISARM, base_logics.get("geo_auto_disarm_enabled", False))
            ),
        }

        opt_pin = str(self._merged_opt(CONF_PIN_CODE, "") or "").strip()
        raw_users = self._merged_opt(CONF_PIN_USERS) or PRESET_EXPORT_CONFIG.get("pin_users") or []
        self.pin_users = list(saved.get("pin_users") or raw_users)
        if opt_pin:
            if self.pin_users:
                self.pin_users[0] = {**self.pin_users[0], "code": opt_pin, "active": True}
            else:
                self.pin_users = [{"name": "Administrateur", "code": opt_pin, "role": "admin", "active": True}]
        elif not self.pin_users:
            self.pin_users = [{"name": "Administrateur", "code": "1234", "role": "admin", "active": True}]

        self.duress_code = str(
            self._merged_opt(CONF_DURESS_CODE, saved.get("duress_code", "")) or ""
        ).strip()

        raw_badges = self._merged_opt(CONF_RFID_BADGES) or PRESET_EXPORT_CONFIG.get("rfid_badges") or []
        if isinstance(raw_badges, str):
            self.rfid_badges = [
                {"uid": uid.strip().upper(), "label": f"Badge {idx+1}", "user_name": "Résident", "active": True}
                for idx, uid in enumerate(raw_badges.split(","))
                if uid.strip()
            ]
        else:
            self.rfid_badges = list(saved.get("rfid_badges") or raw_badges)

        self._build_sensor_catalog()

        restored_state = saved.get("alarm_state", STATE_DISARMED)
        if restored_state in (STATE_ARMED_HOME, STATE_ARMED_AWAY, STATE_ARMED_NIGHT):
            self.alarm_state = restored_state
            self.target_mode = restored_state
        else:
            self.alarm_state = STATE_DISARMED
            self.target_mode = None

        self._register_ha_listeners()

    def _register_ha_listeners(self) -> None:
        for unsub_attr in ("_unsub_state_track", "_unsub_person_track", "_unsub_camera_track", "_unsub_tag_event"):
            unsub = getattr(self, unsub_attr, None)
            if unsub:
                unsub()
                setattr(self, unsub_attr, None)

        tracked = self.all_sensor_entities
        if tracked:
            self._unsub_state_track = async_track_state_change_event(
                self.hass, tracked, self._async_on_sensor_change
            )

        cams = self.cameras
        if cams:
            self._unsub_camera_track = async_track_state_change_event(
                self.hass, cams, self._async_on_camera_change
            )

        tracked_persons = self.persons
        if tracked_persons:
            self._unsub_person_track = async_track_state_change_event(
                self.hass, tracked_persons, self._async_on_person_change
            )

        self._unsub_tag_event = self.hass.bus.async_listen(
            "tag_scanned", self._async_on_tag_scanned
        )

    async def async_shutdown(self) -> None:
        """Nettoie les écouteurs et temporisations."""
        self._cancel_timer()
        for unsub_attr in ("_unsub_state_track", "_unsub_person_track", "_unsub_camera_track", "_unsub_tag_event"):
            unsub = getattr(self, unsub_attr, None)
            if unsub:
                unsub()
                setattr(self, unsub_attr, None)

    @callback
    def async_add_listener(self, listener: CALLBACK_TYPE) -> CALLBACK_TYPE:
        self._listeners.append(listener)

        def _remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return _remove

    @callback
    def _notify_entities(self) -> None:
        self.last_updated_at = datetime.now().isoformat()
        for listener in list(self._listeners):
            listener()

    async def _async_save(self) -> None:
        await self.store.async_save(
            {
                "alarm_state": self.alarm_state,
                "mode_configs": self.mode_configs,
                "logics": self.logics,
                "sensor_rules": self.sensor_rules,
                "tts_enabled": self.tts_enabled,
                "push_enabled": self.push_enabled,
                "tts_rules": self.tts_rules,
                "bypassed_sensors": sorted(self.bypassed_sensors),
                "pin_users": self.pin_users,
                "duress_code": self.duress_code,
                "rfid_badges": self.rfid_badges,
                "events": self.events[:60],
            }
        )

    def _append_event(self, severity: str, title: str, detail: str, source: str) -> None:
        self.events.insert(
            0,
            {
                "timestamp": datetime.now().isoformat(),
                "severity": severity,
                "title": title,
                "detail": detail,
                "source": source,
            },
        )
        self.events = self.events[:60]

    def _cancel_timer(self) -> None:
        if self._unsub_timer:
            self._unsub_timer()
            self._unsub_timer = None
        self.countdown_remaining = 0

    def verify_pin(self, code: str | None) -> dict[str, Any] | None:
        if not code:
            return None
        cleaned = str(code).strip()
        for user in self.pin_users:
            if user.get("active", True) and str(user.get("code", "")).strip() == cleaned:
                return user
        return None

    def is_duress_pin(self, code: str | None) -> bool:
        if not code or not self.duress_code:
            return False
        return str(code).strip() == self.duress_code

    def is_sensor_open(self, entity_id: str) -> bool:
        st = self.hass.states.get(entity_id)
        if not st:
            return False
        return st.state.lower() in OPEN_STATES

    def get_sensor_behavior(self, entity_id: str, mode: str) -> str:
        cat = self.sensor_categories.get(entity_id, CATEGORY_OPENING)
        if cat in (CATEGORY_TAMPER, CATEGORY_TECHNICAL):
            return BEHAVIOR_INSTANT
        rules = self.sensor_rules.get(entity_id, {})
        if mode in rules and rules[mode] in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
            return rules[mode]
        return self.mode_configs.get(mode, DEFAULT_MODE_CONFIGS[MODE_AWAY])["category_defaults"].get(
            cat, BEHAVIOR_INSTANT
        )

    async def async_arm(self, mode: str, code: str | None = None, actor: str | None = None, bypass: bool = False) -> tuple[bool, str]:
        """Arme la centrale dans le mode demandé, y compris par bascule directe depuis un autre mode armé."""
        if mode not in ARM_MODES:
            return False, f"Mode d'armement invalide : {mode}"

        if actor is None:
            user = self.verify_pin(code)
            if not user:
                return False, "Code PIN invalide."
            actor = f"PIN {user['name']}"

        mode_cfg = self.mode_configs.get(mode, DEFAULT_MODE_CONFIGS[mode])
        auto_bypass = (
            bool(mode_cfg.get("auto_bypass_open", False))
            or bool(self.logics.get("bypass_open_sensors", False))
            or bypass
        )

        blocking: list[str] = []
        for eid in self.all_sensor_entities:
            if eid in self.bypassed_sensors:
                continue
            behavior = self.get_sensor_behavior(eid, mode)
            if behavior == BEHAVIOR_OFF:
                continue
            if self.is_sensor_open(eid):
                if auto_bypass:
                    self.bypassed_sensors.add(eid)
                else:
                    blocking.append(self._friendly_name(eid))

        if blocking:
            return False, f"Capteurs ouverts bloquants : {', '.join(blocking)}"

        self._cancel_timer()
        self._recent_sensor_triggers.clear()
        was_armed = self.alarm_state in (STATE_ARMED_HOME, STATE_ARMED_AWAY, STATE_ARMED_NIGHT)
        exit_delay = 0 if (mode == MODE_NIGHT or was_armed) else int(mode_cfg.get("exit_delay", 15))
        label = mode_cfg.get("label", mode)
        self.target_mode = mode
        self.trigger_reason = None
        self.last_auth_by = actor

        if exit_delay <= 0:
            self.alarm_state = mode
            verb = "Bascule directe vers" if was_armed else "Armement immédiat en mode"
            self._append_event("info", f"Alarme armée ({label})", f"{verb} {label} par {actor}.", actor)
            await self.async_announce_rule("armed", mode=label, actor=actor)
            await self.async_send_push(f"Alarme armée — {label}", f"{verb} {label} ({actor}).")
        else:
            self.alarm_state = STATE_ARMING
            self.countdown_remaining = exit_delay
            self._append_event("info", f"Armement {label} en cours", f"Temporisation de sortie {exit_delay}s ({actor}).", actor)
            await self.async_announce_rule("arming", mode=label, delay=exit_delay, actor=actor)
            self._start_countdown(exit_delay, self._async_finish_arming)

        self._notify_entities()
        await self._async_save()
        return True, "OK"

    async def _async_finish_arming(self) -> None:
        mode = self.target_mode or MODE_AWAY
        label = self.mode_configs.get(mode, {}).get("label", mode)
        self.alarm_state = mode
        self.countdown_remaining = 0
        self._append_event("info", f"Système armé ({label})", f"Protection active en mode {label}.", "Centrale Sentinelle")
        await self.async_announce_rule("armed", mode=label)
        await self.async_send_push(f"Alarme armée — {label}", f"La surveillance en mode {label} est désormais active.")
        self._notify_entities()
        await self._async_save()

    async def async_disarm(self, code: str | None = None, actor: str | None = None) -> tuple[bool, str]:
        """Désarme la centrale, ou déclenche l'alerte silencieuse si code sous contrainte."""
        is_duress = False
        if actor is None:
            if self.is_duress_pin(code):
                is_duress = True
                actor = "Code PIN"
            else:
                user = self.verify_pin(code)
                if not user:
                    return False, "Code PIN invalide."
                actor = f"PIN {user['name']}"

        self._cancel_timer()
        self._recent_sensor_triggers.clear()
        self.alarm_state = STATE_DISARMED
        self.target_mode = None
        self.trigger_reason = None
        self.last_auth_by = actor

        await self.async_silence_sirens()
        if is_duress:
            self._append_event(
                "critical",
                "Désactivation sous contrainte",
                "Alerte silencieuse déclenchée lors du désarmement.",
                "Sécurité",
            )
            await self.async_send_push(
                "ALERTE SILENCIEUSE — CONTRAINTE",
                "Désactivation effectuée avec le code sous contrainte.",
                critical=True,
                force=True,
            )
        else:
            self._append_event("info", "Alarme désarmée", f"Centrale désarmée par {actor}.", actor)
            await self.async_announce_rule("disarmed", actor=actor)
            await self.async_send_push("Alarme désarmée", f"Système désarmé par {actor}.")

        self._notify_entities()
        await self._async_save()
        return True, "OK"

    async def async_trigger(self, reason: str, sensor_name: str | None = None, is_24h: bool = False, category: str = CATEGORY_OPENING) -> None:
        """Déclenche l'alarme, les sirènes (selon politique du mode), les caméras, le TTS et le push."""
        self._cancel_timer()
        active_mode = self.target_mode or MODE_AWAY
        self.alarm_state = STATE_TRIGGERED
        self.trigger_reason = reason

        siren_policy = SIREN_ALL if is_24h else self.mode_configs.get(active_mode, {}).get("siren_policy", SIREN_ALL)
        await self._async_activate_sirens(siren_policy)
        await self._async_trigger_cameras()

        self._append_event("critical", "ALARME DÉCLENCHÉE", reason, sensor_name or "Centrale")

        rule_key = "intrusion"
        if category == CATEGORY_TAMPER:
            rule_key = "tamper"
        elif category == CATEGORY_TECHNICAL:
            rule_key = "technical"

        await self.async_announce_rule(rule_key, sensor=sensor_name or reason)
        await self.async_send_push("ALERTE CRITIQUE SENTINELLE", reason, critical=True)
        self._notify_entities()
        await self._async_save()

    def _start_countdown(self, seconds: int, on_expire_coro) -> None:
        self._cancel_timer()
        self.countdown_remaining = max(1, int(seconds))

        async def _tick(_now: datetime) -> None:
            self.countdown_remaining -= 1
            if self.countdown_remaining <= 0:
                self._cancel_timer()
                await on_expire_coro()
            else:
                self._notify_entities()

        self._unsub_timer = async_track_time_interval(
            self.hass, _tick, timedelta(seconds=1)
        )

    @callback
    def _async_on_sensor_change(self, event: Event) -> None:
        entity_id = event.data.get("entity_id")
        new_state = event.data.get("new_state")
        if not entity_id or not new_state:
            return
        if new_state.state.lower() not in OPEN_STATES:
            self._notify_entities()
            return
        self.hass.async_create_task(self._async_handle_sensor_triggered(entity_id))

    @callback
    def _async_on_camera_change(self, event: Event) -> None:
        self._notify_entities()

    @callback
    def _async_on_person_change(self, event: Event) -> None:
        self.hass.async_create_task(self._async_evaluate_geolocation())

    def _is_person_at_home(self, entity_id: str) -> bool:
        st = self.hass.states.get(entity_id)
        if not st:
            return False
        if st.state.lower() == "home":
            return True
        home_st = self.hass.states.get(self.home_zone)
        if home_st:
            p_lat = st.attributes.get("latitude")
            p_lon = st.attributes.get("longitude")
            h_lat = home_st.attributes.get("latitude")
            h_lon = home_st.attributes.get("longitude")
            if None not in (p_lat, p_lon, h_lat, h_lon):
                dist = _haversine_meters(float(p_lat), float(p_lon), float(h_lat), float(h_lon))
                limit = int(self.logics.get("geo_reminder_distance_meters", 250))
                return dist <= limit
        return False

    async def _async_evaluate_geolocation(self) -> None:
        tracked = self.persons
        if not tracked:
            return
        any_home = any(self._is_person_at_home(pid) for pid in tracked)
        all_away = all(not self._is_person_at_home(pid) for pid in tracked)

        if self.logics.get("geo_auto_arm_enabled") and self.alarm_state == STATE_DISARMED and all_away:
            await self.async_arm(MODE_AWAY, actor="Géolocalisation auto")
        elif (
            self.logics.get("geo_auto_disarm_enabled")
            and self.alarm_state in (STATE_ARMED_HOME, STATE_ARMED_AWAY, STATE_ARMED_NIGHT, STATE_ARMING, STATE_PENDING)
            and any_home
        ):
            await self.async_disarm(actor="Géolocalisation auto")

    async def _async_handle_sensor_triggered(self, entity_id: str) -> None:
        category = self.sensor_categories.get(entity_id, CATEGORY_OPENING)
        sensor_name = self._friendly_name(entity_id)

        if category in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
            label = "Sabotage" if category == CATEGORY_TAMPER else "Alerte technique 24h"
            await self.async_trigger(f"{label} : {sensor_name}", sensor_name=sensor_name, is_24h=True, category=category)
            return

        if entity_id in self.bypassed_sensors:
            return

        if self.alarm_state not in (STATE_ARMED_HOME, STATE_ARMED_AWAY, STATE_ARMED_NIGHT):
            self._notify_entities()
            return

        mode = self.alarm_state
        behavior = self.get_sensor_behavior(entity_id, mode)
        if behavior == BEHAVIOR_OFF:
            return

        # Logique de confirmation d'intrusion (>= 2 capteurs distincts sous X secondes)
        if self.logics.get("intrusion_confirmation_enabled"):
            now = datetime.now()
            window_sec = max(5, int(self.logics.get("intrusion_confirmation_delay_sec", 30)))
            self._recent_sensor_triggers = {
                eid: ts
                for eid, ts in self._recent_sensor_triggers.items()
                if (now - ts).total_seconds() <= window_sec
            }
            self._recent_sensor_triggers[entity_id] = now
            if len(self._recent_sensor_triggers) < 2:
                self._append_event(
                    "warning",
                    "Pré-alerte (confirmation requise)",
                    f"1er capteur activé ({sensor_name}). En attente d'un 2e capteur sous {window_sec}s.",
                    sensor_name,
                )
                self._notify_entities()
                await self._async_save()
                return

        if behavior == BEHAVIOR_INSTANT:
            await self.async_trigger(f"Intrusion immédiate ({sensor_name})", sensor_name=sensor_name, category=category)
            return

        entry_delay = int(self.mode_configs.get(mode, {}).get("entry_delay", 15))
        if entry_delay <= 0:
            await self.async_trigger(f"Intrusion ({sensor_name})", sensor_name=sensor_name, category=category)
            return

        if self.alarm_state != STATE_PENDING:
            self.alarm_state = STATE_PENDING
            self.trigger_reason = f"Délai d'entrée : {sensor_name}"
            self._append_event("warning", "Temporisation d'entrée", f"Détection sur {sensor_name} ({entry_delay}s).", sensor_name)
            await self.async_announce_rule("entry_delay", sensor=sensor_name, delay=entry_delay)
            await self.async_send_push("Temporisation d'entrée", f"{sensor_name} activé. Désarmez sous {entry_delay}s.")

            async def _on_entry_expired() -> None:
                await self.async_trigger(f"Délai d'entrée expiré ({sensor_name})", sensor_name=sensor_name, category=category)

            self._start_countdown(entry_delay, _on_entry_expired)
            self._notify_entities()
            await self._async_save()

    @callback
    def _async_on_tag_scanned(self, event: Event) -> None:
        tag_id = str(event.data.get("tag_id", "")).strip().upper()
        if not tag_id:
            return
        self.hass.async_create_task(self.async_handle_rfid_scan(tag_id))

    async def async_handle_rfid_scan(self, tag_uid: str, target_mode: str = MODE_AWAY) -> tuple[bool, str]:
        cleaned = tag_uid.strip().upper()
        badge = next(
            (b for b in self.rfid_badges if b.get("active", True) and str(b.get("uid", "")).strip().upper() == cleaned),
            None,
        )
        if not badge:
            self._append_event("warning", "Badge RFID refusé", f"UID inconnu : {cleaned}", "Lecteur RFID")
            self._notify_entities()
            await self._async_save()
            return False, f"Badge RFID inconnu : {cleaned}"

        actor = f"Badge RFID {badge.get('user_name') or badge.get('label') or cleaned}"
        if self.alarm_state == STATE_DISARMED:
            return await self.async_arm(target_mode, actor=actor)
        return await self.async_disarm(actor=actor)

    async def async_set_sensor_mode_rule(self, entity_id: str, mode: str, behavior: str) -> None:
        if mode not in ARM_MODES or behavior not in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
            return
        if entity_id not in self.sensor_rules:
            self.sensor_rules[entity_id] = {}
        self.sensor_rules[entity_id][mode] = behavior
        self._append_event("info", "Règle capteur modifiée", f"{self._friendly_name(entity_id)} -> {mode}: {behavior}", "Configuration")
        self._notify_entities()
        await self._async_save()

    async def async_set_mode_config(self, mode: str, patch: dict[str, Any]) -> None:
        if mode not in ARM_MODES:
            return
        cfg = self.mode_configs.setdefault(mode, deepcopy(DEFAULT_MODE_CONFIGS[mode]))
        for key in ("exit_delay", "entry_delay", "siren_policy", "auto_bypass_open"):
            if key in patch and patch[key] is not None:
                cfg[key] = patch[key]
        self._append_event("info", "Mode mis à jour", f"Configuration du mode {cfg.get('label', mode)} enregistrée.", "Configuration")
        self._notify_entities()
        await self._async_save()

    async def async_set_logics(self, patch: dict[str, Any]) -> None:
        for key in DEFAULT_LOGICS:
            if key in patch and patch[key] is not None:
                self.logics[key] = patch[key]
        self._append_event("info", "Logiques mises à jour", "Paramètres comportement/géolocalisation enregistrés.", "Configuration")
        self._notify_entities()
        await self._async_save()

    async def async_set_push_enabled(self, enabled: bool) -> None:
        self.push_enabled = bool(enabled)
        self._notify_entities()
        await self._async_save()

    async def _async_activate_sirens(self, policy: str) -> None:
        if policy == SIREN_SILENT:
            return
        targets = list(self.interior_sirens)
        if policy == SIREN_ALL:
            targets.extend(self.exterior_sirens)

        for entity_id in targets:
            domain = entity_id.split(".")[0]
            service_domain = domain if domain in ("siren", "switch", "light") else "homeassistant"
            if self.hass.services.has_service(service_domain, "turn_on"):
                await self.hass.services.async_call(
                    service_domain, "turn_on", {"entity_id": entity_id}, blocking=False
                )

    async def async_silence_sirens(self) -> None:
        for entity_id in self.interior_sirens + self.exterior_sirens:
            domain = entity_id.split(".")[0]
            service_domain = domain if domain in ("siren", "switch", "light") else "homeassistant"
            if self.hass.services.has_service(service_domain, "turn_off"):
                await self.hass.services.async_call(
                    service_domain, "turn_off", {"entity_id": entity_id}, blocking=False
                )

    async def _async_trigger_cameras(self) -> None:
        for cam in self.cameras:
            if self.hass.services.has_service("camera", "snapshot"):
                await self.hass.services.async_call(
                    "camera",
                    "snapshot",
                    {"entity_id": cam, "filename": f"/config/www/sentinelle_{cam.replace('.', '_')}.jpg"},
                    blocking=False,
                )

    async def async_announce_rule(self, rule_key: str, **kwargs: Any) -> None:
        if not self.tts_enabled:
            return
        rule = self.tts_rules.get(rule_key)
        if not rule or not rule.get("enabled", True):
            return
        template = str(rule.get("template", ""))
        try:
            message = template.format(
                mode=kwargs.get("mode", ""),
                delay=kwargs.get("delay", 0),
                actor=kwargs.get("actor", "utilisateur"),
                sensor=kwargs.get("sensor", "capteur"),
            )
        except Exception:
            message = template
        await self.async_announce_tts(message)

    async def async_announce_tts(self, message: str) -> None:
        if not message.strip():
            return
        for speaker in self.google_speakers:
            if self.hass.services.has_service("tts", "google_translate_say"):
                await self.hass.services.async_call(
                    "tts",
                    "google_translate_say",
                    {"entity_id": speaker, "message": message, "language": "fr"},
                    blocking=False,
                )
            elif self.hass.services.has_service("tts", "cloud_say"):
                await self.hass.services.async_call(
                    "tts",
                    "cloud_say",
                    {"entity_id": speaker, "message": message},
                    blocking=False,
                )

        for alexa in self.alexa_speakers:
            if alexa.startswith("notify.") and "." in alexa:
                _, srv = alexa.split(".", 1)
                if self.hass.services.has_service("notify", srv):
                    await self.hass.services.async_call(
                        "notify",
                        srv,
                        {"message": message, "data": {"type": "tts"}},
                        blocking=False,
                    )
            elif self.hass.services.has_service("notify", "alexa_media"):
                await self.hass.services.async_call(
                    "notify",
                    "alexa_media",
                    {"target": alexa, "message": message, "data": {"type": "tts"}},
                    blocking=False,
                )

    async def async_send_push(
        self, title: str, message: str, critical: bool = False, force: bool = False
    ) -> None:
        if not self.push_enabled and not force:
            return
        payload: dict[str, Any] = {"title": title, "message": message}
        if critical:
            payload["data"] = {
                "priority": "high",
                "ttl": 0,
                "push": {"sound": {"name": "default", "critical": 1, "volume": 1.0}},
            }
        for srv_full in self.notify_services:
            srv = srv_full.replace("notify.", "")
            if self.hass.services.has_service("notify", srv):
                await self.hass.services.async_call("notify", srv, payload, blocking=False)

    def _friendly_name(self, entity_id: str) -> str:
        st = self.hass.states.get(entity_id)
        if st and st.attributes.get("friendly_name"):
            return str(st.attributes["friendly_name"])
        return entity_id

    def serialize_for_frontend(self) -> dict[str, Any]:
        sensors_payload = []
        for eid, cat in self.sensor_categories.items():
            st = self.hass.states.get(eid)
            sensors_payload.append(
                {
                    "entity_id": eid,
                    "name": self._friendly_name(eid),
                    "category": cat,
                    "state": st.state if st else "unknown",
                    "open": self.is_sensor_open(eid),
                    "bypassed": eid in self.bypassed_sensors,
                    "always_24h": cat in (CATEGORY_TAMPER, CATEGORY_TECHNICAL),
                    "mode_rules": {
                        mode: self.get_sensor_behavior(eid, mode) for mode in ARM_MODES
                    },
                }
            )
        cameras_payload = []
        for cam in self.cameras:
            st = self.hass.states.get(cam)
            cameras_payload.append(
                {
                    "entity_id": cam,
                    "name": self._friendly_name(cam),
                    "state": st.state if st else "unknown",
                }
            )
        return {
            "name": self.name,
            "alarm_state": self.alarm_state,
            "target_mode": self.target_mode,
            "countdown_remaining": self.countdown_remaining,
            "trigger_reason": self.trigger_reason,
            "last_auth_by": self.last_auth_by,
            "tts_enabled": self.tts_enabled,
            "push_enabled": self.push_enabled,
            "has_sirens": self.has_sirens,
            "mode_configs": self.mode_configs,
            "logics": self.logics,
            "sensors": sensors_payload,
            "interior_sirens": self.interior_sirens,
            "exterior_sirens": self.exterior_sirens,
            "google_speakers": self.google_speakers,
            "alexa_speakers": self.alexa_speakers,
            "rfid_badges": self.rfid_badges,
            "cameras": self.cameras,
            "cameras_states": cameras_payload,
            "zones": self.zones,
            "persons": self.persons,
            "events": self.events[:20],
        }
