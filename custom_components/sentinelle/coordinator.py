"""Coordinateur central Python pour l'alarme domotique Sentinelle."""
from __future__ import annotations

import asyncio
import base64
import ftplib
import hashlib
import hmac
import json
import logging
import math
import os
import re
import secrets
import shutil
import ssl
import subprocess
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid
from copy import deepcopy
from datetime import datetime, timedelta
from typing import Any, ClassVar

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import __version__ as HA_VERSION
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import (
    async_call_later,
    async_track_state_change_event,
    async_track_time_interval,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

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
    CONF_PIN_USERS,
    CONF_PUSH_ENABLED,
    CONF_RFID_BADGES,
    CONF_SENSOR_RULES,
    CONF_TAMPER_SENSORS,
    CONF_TECHNICAL_SENSORS,
    CONF_TTS_ENABLED,
    CONF_TTS_RULES,
    CONF_ZONES,
    DEFAULT_ALARM_ZONES,
    DEFAULT_LOGICS,
    DEFAULT_MODE_CONFIGS,
    DEFAULT_TTS_RULES,
    DOMAIN,
    MODE_AWAY,
    MODE_HOME,
    MODE_NIGHT,
    PIN_FAILURE_WINDOW_SEC,
    PIN_GLOBAL_MAX_FAILED_ATTEMPTS,
    PIN_LOCKOUT_DURATION_SEC,
    PIN_MAX_FAILED_ATTEMPTS,
    PIN_PBKDF2_ITERATIONS,
    PRESET_EXPORT_CONFIG,
    SIREN_ALL,
    SIREN_SILENT,
    STATE_ARMED_AWAY,
    STATE_ARMED_HOME,
    STATE_ARMED_NIGHT,
    STATE_ARMING,
    STATE_DISARMED,
    STATE_PARTIALLY_ARMED,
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


def _as_str_list(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        return [s.strip() for s in raw.split(",") if s.strip()]
    if isinstance(raw, (list, tuple, set)):
        return [str(s).strip() for s in raw if str(s).strip()]
    return []


def _is_valid_pin_format(code: str | None) -> bool:
    if code is None:
        return False
    cleaned = str(code).strip()
    return cleaned.isdigit() and 4 <= len(cleaned) <= 8


def _is_pin_hashed(stored: str | None) -> bool:
    if not stored:
        return False
    parts = str(stored).strip().split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2":
        return False
    try:
        iters = int(parts[1])
        bytes.fromhex(parts[2])
        bytes.fromhex(parts[3])
        return iters > 0 and len(parts[2]) >= 16 and len(parts[3]) >= 32
    except ValueError:
        return False


def _hash_pin(code: str, iterations: int = PIN_PBKDF2_ITERATIONS) -> str:
    cleaned = str(code).strip()
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        cleaned.encode("utf-8"),
        bytes.fromhex(salt),
        iterations,
    ).hex()
    return f"pbkdf2${iterations}${salt}${digest}"


def _verify_pin_value(candidate: str | None, stored: str | None) -> bool:
    if candidate is None or not stored:
        return False
    cleaned = str(candidate).strip()
    stored_str = str(stored).strip()
    if not cleaned or not stored_str:
        return False
    if _is_pin_hashed(stored_str):
        try:
            _, iter_str, salt_hex, expected_hex = stored_str.split("$", 3)
            iters = int(iter_str)
            derived_hex = hashlib.pbkdf2_hmac(
                "sha256",
                cleaned.encode("utf-8"),
                bytes.fromhex(salt_hex),
                iters,
            ).hex()
            return hmac.compare_digest(derived_hex, expected_hex)
        except (ValueError, TypeError):
            return False
    return hmac.compare_digest(cleaned, stored_str)


def _encrypt_pin_for_admin(code: str, key_hex: str) -> str:
    cleaned = str(code).strip()
    if not _is_valid_pin_format(cleaned) or not key_hex:
        return ""
    try:
        key = bytes.fromhex(key_hex)
    except ValueError:
        return ""
    nonce = secrets.token_bytes(16)
    pad = hashlib.sha256(key + nonce).digest()
    plain = cleaned.encode("utf-8")
    ct = bytes(b ^ pad[i] for i, b in enumerate(plain))
    tag = hmac.new(key, nonce + ct, hashlib.sha256).hexdigest()[:16]
    return f"enc1${nonce.hex()}${ct.hex()}${tag}"


def _decrypt_pin_for_admin(enc: str | None, key_hex: str) -> str:
    if not enc or not key_hex:
        return ""
    parts = str(enc).strip().split("$")
    if len(parts) != 4 or parts[0] != "enc1":
        return ""
    try:
        key = bytes.fromhex(key_hex)
        nonce = bytes.fromhex(parts[1])
        ct = bytes.fromhex(parts[2])
        expected_tag = parts[3]
    except ValueError:
        return ""
    actual_tag = hmac.new(key, nonce + ct, hashlib.sha256).hexdigest()[:16]
    if not hmac.compare_digest(actual_tag, expected_tag):
        return ""
    pad = hashlib.sha256(key + nonce).digest()
    if len(ct) > len(pad):
        return ""
    try:
        decoded = bytes(b ^ pad[i] for i, b in enumerate(ct)).decode("utf-8")
    except UnicodeDecodeError:
        return ""
    return decoded if _is_valid_pin_format(decoded) else ""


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
        self._unsub_guest_purge: CALLBACK_TYPE | None = None
        self._unsub_geo_rearm: CALLBACK_TYPE | None = None
        self._disarmed_by_geo: bool = False
        self._skip_next_armed_tts: bool = False
        self._person_away_state: dict[str, bool] = {}

        self.alarm_state: str = STATE_DISARMED
        self.target_mode: str | None = None
        self.countdown_remaining: int = 0
        self.trigger_reason: str | None = None
        self.trigger_zone_id: str | None = None
        self.trigger_zone_name: str | None = None
        self.alarm_zones: list[dict[str, str]] = deepcopy(DEFAULT_ALARM_ZONES)
        self.zone_states: dict[str, dict[str, Any]] = {}
        self.sensor_zones: dict[str, str] = {}
        self._zone_timers: dict[str, CALLBACK_TYPE] = {}
        self._zone_recent_triggers: dict[str, dict[str, datetime]] = {}
        self.last_auth_by: str | None = None
        self.last_updated_at: str = datetime.now().isoformat()

        self.tts_enabled: bool = True
        self.push_enabled: bool = True
        self.push_notification_mode: str = "default"
        self.push_custom_script_entity_id: str = ""
        self.push_custom_script_params: dict[str, Any] = {}
        self._available_scripts: list[dict[str, Any]] = []
        self.sidebar_enabled: bool = True
        self.language: str = "fr"
        self.bypassed_sensors: set[str] = set()
        self.simulated_open_sensors: set[str] = set()
        self.simulated_persons: dict[str, str] = {}
        self._sim_person_ignore_until: dict[str, float] = {}
        self.custom_sensors: dict[str, dict[str, Any]] = {}
        self.deleted_sensors: set[str] = set()
        self.siren_durations: dict[str, int] = {}
        self._siren_stop_unsubs: dict[str, CALLBACK_TYPE] = {}
        self._silent_trigger_stop_unsub: CALLBACK_TYPE | None = None
        self._active_sirens: set[str] = set()
        self._last_schedule_fired: set[str] = set()
        self.camera_overrides: dict[str, dict[str, Any]] = {}
        self.custom_speakers: list[dict[str, Any]] | None = None
        self.custom_cameras: list[dict[str, Any]] | None = None
        self.custom_sirens: list[dict[str, Any]] | None = None
        self.custom_zones: list[str] | None = None
        self.custom_persons: list[str] | None = None
        self.custom_home_zone: str | None = None
        self.custom_notify_services: list[str] | None = None
        self.physical_keypads_enabled: bool = False
        self.selected_keypads: list[str] = []
        self.storage_config: dict[str, dict[str, Any]] = {
            "local": {
                "enabled": False,
                "folder": "/media/sentinelle",
                "max_files": 200,
                "max_size_mb": 1024,
                "max_trigger_minutes": 10,
                "max_retention_days": 30,
                "delete_on_media_delete": True,
            },
            "webdav": {
                "enabled": False,
                "url": "",
                "username": "",
                "password": "",
                "remote_folder": "/sentinelle",
                "verify_ssl": True,
                "max_files": 200,
                "max_size_mb": 1024,
                "max_trigger_minutes": 10,
                "max_retention_days": 30,
                "delete_on_media_delete": False,
            },
            "ftp": {
                "enabled": False,
                "host": "",
                "port": 21,
                "username": "",
                "password": "",
                "remote_folder": "/sentinelle",
                "max_files": 200,
                "max_size_mb": 1024,
                "max_trigger_minutes": 10,
                "max_retention_days": 30,
                "delete_on_media_delete": False,
            },
            "samba": {
                "enabled": False,
                "host": "",
                "port": 445,
                "share": "",
                "domain": "",
                "username": "",
                "password": "",
                "remote_folder": "/sentinelle",
                "max_files": 200,
                "max_size_mb": 1024,
                "max_trigger_minutes": 10,
                "max_retention_days": 30,
                "delete_on_media_delete": False,
            },
        }
        self.mqtt_config: dict[str, Any] = self._default_mqtt_config()
        self._mqtt_client: Any = None
        self._mqtt_connected: bool = False
        self._mqtt_last_error: str | None = None
        self._mqtt_last_published_at: str | None = None
        self._mqtt_last_state_sig: str | None = None
        self._last_storage_prune_monotonic: float = 0.0
        self._available_storage_folders: list[str] = [
            "/media/sentinelle",
            "/media",
            "/share/sentinelle",
            "/share",
            "/backup",
        ]
        self._recording_tasks: dict[str, asyncio.Task[None]] = {}
        self._recording_cameras: set[str] = set()
        self._zone_entities_sync_cb: Any = None
        self.mode_configs: dict[str, dict[str, Any]] = deepcopy(DEFAULT_MODE_CONFIGS)
        self.logics: dict[str, Any] = deepcopy(DEFAULT_LOGICS)
        self.sensor_rules: dict[str, dict[str, str]] = {}
        self.sensor_categories: dict[str, str] = {}
        self.pin_users: list[dict[str, Any]] = []
        self.guest_users: list[dict[str, Any]] = []
        self.guest_alert_recipients: list[str] = []
        self._pin_cipher_key: str = ""
        self.duress_code: str = ""
        self.duress_config: dict[str, Any] = {
            "enabled": False,
            "code": "",
            "alert_channels": {"push": True, "other": False},
            "other_note": "",
        }
        self.rfid_badges: list[dict[str, Any]] = []
        self.tts_rules: dict[str, dict[str, Any]] = deepcopy(DEFAULT_TTS_RULES)
        self.events: list[dict[str, Any]] = []
        self.diagnostic_events: list[dict[str, Any]] = []
        self.pending_network_queue: dict[str, list[dict[str, Any]]] = {"pushes": [], "uploads": []}
        self.last_selftest: dict[str, Any] | None = None
        self.power_status: dict[str, Any] = {
            "entity_id": "",
            "battery_entity_id": "",
            "state": "unknown",
            "on_battery": False,
            "battery_percent": None,
            "last_changed_at": None,
        }
        self._last_heartbeat_at: float = 0.0
        self._last_selftest_key: str = ""
        self._last_power_battery_alert_at: float = 0.0
        self._unsub_power_track: CALLBACK_TYPE | None = None
        self._recent_sensor_triggers: dict[str, datetime] = {}
        self._pin_failed_attempts: dict[str, list[float]] = {}
        self._pin_locked_until: dict[str, float] = {}
        self._pin_global_failed_attempts: list[float] = []
        self._pin_global_locked_until: float = 0.0
        self._startup_grace_until: float = 0.0
        self._resync_open_sensors: set[str] = set()
        self._unsub_resync_check: CALLBACK_TYPE | None = None
        self._sensor_offline_at: dict[str, float] = {}
        self._sensor_mass_loss: set[str] = set()
        self._offline_history: list[tuple[float, str]] = []
        self._pending_unavailable_sensors: set[str] = set()
        self._pending_unavailable_critical: bool = False
        self._unsub_unavailable_push: CALLBACK_TYPE | None = None

    @property
    def name(self) -> str:
        return str(self._merged_opt(CONF_NAME, "Sentinelle"))

    @property
    def all_sensor_entities(self) -> list[str]:
        return list(self.sensor_categories.keys())

    @property
    def interior_sirens(self) -> list[str]:
        if self.custom_sirens is not None:
            return [s["entity_id"] for s in self.custom_sirens if s.get("entity_id") and s.get("location") == "interior"]
        configured = _as_str_list(self._merged_opt(CONF_INTERIOR_SIRENS, PRESET_EXPORT_CONFIG.get("interior_sirens", [])))
        if configured:
            return configured
        return [st.entity_id for st in self.hass.states.async_all("siren")]

    @property
    def exterior_sirens(self) -> list[str]:
        if self.custom_sirens is not None:
            return [s["entity_id"] for s in self.custom_sirens if s.get("entity_id") and s.get("location") == "exterior"]
        return _as_str_list(self._merged_opt(CONF_EXTERIOR_SIRENS, PRESET_EXPORT_CONFIG.get("exterior_sirens", [])))

    @property
    def has_sirens(self) -> bool:
        return len(self.interior_sirens) + len(self.exterior_sirens) > 0

    @property
    def google_speakers(self) -> list[str]:
        if self.custom_speakers is not None:
            return [
                s["entity_id"]
                for s in self.custom_speakers
                if s.get("platform") == "google_home" and s.get("enabled", True)
            ]
        return _as_str_list(self._merged_opt(CONF_GOOGLE_SPEAKERS, PRESET_EXPORT_CONFIG.get("google_speakers", [])))

    @property
    def alexa_speakers(self) -> list[str]:
        if self.custom_speakers is not None:
            return [
                s["entity_id"]
                for s in self.custom_speakers
                if s.get("platform") == "alexa" and s.get("enabled", True)
            ]
        return _as_str_list(self._merged_opt(CONF_ALEXA_SPEAKERS, PRESET_EXPORT_CONFIG.get("alexa_speakers", [])))

    @property
    def notify_services(self) -> list[str]:
        if self.custom_notify_services is not None:
            return list(self.custom_notify_services)
        return _as_str_list(self._merged_opt(CONF_NOTIFY_SERVICES, PRESET_EXPORT_CONFIG.get("notify_services", [])))

    def _get_available_notify_services(self) -> list[dict[str, str]]:
        """Retourne tous les périphériques notify.mobile_app_* enregistrés dans Home Assistant."""
        results: list[dict[str, str]] = []
        notify_map = self.hass.services.async_services().get("notify", {})
        for srv_name in sorted(notify_map.keys()):
            if srv_name.startswith("mobile_app_"):
                friendly = srv_name.removeprefix("mobile_app_").replace("_", " ").title()
                results.append(
                    {
                        "entity_id": f"notify.{srv_name}",
                        "name": friendly,
                    }
                )
        return results

    def _get_available_keypads(self) -> list[dict[str, str]]:
        """Retourne les claviers physiques et panneaux d'alarme déportés disponibles dans Home Assistant."""
        results: list[dict[str, str]] = []
        own_ids = self._own_entity_ids()
        for st in self.hass.states.async_all():
            eid = st.entity_id
            if eid in own_ids or eid == "alarm_control_panel.sentinelle":
                continue
            domain = eid.split(".")[0]
            fname = str((st.attributes or {}).get("friendly_name") or eid)
            low_id = eid.lower()
            low_name = fname.lower()
            is_keypad = (
                domain == "alarm_control_panel"
                or (
                    domain != "binary_sensor"
                    and ("keypad" in low_id or "clavier" in low_id or "keypad" in low_name or "clavier" in low_name)
                )
            )
            if is_keypad:
                results.append(
                    {
                        "entity_id": eid,
                        "name": fname,
                        "domain": domain,
                        "state": str(st.state),
                        "room": self._resolve_area_name(eid) or "Maison",
                    }
                )
        results.sort(key=lambda item: item["name"].lower())
        return results

    def _get_available_automations(self) -> list[dict[str, str]]:
        """Retourne les automatisations Home Assistant disponibles."""
        results: list[dict[str, str]] = []
        for st in self.hass.states.async_all("automation"):
            eid = str(st.entity_id)
            if not eid.startswith("automation."):
                continue
            fname = str((st.attributes or {}).get("friendly_name") or eid)
            results.append(
                {
                    "entity_id": eid,
                    "name": fname,
                    "domain": "automation",
                    "state": str(st.state),
                    "room": self._resolve_area_name(eid) or "Automatisation",
                }
            )
        results.sort(key=lambda item: item["name"].lower())
        return results

    @property
    def cameras(self) -> list[str]:
        if self.custom_cameras is not None:
            return [c["entity_id"] for c in self.custom_cameras if c.get("entity_id")]
        configured = _as_str_list(self._merged_opt(CONF_CAMERAS, PRESET_EXPORT_CONFIG.get("cameras", [])))
        if configured:
            return configured
        return [st.entity_id for st in self.hass.states.async_all("camera")]

    @property
    def home_zone(self) -> str:
        if self.custom_home_zone:
            return self.custom_home_zone
        return str(self._merged_opt(CONF_HOME_ZONE, "zone.home") or "zone.home")

    @property
    def zones(self) -> list[str]:
        if self.custom_zones is not None:
            return list(self.custom_zones)
        configured = _as_str_list(self._merged_opt(CONF_ZONES, PRESET_EXPORT_CONFIG.get("zones", [])))
        if configured:
            return configured
        return [st.entity_id for st in self.hass.states.async_all("zone")]

    @property
    def persons(self) -> list[str]:
        if self.custom_persons is not None:
            return list(self.custom_persons)
        configured = _as_str_list(self._merged_opt(CONF_PERSONS, PRESET_EXPORT_CONFIG.get("persons", [])))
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
            for eid in _as_str_list(self._merged_opt(conf_key, [])):
                self.sensor_categories[eid] = category

        for preset_sensor in PRESET_EXPORT_CONFIG.get("sensors", []):
            eid = preset_sensor.get("entity_id")
            cat = preset_sensor.get("category", CATEGORY_OPENING)
            if eid and eid not in self.sensor_categories:
                self.sensor_categories[eid] = cat
                if (
                    eid not in self.sensor_rules
                    and cat not in (CATEGORY_TECHNICAL, CATEGORY_TAMPER)
                    and isinstance(preset_sensor.get("mode_rules"), dict)
                ):
                    overrides = {
                        m: beh
                        for m, beh in preset_sensor["mode_rules"].items()
                        if m in ARM_MODES
                        and beh in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT)
                        and beh != self._get_category_default_behavior(cat, m)
                    }
                    if overrides:
                        self.sensor_rules[eid] = overrides

        for eid, meta in self.custom_sensors.items():
            if eid not in self.deleted_sensors:
                self.sensor_categories[eid] = meta.get("category", CATEGORY_OPENING)

        for eid in list(self.deleted_sensors):
            self.sensor_categories.pop(eid, None)

    async def async_initialize(self) -> None:
        """Charge l'état persisté et démarre les écouteurs Home Assistant."""
        saved = await self.store.async_load() or {}

        preset_modes = PRESET_EXPORT_CONFIG.get("mode_configs") or DEFAULT_MODE_CONFIGS
        self.mode_configs = deepcopy(saved.get("mode_configs") or self._merged_opt(CONF_MODE_CONFIGS) or preset_modes)
        self.sensor_rules = deepcopy(saved.get("sensor_rules") or self._merged_opt(CONF_SENSOR_RULES) or {})
        self.tts_enabled = bool(saved.get("tts_enabled", self._merged_opt(CONF_TTS_ENABLED, True)))
        self.push_enabled = bool(saved.get("push_enabled", self._merged_opt(CONF_PUSH_ENABLED, True)))
        saved_push_mode = str(saved.get("push_notification_mode", "default"))
        self.push_notification_mode = "custom_script" if saved_push_mode == "custom_script" else "default"
        self.push_custom_script_entity_id = str(saved.get("push_custom_script_entity_id", "") or "")
        saved_script_params = saved.get("push_custom_script_params")
        self.push_custom_script_params = deepcopy(saved_script_params) if isinstance(saved_script_params, dict) else {}
        self.sidebar_enabled = bool(saved.get("sidebar_enabled", True))
        self.language = str(saved.get("language", "fr") or "fr")
        self.tts_rules = deepcopy(saved.get("tts_rules") or self._merged_opt(CONF_TTS_RULES) or DEFAULT_TTS_RULES)
        self.bypassed_sensors = set(saved.get("bypassed_sensors", []))
        self.custom_sensors = deepcopy(saved.get("custom_sensors", {}))
        self.deleted_sensors = set(saved.get("deleted_sensors", []))
        self.siren_durations = deepcopy(saved.get("siren_durations", {}))
        self.camera_overrides = deepcopy(saved.get("camera_overrides", {}))
        self.custom_speakers = deepcopy(saved.get("custom_speakers")) if "custom_speakers" in saved else None
        self.custom_cameras = deepcopy(saved.get("custom_cameras")) if "custom_cameras" in saved else None
        self.custom_sirens = deepcopy(saved.get("custom_sirens")) if "custom_sirens" in saved else None
        self.custom_zones = list(saved["custom_zones"]) if "custom_zones" in saved else None
        self.custom_persons = list(saved["custom_persons"]) if "custom_persons" in saved else None
        self.custom_home_zone = saved.get("custom_home_zone")
        self.custom_notify_services = list(saved["custom_notify_services"]) if "custom_notify_services" in saved else None
        if isinstance(saved.get("alarm_zones"), list):
            self.alarm_zones = self._normalize_alarm_zones(saved.get("alarm_zones"))
        else:
            self.alarm_zones = deepcopy(DEFAULT_ALARM_ZONES)
        raw_sensor_zones = saved.get("sensor_zones")
        self.sensor_zones = (
            {str(k): str(v) for k, v in raw_sensor_zones.items() if k and v}
            if isinstance(raw_sensor_zones, dict)
            else {}
        )
        for eid, meta in self.custom_sensors.items():
            if isinstance(meta, dict) and meta.get("zone_id") and eid not in self.sensor_zones:
                self.sensor_zones[eid] = str(meta["zone_id"])
        saved_zone_states = saved.get("zone_states")
        if isinstance(saved_zone_states, dict):
            self.zone_states = deepcopy(saved_zone_states)
        self._ensure_zone_states()
        self.trigger_zone_id = str(saved["trigger_zone_id"]) if saved.get("trigger_zone_id") else None
        self.trigger_zone_name = str(saved["trigger_zone_name"]) if saved.get("trigger_zone_name") else None
        self.physical_keypads_enabled = bool(saved.get("physical_keypads_enabled", False))
        self.selected_keypads = list(saved.get("selected_keypads", []))
        forbidden_storage_folder: str | None = None
        saved_storage = saved.get("storage_config")
        if isinstance(saved_storage, dict):
            loc = saved_storage.get("local") if isinstance(saved_storage.get("local"), dict) else {}
            wd = saved_storage.get("webdav") if isinstance(saved_storage.get("webdav"), dict) else {}
            fp = saved_storage.get("ftp") if isinstance(saved_storage.get("ftp"), dict) else {}
            sb = saved_storage.get("samba") if isinstance(saved_storage.get("samba"), dict) else {}
            raw_saved_folder = str(loc.get("folder") or "/media/sentinelle")
            safe_saved_folder = self._sanitize_local_folder(raw_saved_folder)
            if self._is_forbidden_www_path(raw_saved_folder):
                forbidden_storage_folder = raw_saved_folder
            def _load_ret(src: dict[str, Any]) -> dict[str, int]:
                try:
                    mf = max(20, min(5000, int(src.get("max_files") if src.get("max_files") is not None else 200)))
                except (TypeError, ValueError):
                    mf = 200
                try:
                    ms = max(50, min(51200, int(src.get("max_size_mb") if src.get("max_size_mb") is not None else 1024)))
                except (TypeError, ValueError):
                    ms = 1024
                try:
                    mt = max(1, min(120, int(src.get("max_trigger_minutes") if src.get("max_trigger_minutes") is not None else 10)))
                except (TypeError, ValueError):
                    mt = 10
                try:
                    mr = max(0, min(3650, int(src.get("max_retention_days") if src.get("max_retention_days") is not None else 30)))
                except (TypeError, ValueError):
                    mr = 30
                return {
                    "max_files": mf,
                    "max_size_mb": ms,
                    "max_trigger_minutes": mt,
                    "max_retention_days": mr,
                }

            self.storage_config = {
                "local": {
                    "enabled": bool(loc.get("enabled", False)),
                    "folder": safe_saved_folder,
                    "delete_on_media_delete": bool(loc.get("delete_on_media_delete", True)),
                    **_load_ret(loc),
                },
                "webdav": {
                    "enabled": bool(wd.get("enabled", False)),
                    "url": str(wd.get("url") or ""),
                    "username": str(wd.get("username") or ""),
                    "password": str(wd.get("password") or ""),
                    "remote_folder": str(wd.get("remote_folder") or "/sentinelle"),
                    "verify_ssl": bool(wd.get("verify_ssl", True)),
                    "delete_on_media_delete": bool(wd.get("delete_on_media_delete", False)),
                    **_load_ret(wd),
                },
                "ftp": {
                    "enabled": bool(fp.get("enabled", False)),
                    "host": str(fp.get("host") or ""),
                    "port": max(1, min(65535, int(fp.get("port") or 21))),
                    "username": str(fp.get("username") or ""),
                    "password": str(fp.get("password") or ""),
                    "remote_folder": str(fp.get("remote_folder") or "/sentinelle"),
                    "delete_on_media_delete": bool(fp.get("delete_on_media_delete", False)),
                    **_load_ret(fp),
                },
                "samba": {
                    "enabled": bool(sb.get("enabled", False)),
                    "host": str(sb.get("host") or ""),
                    "port": max(1, min(65535, int(sb.get("port") or 445))),
                    "share": str(sb.get("share") or ""),
                    "domain": str(sb.get("domain") or ""),
                    "username": str(sb.get("username") or ""),
                    "password": str(sb.get("password") or ""),
                    "remote_folder": str(sb.get("remote_folder") or "/sentinelle"),
                    "delete_on_media_delete": bool(sb.get("delete_on_media_delete", False)),
                    **_load_ret(sb),
                },
            }
        saved_mqtt = saved.get("mqtt_config")
        if isinstance(saved_mqtt, dict):
            self.mqtt_config = self._normalize_mqtt_config(saved_mqtt, self._default_mqtt_config())
        self.events = [
            e
            for e in (saved.get("events") or [])
            if isinstance(e, dict)
            and self._is_security_event(
                str(e.get("title") or ""),
                str(e.get("source") or ""),
                str(e.get("type") or "state_change"),
            )
        ][:200]
        self.diagnostic_events = [
            e for e in (saved.get("diagnostic_events") or []) if isinstance(e, dict)
        ][:200]
        saved_queue = saved.get("pending_network_queue")
        if isinstance(saved_queue, dict):
            self.pending_network_queue = {
                "pushes": [p for p in (saved_queue.get("pushes") or []) if isinstance(p, dict)][-50:],
                "uploads": [u for u in (saved_queue.get("uploads") or []) if isinstance(u, dict)][-30:],
            }
        saved_st = saved.get("last_selftest")
        if isinstance(saved_st, dict):
            self.last_selftest = saved_st
        saved_ps = saved.get("power_status")
        if isinstance(saved_ps, dict):
            self.power_status.update(saved_ps)
        if isinstance(saved.get("last_heartbeat_at"), (int, float)):
            self._last_heartbeat_at = float(saved["last_heartbeat_at"])
        if isinstance(saved.get("last_selftest_key"), str):
            self._last_selftest_key = str(saved["last_selftest_key"])

        preset_logics = PRESET_EXPORT_CONFIG.get("logics") or DEFAULT_LOGICS
        base_logics = deepcopy(saved.get("logics") or preset_logics)
        self.logics = {
            "intrusion_confirmation_enabled": bool(
                saved["logics"]["intrusion_confirmation_enabled"]
                if "logics" in saved and "intrusion_confirmation_enabled" in saved["logics"]
                else self._merged_opt(CONF_INTRUSION_CONFIRMATION, base_logics.get("intrusion_confirmation_enabled", False))
            ),
            "intrusion_confirmation_delay_sec": int(
                saved["logics"]["intrusion_confirmation_delay_sec"]
                if "logics" in saved and "intrusion_confirmation_delay_sec" in saved["logics"]
                else self._merged_opt(CONF_INTRUSION_DELAY, base_logics.get("intrusion_confirmation_delay_sec", 30))
            ),
            "bypass_open_sensors": bool(
                saved["logics"]["bypass_open_sensors"]
                if "logics" in saved and "bypass_open_sensors" in saved["logics"]
                else self._merged_opt(CONF_BYPASS_OPEN, base_logics.get("bypass_open_sensors", False))
            ),
            "disarm_after_trigger": bool(
                saved["logics"]["disarm_after_trigger"]
                if "logics" in saved and "disarm_after_trigger" in saved["logics"]
                else base_logics.get("disarm_after_trigger", False)
            ),
            "geo_auto_arm_enabled": bool(
                saved["logics"]["geo_auto_arm_enabled"]
                if "logics" in saved and "geo_auto_arm_enabled" in saved["logics"]
                else self._merged_opt(CONF_GEO_AUTO_ARM, base_logics.get("geo_auto_arm_enabled", False))
            ),
            "geo_reminder_distance_meters": int(
                saved["logics"]["geo_reminder_distance_meters"]
                if "logics" in saved and "geo_reminder_distance_meters" in saved["logics"]
                else self._merged_opt(CONF_GEO_DISTANCE, base_logics.get("geo_reminder_distance_meters", 250))
            ),
            "geo_auto_disarm_enabled": bool(
                saved["logics"]["geo_auto_disarm_enabled"]
                if "logics" in saved and "geo_auto_disarm_enabled" in saved["logics"]
                else self._merged_opt(CONF_GEO_AUTO_DISARM, base_logics.get("geo_auto_disarm_enabled", False))
            ),
            "geo_leave_notify_enabled": bool(
                saved["logics"]["geo_leave_notify_enabled"]
                if "logics" in saved and "geo_leave_notify_enabled" in saved["logics"]
                else base_logics.get("geo_leave_notify_enabled", False)
            ),
            "jamming_detection_enabled": bool(
                saved["logics"]["jamming_detection_enabled"]
                if "logics" in saved and "jamming_detection_enabled" in saved["logics"]
                else base_logics.get("jamming_detection_enabled", True)
            ),
            "jamming_threshold_count": (
                0
                if int(
                    saved["logics"]["jamming_threshold_count"]
                    if "logics" in saved and "jamming_threshold_count" in saved["logics"]
                    else base_logics.get("jamming_threshold_count", 8)
                )
                <= 0
                else max(
                    2,
                    min(
                        100,
                        int(
                            saved["logics"]["jamming_threshold_count"]
                            if "logics" in saved and "jamming_threshold_count" in saved["logics"]
                            else base_logics.get("jamming_threshold_count", 8)
                        ),
                    ),
                )
            ),
            "jamming_threshold_percent": max(
                0,
                min(
                    100,
                    int(
                        saved["logics"]["jamming_threshold_percent"]
                        if "logics" in saved and "jamming_threshold_percent" in saved["logics"]
                        else base_logics.get("jamming_threshold_percent", 0)
                    ),
                ),
            ),
            "jamming_trigger_alarm_when_armed": bool(
                saved["logics"]["jamming_trigger_alarm_when_armed"]
                if "logics" in saved and "jamming_trigger_alarm_when_armed" in saved["logics"]
                else base_logics.get("jamming_trigger_alarm_when_armed", False)
            ),
            "power_monitor_entity_id": str(
                saved["logics"]["power_monitor_entity_id"]
                if "logics" in saved and "power_monitor_entity_id" in saved["logics"]
                else base_logics.get("power_monitor_entity_id", "")
            ).strip(),
            "power_monitor_battery_entity_id": str(
                saved["logics"]["power_monitor_battery_entity_id"]
                if "logics" in saved and "power_monitor_battery_entity_id" in saved["logics"]
                else base_logics.get("power_monitor_battery_entity_id", "")
            ).strip(),
            "heartbeat_enabled": bool(
                saved["logics"]["heartbeat_enabled"]
                if "logics" in saved and "heartbeat_enabled" in saved["logics"]
                else base_logics.get("heartbeat_enabled", False)
            ),
            "heartbeat_interval_hours": max(
                1,
                min(
                    168,
                    int(
                        saved["logics"]["heartbeat_interval_hours"]
                        if "logics" in saved and "heartbeat_interval_hours" in saved["logics"]
                        else base_logics.get("heartbeat_interval_hours", 24)
                    ),
                ),
            ),
            "weekly_selftest_enabled": bool(
                saved["logics"]["weekly_selftest_enabled"]
                if "logics" in saved and "weekly_selftest_enabled" in saved["logics"]
                else base_logics.get("weekly_selftest_enabled", False)
            ),
            "weekly_selftest_day": max(
                0,
                min(
                    6,
                    int(
                        saved["logics"]["weekly_selftest_day"]
                        if "logics" in saved and "weekly_selftest_day" in saved["logics"]
                        else base_logics.get("weekly_selftest_day", 0)
                    ),
                ),
            ),
            "weekly_selftest_time": str(
                saved["logics"]["weekly_selftest_time"]
                if "logics" in saved and "weekly_selftest_time" in saved["logics"]
                else base_logics.get("weekly_selftest_time", "10:00")
            ).strip() or "10:00",
            "schedules": self._normalize_schedules(
                saved["logics"]["schedules"]
                if "logics" in saved and "schedules" in saved["logics"]
                else base_logics.get("schedules", DEFAULT_LOGICS["schedules"])
            ),
            "trigger_actions": self._normalize_trigger_actions(
                saved["logics"]["trigger_actions"]
                if "logics" in saved and "trigger_actions" in saved["logics"]
                else base_logics.get("trigger_actions", DEFAULT_LOGICS.get("trigger_actions", []))
            ),
        }
        needs_pin_save = False
        valid_local_folder = self._sanitize_local_folder(
            str(self.storage_config.get("local", {}).get("folder") or "/media/sentinelle")
        )
        self.storage_config["local"]["folder"] = valid_local_folder
        if forbidden_storage_folder is not None:
            self._append_event(
                "warning",
                "Dossier local interdit remplacé",
                f"Le dossier « {forbidden_storage_folder} » est accessible sans authentification ; remplacé par « {valid_local_folder} ».",
                "Stockage",
                "ha_sync",
            )
            needs_pin_save = True

        forbidden_sources: list[str] = []
        seen_forbidden: set[str] = set()
        candidates = ([forbidden_storage_folder] if forbidden_storage_folder is not None else []) + [
            "/config/www/media",
            "/config/www/sentinelle",
            "/config/www",
        ]
        for cand in candidates:
            norm = os.path.normpath(str(cand).strip())
            if norm not in seen_forbidden:
                seen_forbidden.add(norm)
                forbidden_sources.append(cand)
        for old_www_folder in forbidden_sources:
            moved_count = await self._async_migrate_forbidden_www_files(
                old_www_folder,
                valid_local_folder,
            )
            if moved_count > 0:
                needs_pin_save = True
        generated_admin_pin: str | None = None

        saved_cipher_key = str(saved.get("pin_cipher_key") or "").strip()
        try:
            valid_cipher_key = len(saved_cipher_key) == 64 and len(bytes.fromhex(saved_cipher_key)) == 32
        except ValueError:
            valid_cipher_key = False
        if valid_cipher_key:
            self._pin_cipher_key = saved_cipher_key
        else:
            self._pin_cipher_key = secrets.token_hex(32)
            needs_pin_save = True

        self.guest_users = [dict(g) for g in saved.get("guest_users", [])]
        self.guest_alert_recipients = list(saved.get("guest_alert_recipients", []))

        raw_users = self._merged_opt(CONF_PIN_USERS) or PRESET_EXPORT_CONFIG.get("pin_users") or []
        saved_pins = saved.get("pin_users")
        self.pin_users = [dict(u) for u in (saved_pins if saved_pins is not None else raw_users)]

        if not self.pin_users:
            generated_admin_pin = f"{secrets.randbelow(1_000_000):06d}"
            self.pin_users = [
                {
                    "id": f"pin_{int(datetime.now().timestamp() * 1000)}",
                    "name": "Administrateur",
                    "code": _hash_pin(generated_admin_pin),
                    "code_enc": _encrypt_pin_for_admin(generated_admin_pin, self._pin_cipher_key),
                    "role": "admin",
                    "active": True,
                }
            ]
            needs_pin_save = True

        # Migration automatique des anciens codes PIN en clair vers PBKDF2
        for u in self.pin_users:
            raw_code = str(u.get("code", "")).strip()
            if raw_code and not _is_pin_hashed(raw_code):
                if _is_valid_pin_format(raw_code):
                    u["code_enc"] = _encrypt_pin_for_admin(raw_code, self._pin_cipher_key)
                u["code"] = _hash_pin(raw_code)
                needs_pin_save = True

        for g in self.guest_users:
            raw_code = str(g.get("code", "")).strip()
            if raw_code and not _is_pin_hashed(raw_code):
                if _is_valid_pin_format(raw_code):
                    g["code_enc"] = _encrypt_pin_for_admin(raw_code, self._pin_cipher_key)
                g["code"] = _hash_pin(raw_code)
                needs_pin_save = True

        saved_duress = saved.get("duress_config") or {}
        raw_duress_code = str(
            saved_duress.get("code") or saved.get("duress_code", "") or ""
        ).strip()
        if raw_duress_code and not _is_pin_hashed(raw_duress_code):
            raw_duress_code = _hash_pin(raw_duress_code)
            needs_pin_save = True
        self.duress_code = raw_duress_code
        self.duress_config = {
            "enabled": bool(saved_duress.get("enabled", bool(self.duress_code))),
            "code": self.duress_code,
            "alert_channels": saved_duress.get("alert_channels") or {"push": True, "other": False},
            "other_note": str(saved_duress.get("other_note") or ""),
        }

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
        if self._prune_redundant_sensor_rules():
            needs_pin_save = True

        self._restore_pin_lockout(saved.get("pin_lockout"))

        restored_state = saved.get("alarm_state", STATE_DISARMED)
        saved_target = saved.get("target_mode")
        if saved_target not in ARM_MODES:
            saved_target = None
        saved_trigger_reason = saved.get("trigger_reason")
        saved_deadline = saved.get("countdown_deadline_ts")
        saved_rem = int(saved.get("countdown_remaining") or 0)
        saved_zone_deadlines = saved.get("zone_countdown_deadlines")
        if not isinstance(saved_zone_deadlines, dict):
            saved_zone_deadlines = {}
        now_wall = time.time()
        deferred_restart_action: str | None = None
        deferred_restart_delay = 0
        deferred_zone_actions: list[tuple[str, str, str, int, str | None]] = []

        if restored_state in (
            STATE_ARMED_HOME,
            STATE_ARMED_AWAY,
            STATE_ARMED_NIGHT,
            STATE_PARTIALLY_ARMED,
        ):
            self.alarm_state = restored_state
            self.target_mode = restored_state if restored_state in ARM_MODES else saved_target
        elif restored_state == STATE_TRIGGERED:
            self.alarm_state = STATE_TRIGGERED
            self.target_mode = saved_target
            self.trigger_reason = saved_trigger_reason or "Alarme déclenchée (restaurée après redémarrage)"
            self.trigger_zone_id = saved.get("trigger_zone_id")
            self.trigger_zone_name = saved.get("trigger_zone_name")
            self._append_event(
                "critical",
                "Alarme restaurée en état déclenché",
                f"Reprise après redémarrage : {self.trigger_reason}",
                "Centrale Sentinelle",
            )
            needs_pin_save = True
        elif restored_state == STATE_PENDING:
            self.target_mode = saved_target or STATE_ARMED_AWAY
            self.trigger_reason = saved_trigger_reason or "Délai d'entrée (restauré après redémarrage)"
            self.trigger_zone_id = saved.get("trigger_zone_id")
            self.trigger_zone_name = saved.get("trigger_zone_name")
            rem = (
                math.ceil(float(saved_deadline) - now_wall)
                if isinstance(saved_deadline, (int, float))
                else saved_rem
            )
            if rem > 0:
                self.alarm_state = STATE_PENDING
                self.countdown_remaining = rem
                deferred_restart_action = "resume_pending"
                deferred_restart_delay = rem
                self._append_event(
                    "warning",
                    "Délai d'entrée restauré",
                    f"Reprise du délai d'entrée après redémarrage ({rem} s restantes).",
                    "Centrale Sentinelle",
                )
            else:
                self.alarm_state = STATE_TRIGGERED
                self.countdown_remaining = 0
                self.trigger_reason = saved_trigger_reason or "Délai d'entrée expiré pendant le redémarrage"
                deferred_restart_action = "trigger_now"
                self._append_event(
                    "critical",
                    "Alarme déclenchée au redémarrage",
                    f"Le délai d'entrée a expiré pendant le redémarrage : {self.trigger_reason}",
                    "Centrale Sentinelle",
                )
            needs_pin_save = True
        elif restored_state == STATE_ARMING:
            target = saved_target or STATE_ARMED_AWAY
            self.target_mode = target
            rem = (
                math.ceil(float(saved_deadline) - now_wall)
                if isinstance(saved_deadline, (int, float))
                else saved_rem
            )
            if rem > 0:
                self.alarm_state = STATE_ARMING
                self.countdown_remaining = rem
                deferred_restart_action = "resume_arming"
                deferred_restart_delay = rem
                self._append_event(
                    "info",
                    "Armement restauré",
                    f"Reprise de la temporisation de sortie après redémarrage ({rem} s restantes).",
                    "Centrale Sentinelle",
                )
            else:
                self.alarm_state = target
                self.countdown_remaining = 0
                self._set_all_zones_state(target, target, 0, None)
                label = self.mode_configs.get(target, {}).get("label", target)
                self._append_event(
                    "info",
                    "Armement finalisé au redémarrage",
                    f"La temporisation de sortie a expiré pendant le redémarrage : mode {label} activé.",
                    "Centrale Sentinelle",
                )
            needs_pin_save = True
        else:
            self.alarm_state = STATE_DISARMED
            self.target_mode = None

        # Reprise des délais individuels de zones (arming / pending) après redémarrage
        self._ensure_zone_states()
        for zid, zs in self.zone_states.items():
            if not isinstance(zs, dict):
                continue
            z_state = zs.get("alarm_state")
            z_target = zs.get("target_mode") if zs.get("target_mode") in ARM_MODES else (self.target_mode or STATE_ARMED_AWAY)
            z_reason = zs.get("trigger_reason")
            if z_state not in (STATE_ARMING, STATE_PENDING):
                continue
            if deferred_restart_action == "resume_pending" and zid == self.trigger_zone_id:
                continue
            z_dl = saved_zone_deadlines.get(zid)
            z_rem = (
                math.ceil(float(z_dl) - now_wall)
                if isinstance(z_dl, (int, float))
                else int(zs.get("countdown_remaining") or 0)
            )
            if z_state == STATE_ARMING:
                if restored_state == STATE_ARMING and deferred_restart_action == "resume_arming":
                    continue
                if z_rem > 0:
                    zs["countdown_remaining"] = z_rem
                    deferred_zone_actions.append((zid, "arming", z_target, z_rem, z_reason))
                else:
                    zs["alarm_state"] = z_target
                    zs["target_mode"] = z_target
                    zs["countdown_remaining"] = 0
                    zs["trigger_reason"] = None
                    needs_pin_save = True
            elif z_state == STATE_PENDING:
                if z_rem > 0:
                    zs["countdown_remaining"] = z_rem
                    deferred_zone_actions.append((zid, "pending", z_target, z_rem, z_reason))
                else:
                    zs["alarm_state"] = STATE_TRIGGERED
                    zs["countdown_remaining"] = 0
                    zs["trigger_reason"] = z_reason or "Délai d'entrée expiré pendant le redémarrage"
                    if self.alarm_state != STATE_TRIGGERED:
                        self.alarm_state = STATE_TRIGGERED
                        self.trigger_zone_id = zid
                        self.trigger_zone_name = zs.get("name") or self._zone_name(zid)
                        self.trigger_reason = f"[{self.trigger_zone_name}] {zs['trigger_reason']}"
                    needs_pin_save = True

        self._reconcile_global_state_from_zones()
        self._refresh_power_status_snapshot()
        self._register_ha_listeners()
        self._startup_grace_until = time.monotonic() + 90.0
        self._scan_open_sensors_on_boot()
        if deferred_restart_action == "resume_arming":
            self._start_countdown(deferred_restart_delay, self._async_finish_arming)
        elif deferred_restart_action == "resume_pending":
            if self.trigger_zone_id and self.trigger_zone_id in self.zone_states:
                r_zid = str(self.trigger_zone_id)
                r_zname = self.trigger_zone_name or self._zone_name(r_zid)
                r_reason = self.trigger_reason or "Délai d'entrée expiré"
                r_mode = self.target_mode or STATE_ARMED_AWAY

                async def _on_restored_zone_entry_expired() -> None:
                    await self.async_trigger(
                        r_reason,
                        zone_id=r_zid,
                        zone_name=r_zname,
                        mode=r_mode,
                    )

                self._start_zone_countdown(r_zid, deferred_restart_delay, _on_restored_zone_entry_expired)
            else:
                r_reason = self.trigger_reason or "Délai d'entrée expiré"
                r_mode = self.target_mode or STATE_ARMED_AWAY

                async def _on_restored_entry_expired() -> None:
                    await self.async_trigger(r_reason, mode=r_mode)

                self._start_countdown(deferred_restart_delay, _on_restored_entry_expired)
        elif deferred_restart_action == "trigger_now":
            await self.async_trigger(
                self.trigger_reason or "Délai d'entrée expiré pendant le redémarrage",
                zone_id=self.trigger_zone_id,
                zone_name=self.trigger_zone_name,
                mode=self.target_mode or STATE_ARMED_AWAY,
            )

        for zid, kind, z_target, z_rem, z_reason in deferred_zone_actions:
            z_name = self._zone_name(zid)
            if kind == "arming":
                async def _finish_restored_zone(
                    _zid: str = zid, _zname: str = z_name, _mode: str = z_target
                ) -> None:
                    cur = self.zone_states.get(_zid)
                    if not isinstance(cur, dict):
                        return
                    cur["alarm_state"] = _mode
                    cur["target_mode"] = _mode
                    cur["countdown_remaining"] = 0
                    cur["last_updated_at"] = datetime.now().isoformat()
                    self._notify_entities()
                    await self._async_save()

                self._start_zone_countdown(zid, z_rem, _finish_restored_zone)
            elif kind == "pending":
                async def _trigger_restored_zone(
                    _zid: str = zid,
                    _zname: str = z_name,
                    _mode: str = z_target,
                    _reason: str = z_reason or "Délai d'entrée expiré",
                ) -> None:
                    await self.async_trigger(
                        _reason,
                        zone_id=_zid,
                        zone_name=_zname,
                        mode=_mode,
                    )

                self._start_zone_countdown(zid, z_rem, _trigger_restored_zone)

        await self.async_refresh_available_storage_folders()
        try:
            await self.async_refresh_scripts()
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Découverte initiale des scripts HA échouée : %s", err)

        if generated_admin_pin is not None:
            self._append_event(
                "info",
                "Code PIN administrateur initial généré",
                "Un code administrateur aléatoire de 6 chiffres a été généré et affiché une seule fois dans une notification persistante Home Assistant.",
                "Sécurité & Accès",
                "pin_auth",
            )
            await self._async_create_persistent_notification(
                f"{DOMAIN}_initial_admin_pin",
                "Sentinelle — Code PIN administrateur initial",
                (
                    "Aucun utilisateur PIN n'était configuré. Un code administrateur aléatoire de 6 chiffres a été généré :\n\n"
                    f"**{generated_admin_pin}**\n\n"
                    "Notez ce code immédiatement puis modifiez-le depuis Paramètres → Utilisateurs. "
                    "Il ne sera affiché qu'une seule fois."
                ),
            )

        if any(
            bool(u.get("active", True)) and _verify_pin_value("1234", u.get("code"))
            for u in self.pin_users
        ):
            self._append_event(
                "warning",
                "Code PIN par défaut détecté",
                "Un utilisateur actif utilise encore le code par défaut « 1234 ». Veuillez le remplacer.",
                "Sécurité & Accès",
                "pin_auth",
            )
            await self._async_create_persistent_notification(
                f"{DOMAIN}_default_pin_warning",
                "Sentinelle — Code PIN par défaut « 1234 » détecté",
                (
                    "Un utilisateur actif utilise encore le code PIN par défaut **1234**. "
                    "Pour sécuriser votre alarme, créez un nouveau code PIN unique (4 à 8 chiffres) "
                    "puis supprimez ou désactivez l'ancien depuis Paramètres → Utilisateurs."
                ),
            )

        if needs_pin_save:
            await self._async_save()

        if self.mqtt_config.get("enabled") and str(self.mqtt_config.get("host") or "").strip():
            self._start_mqtt_client()

    def _register_ha_listeners(self) -> None:
        for unsub_attr in (
            "_unsub_state_track",
            "_unsub_person_track",
            "_unsub_camera_track",
            "_unsub_power_track",
            "_unsub_tag_event",
        ):
            unsub = getattr(self, unsub_attr, None)
            if unsub:
                unsub()
                setattr(self, unsub_attr, None)

        tracked = self.all_sensor_entities
        if tracked:
            self._unsub_state_track = async_track_state_change_event(
                self.hass, tracked, self._async_on_sensor_change
            )

        cams = list(self.cameras)
        for cam_meta in self._get_cameras_detail():
            ms_id = str(cam_meta.get("motion_sensor_entity_id") or "").strip()
            if ms_id and ms_id not in cams:
                cams.append(ms_id)
        if cams:
            self._unsub_camera_track = async_track_state_change_event(
                self.hass, cams, self._async_on_camera_change
            )

        tracked_persons = self.persons
        if tracked_persons:
            self._unsub_person_track = async_track_state_change_event(
                self.hass, tracked_persons, self._async_on_person_change
            )

        power_entities = [
            str(self.logics.get(k) or "").strip()
            for k in ("power_monitor_entity_id", "power_monitor_battery_entity_id")
            if str(self.logics.get(k) or "").strip()
        ]
        if power_entities:
            self._unsub_power_track = async_track_state_change_event(
                self.hass, list(dict.fromkeys(power_entities)), self._async_on_power_change
            )

        self._unsub_tag_event = self.hass.bus.async_listen(
            "tag_scanned", self._async_on_tag_scanned
        )

        if self._unsub_guest_purge:
            self._unsub_guest_purge()
            self._unsub_guest_purge = None

        async def _purge_tick(now: datetime) -> None:
            if self._purge_expired_guests():
                self._notify_entities()
                await self._async_save()
            await self._async_evaluate_schedules(now)
            if self._pending_queue_count() > 0:
                await self.async_flush_network_queue()
            await self._async_maybe_send_heartbeat(now)
            await self._async_maybe_run_weekly_selftest(now)
            if (time.monotonic() - self._last_storage_prune_monotonic) >= 3600:
                await self._async_prune_all_storage(reason="Nettoyage périodique")

        self._purge_expired_guests()
        self._unsub_guest_purge = async_track_time_interval(
            self.hass, _purge_tick, timedelta(seconds=60)
        )

    async def async_shutdown(self) -> None:
        """Nettoie les écouteurs et temporisations."""
        self._cancel_timer()
        self._cancel_geo_rearm_timer()
        self._cancel_all_siren_timers()
        self._stop_mqtt_client()
        for unsub_attr in (
            "_unsub_state_track",
            "_unsub_person_track",
            "_unsub_camera_track",
            "_unsub_power_track",
            "_unsub_tag_event",
            "_unsub_guest_purge",
            "_unsub_geo_rearm",
            "_unsub_unavailable_push",
            "_unsub_resync_check",
        ):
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
        self.hass.bus.async_fire(f"{DOMAIN}_state_updated", {})
        self._publish_mqtt_state(force=False)

    async def _async_save(self) -> None:
        payload: dict[str, Any] = {
            "alarm_state": self.alarm_state,
            "mode_configs": self.mode_configs,
            "logics": self.logics,
            "sensor_rules": self.sensor_rules,
            "tts_enabled": self.tts_enabled,
            "push_enabled": self.push_enabled,
            "push_notification_mode": self.push_notification_mode,
            "push_custom_script_entity_id": self.push_custom_script_entity_id,
            "push_custom_script_params": self.push_custom_script_params,
            "sidebar_enabled": self.sidebar_enabled,
            "language": self.language,
            "tts_rules": self.tts_rules,
            "bypassed_sensors": sorted(self.bypassed_sensors),
            "custom_sensors": self.custom_sensors,
            "deleted_sensors": sorted(self.deleted_sensors),
            "siren_durations": self.siren_durations,
            "camera_overrides": self.camera_overrides,
            "pin_cipher_key": self._pin_cipher_key,
            "pin_users": self.pin_users,
            "duress_code": self.duress_code,
            "duress_config": self.duress_config,
            "rfid_badges": self.rfid_badges,
            "events": self.events[:200],
            "diagnostic_events": self.diagnostic_events[:200],
            "pending_network_queue": {
                "pushes": list(self.pending_network_queue.get("pushes") or [])[-50:],
                "uploads": list(self.pending_network_queue.get("uploads") or [])[-30:],
            },
            "last_selftest": self.last_selftest,
            "power_status": self.power_status,
            "last_heartbeat_at": self._last_heartbeat_at,
            "last_selftest_key": self._last_selftest_key,
        }
        if self.custom_speakers is not None:
            payload["custom_speakers"] = self.custom_speakers
        if self.custom_cameras is not None:
            payload["custom_cameras"] = self.custom_cameras
        if self.custom_sirens is not None:
            payload["custom_sirens"] = self.custom_sirens
        if self.custom_zones is not None:
            payload["custom_zones"] = self.custom_zones
        if self.custom_persons is not None:
            payload["custom_persons"] = self.custom_persons
        if self.custom_home_zone is not None:
            payload["custom_home_zone"] = self.custom_home_zone
        if self.custom_notify_services is not None:
            payload["custom_notify_services"] = self.custom_notify_services
        now_wall = time.time()
        payload["target_mode"] = self.target_mode
        payload["trigger_reason"] = self.trigger_reason
        payload["countdown_remaining"] = int(self.countdown_remaining or 0)
        if self.alarm_state in (STATE_ARMING, STATE_PENDING) and self.countdown_remaining > 0:
            payload["countdown_deadline_ts"] = now_wall + int(self.countdown_remaining)
        else:
            payload["countdown_deadline_ts"] = None
        zone_deadlines: dict[str, float] = {}
        for zid, zs in self.zone_states.items():
            if isinstance(zs, dict) and zs.get("alarm_state") in (STATE_ARMING, STATE_PENDING):
                rem = int(zs.get("countdown_remaining") or 0)
                if rem > 0:
                    zone_deadlines[zid] = now_wall + rem
        payload["zone_countdown_deadlines"] = zone_deadlines
        payload["pin_lockout"] = self._serialize_pin_lockout()
        payload["alarm_zones"] = self.alarm_zones
        payload["zone_states"] = self.zone_states
        payload["sensor_zones"] = self.sensor_zones
        payload["trigger_zone_id"] = self.trigger_zone_id
        payload["trigger_zone_name"] = self.trigger_zone_name
        payload["physical_keypads_enabled"] = self.physical_keypads_enabled
        payload["storage_config"] = self.storage_config
        payload["mqtt_config"] = self.mqtt_config
        payload["selected_keypads"] = self.selected_keypads
        payload["guest_users"] = self.guest_users
        payload["guest_alert_recipients"] = self.guest_alert_recipients
        await self.store.async_save(payload)

    @staticmethod
    def _is_security_event(title: str, source: str, evt_type: str = "state_change") -> bool:
        """Conserve uniquement les événements liés à la sécurité dans le journal."""
        if evt_type in ("pin_auth", "rfid_scan", "sensor_trigger"):
            return True
        src_low = (source or "").strip().lower()
        if src_low in ("médias", "medias", "configuration", "tts", "stockage", "stockage webdav", "stockage ftp", "stockage samba"):
            return False
        t_low = (title or "").strip().lower()
        blocked_prefixes = (
            "média supprimé",
            "media supprimé",
            "purge automatique",
            "enregistrement démarré",
            "durée maximale atteinte",
            "caméras en veille de détection",
            "test d’enregistrement",
            "test d'enregistrement",
            "échec envoi webdav",
            "échec envoi ftp",
            "échec envoi samba",
            "annonce tts",
            "règle capteur modifiée",
            "règle catégorie appliquée",
            "mode mis à jour",
            "logiques mises à jour",
            "capteur ajouté",
            "capteur supprimé",
            "zone capteur mise à jour",
        )
        return not any(t_low.startswith(p) for p in blocked_prefixes)

    def _append_diagnostic(self, severity: str, title: str, detail: str, source: str, evt_type: str = "diagnostic") -> None:
        self.diagnostic_events.insert(
            0,
            {
                "id": f"diag_{int(datetime.now().timestamp() * 1000)}_{len(self.diagnostic_events)}",
                "timestamp": datetime.now().isoformat(),
                "severity": severity,
                "type": evt_type,
                "title": title,
                "detail": detail,
                "source": source,
            },
        )
        self.diagnostic_events = self.diagnostic_events[:200]

    def _append_event(self, severity: str, title: str, detail: str, source: str, evt_type: str = "state_change") -> None:
        if not self._is_security_event(title, source, evt_type):
            self._append_diagnostic(severity, title, detail, source, evt_type=evt_type)
            return
        self.events.insert(
            0,
            {
                "id": f"evt_{int(datetime.now().timestamp() * 1000)}_{len(self.events)}",
                "timestamp": datetime.now().isoformat(),
                "severity": severity,
                "type": evt_type,
                "title": title,
                "detail": detail,
                "source": source,
            },
        )
        self.events = self.events[:200]

    def _pending_queue_count(self) -> int:
        return len(self.pending_network_queue.get("pushes") or []) + len(
            self.pending_network_queue.get("uploads") or []
        )

    def _enqueue_network_push(
        self,
        title: str,
        message: str,
        targets: list[str],
        critical: bool = False,
        prefer_targets: bool = False,
        notification_uniquement: bool | None = None,
    ) -> None:
        pushes = list(self.pending_network_queue.get("pushes") or [])
        pushes.append(
            {
                "title": title,
                "message": message,
                "targets": list(targets or []),
                "critical": bool(critical),
                "prefer_targets": bool(prefer_targets),
                "notification_uniquement": notification_uniquement,
                "attempts": 1,
                "created_at": datetime.now().isoformat(),
            }
        )
        self.pending_network_queue["pushes"] = pushes[-50:]
        self._append_diagnostic(
            "warning",
            "Notification mise en file réseau",
            f"« {title} » en attente de reprise ({len(self.pending_network_queue['pushes'])} push).",
            "File réseau",
            "network_queue",
        )

    def _enqueue_network_upload(self, target: str, local_path: str, filename: str) -> None:
        if not local_path or not filename:
            return
        uploads = list(self.pending_network_queue.get("uploads") or [])
        if any(u.get("target") == target and u.get("filename") == filename for u in uploads):
            return
        uploads.append(
            {
                "target": target,
                "local_path": local_path,
                "filename": filename,
                "attempts": 1,
                "created_at": datetime.now().isoformat(),
            }
        )
        self.pending_network_queue["uploads"] = uploads[-30:]
        self._append_diagnostic(
            "warning",
            f"Envoi {target.upper()} mis en file réseau",
            f"{filename} sera réessayé automatiquement.",
            "File réseau",
            "network_queue",
        )

    async def async_flush_network_queue(self) -> dict[str, int]:
        """Retente les notifications et uploads échoués lors d'une coupure réseau."""
        pushes = list(self.pending_network_queue.get("pushes") or [])
        uploads = list(self.pending_network_queue.get("uploads") or [])
        if not pushes and not uploads:
            return {"sent_pushes": 0, "sent_uploads": 0, "remaining": 0}

        sent_pushes = 0
        remaining_pushes: list[dict[str, Any]] = []
        for item in pushes:
            ok = await self.async_send_push_to_targets(
                str(item.get("title") or "Alerte Sentinelle"),
                str(item.get("message") or ""),
                list(item.get("targets") or []),
                critical=bool(item.get("critical", False)),
                force=True,
                notification_uniquement=item.get("notification_uniquement"),
                prefer_targets=bool(item.get("prefer_targets", False)),
                enqueue_on_fail=False,
            )
            if ok:
                sent_pushes += 1
            else:
                attempts = int(item.get("attempts") or 1) + 1
                if attempts <= 20:
                    item["attempts"] = attempts
                    remaining_pushes.append(item)

        sent_uploads = 0
        remaining_uploads: list[dict[str, Any]] = []
        for item in uploads:
            target = str(item.get("target") or "").lower()
            local_path = str(item.get("local_path") or "")
            filename = str(item.get("filename") or "")
            if not local_path or not filename or not os.path.isfile(local_path):
                continue
            try:
                if target == "webdav":
                    cfg = self.storage_config.get("webdav", {})
                    if not (cfg.get("enabled") and cfg.get("url")):
                        continue
                    await self.hass.async_add_executor_job(
                        self._upload_webdav_file_sync, cfg, local_path, filename
                    )
                elif target == "ftp":
                    cfg = self.storage_config.get("ftp", {})
                    if not (cfg.get("enabled") and cfg.get("host")):
                        continue
                    await self.hass.async_add_executor_job(
                        self._upload_ftp_file_sync, cfg, local_path, filename
                    )
                elif target == "samba":
                    cfg = self.storage_config.get("samba", {})
                    if not (cfg.get("enabled") and cfg.get("host") and cfg.get("share")):
                        continue
                    await self.hass.async_add_executor_job(
                        self._upload_samba_file_sync, cfg, local_path, filename
                    )
                else:
                    continue
                sent_uploads += 1
            except Exception as err:  # noqa: BLE001
                attempts = int(item.get("attempts") or 1) + 1
                if attempts <= 10:
                    item["attempts"] = attempts
                    remaining_uploads.append(item)
                else:
                    self._append_diagnostic(
                        "error",
                        f"Abandon upload {target.upper()}",
                        f"{filename} après {attempts} tentatives : {err}",
                        "File réseau",
                        "network_queue",
                    )

        self.pending_network_queue = {
            "pushes": remaining_pushes[-50:],
            "uploads": remaining_uploads[-30:],
        }
        # Nettoyage des fichiers de transit (_tmp) désormais envoyés ou abandonnés
        still_queued = {
            str(u.get("local_path") or "") for u in self.pending_network_queue["uploads"]
        }
        cleanup_paths = [
            p
            for p in {str(u.get("local_path") or "") for u in uploads}
            if p and p not in still_queued and self._is_staging_path(p)
        ]
        if cleanup_paths:
            await self.hass.async_add_executor_job(self._remove_files_sync, cleanup_paths)
        remaining_total = self._pending_queue_count()
        if sent_pushes > 0 or sent_uploads > 0:
            self._append_diagnostic(
                "info",
                "Reprise file réseau effectuée",
                f"{sent_pushes} push envoyé(s), {sent_uploads} upload(s) repris, {remaining_total} restant(s).",
                "File réseau",
                "network_queue",
            )
            self._notify_entities()
            await self._async_save()
        return {
            "sent_pushes": sent_pushes,
            "sent_uploads": sent_uploads,
            "remaining": remaining_total,
        }

    def _scan_open_sensors_on_boot(self) -> None:
        """Détecte les capteurs actifs déjà ouverts au redémarrage en état armé."""
        armed_global = self.alarm_state in (
            STATE_ARMED_HOME,
            STATE_ARMED_AWAY,
            STATE_ARMED_NIGHT,
            STATE_PARTIALLY_ARMED,
        )
        if not armed_global:
            return
        added: list[str] = []
        for eid in self.all_sensor_entities:
            if eid in self.bypassed_sensors:
                continue
            category = self.sensor_categories.get(eid, CATEGORY_OPENING)
            if category in (CATEGORY_TAMPER, CATEGORY_TECHNICAL):
                continue
            zid = self._sensor_zone_id(eid)
            zs = self.zone_states.get(zid) if zid else None
            z_state = str(zs.get("alarm_state") or STATE_DISARMED) if isinstance(zs, dict) else self.alarm_state
            if z_state not in ARM_MODES:
                continue
            if self.get_sensor_behavior(eid, z_state) == BEHAVIOR_OFF:
                continue
            st = self.hass.states.get(eid)
            if st is None or str(st.state).lower() not in OPEN_STATES:
                continue
            if eid not in self._resync_open_sensors:
                self._resync_open_sensors.add(eid)
                added.append(self._friendly_name(eid))
        if added:
            self._append_event(
                "warning",
                "Capteurs ouverts au redémarrage",
                f"Vérification différée après reprise : {', '.join(added[:10])}.",
                "Supervision",
            )
            self._schedule_resync_check()

    def _refresh_power_status_snapshot(self) -> None:
        power_eid = str(self.logics.get("power_monitor_entity_id") or "").strip()
        batt_eid = str(self.logics.get("power_monitor_battery_entity_id") or "").strip()
        self.power_status["entity_id"] = power_eid
        self.power_status["battery_entity_id"] = batt_eid
        if power_eid:
            st = self.hass.states.get(power_eid)
            if st is not None:
                val = str(st.state).lower()
                self.power_status["state"] = val
                self.power_status["on_battery"] = val in ("off", "on_battery", "discharging", "unavailable", "battery")
        if batt_eid:
            bst = self.hass.states.get(batt_eid)
            if bst is not None:
                try:
                    self.power_status["battery_percent"] = float(str(bst.state).replace("%", "").strip())
                except ValueError:
                    pass

    @callback
    def _async_on_power_change(self, event: Any) -> None:
        entity_id = event.data.get("entity_id")
        new_state = event.data.get("new_state")
        old_state = event.data.get("old_state")
        if not entity_id or new_state is None:
            return
        self.hass.async_create_task(self._async_handle_power_state_change(str(entity_id), old_state, new_state))

    async def _async_handle_power_state_change(self, entity_id: str, old_state: Any, new_state: Any) -> None:
        power_eid = str(self.logics.get("power_monitor_entity_id") or "").strip()
        batt_eid = str(self.logics.get("power_monitor_battery_entity_id") or "").strip()
        new_raw = str(new_state.state).lower()
        old_raw = str(old_state.state).lower() if old_state is not None else ""
        if entity_id == power_eid:
            on_battery = new_raw in ("off", "on_battery", "discharging", "unavailable", "battery")
            was_on_battery = old_raw in ("off", "on_battery", "discharging", "unavailable", "battery")
            self.power_status["entity_id"] = power_eid
            self.power_status["state"] = new_raw
            self.power_status["on_battery"] = on_battery
            self.power_status["last_changed_at"] = datetime.now().isoformat()
            if on_battery and not was_on_battery:
                self._append_event(
                    "critical",
                    "Coupure secteur détectée",
                    f"Alimentation principale « {self._friendly_name(power_eid)} » passée à « {new_raw} » (mode batterie/onduleur).",
                    "Alimentation",
                )
                await self.async_send_push(
                    "Coupure secteur détectée",
                    f"L'alimentation principale ({self._friendly_name(power_eid)}) est perdue (état : {new_raw}). Centrale sur batterie/onduleur.",
                    critical=True,
                    force=True,
                )
                self._notify_entities()
                await self._async_save()
            elif not on_battery and was_on_battery and new_raw not in ("unknown",):
                self._append_event(
                    "info",
                    "Alimentation secteur rétablie",
                    f"Alimentation principale « {self._friendly_name(power_eid)} » rétablie ({new_raw}).",
                    "Alimentation",
                )
                await self.async_send_push(
                    "Alimentation secteur rétablie",
                    f"L'alimentation principale ({self._friendly_name(power_eid)}) est revenue à la normale.",
                    critical=False,
                    force=True,
                )
                self._notify_entities()
                await self._async_save()
        if entity_id == batt_eid:
            try:
                pct = float(str(new_state.state).replace("%", "").strip())
            except ValueError:
                return
            self.power_status["battery_entity_id"] = batt_eid
            self.power_status["battery_percent"] = pct
            self.power_status["last_changed_at"] = datetime.now().isoformat()
            now_wall = time.time()
            if pct < 20.0 and (now_wall - self._last_power_battery_alert_at) >= 1800:
                self._last_power_battery_alert_at = now_wall
                sev = "critical" if pct < 10.0 else "warning"
                self._append_event(
                    sev,
                    "Batterie onduleur faible",
                    f"Niveau batterie « {self._friendly_name(batt_eid)} » : {pct:.0f}%.",
                    "Alimentation",
                )
                await self.async_send_push(
                    "Batterie onduleur faible",
                    f"Niveau critique de la batterie de secours ({self._friendly_name(batt_eid)}) : {pct:.0f}%.",
                    critical=(pct < 10.0),
                    force=True,
                )
                self._notify_entities()
                await self._async_save()

    async def _async_maybe_send_heartbeat(self, now: datetime) -> None:
        if not bool(self.logics.get("heartbeat_enabled", False)):
            return
        interval_h = max(1, min(168, int(self.logics.get("heartbeat_interval_hours") or 24)))
        now_ts = now.timestamp() if hasattr(now, "timestamp") else time.time()
        if self._last_heartbeat_at > 0 and (now_ts - self._last_heartbeat_at) < interval_h * 3600:
            return
        self._last_heartbeat_at = now_ts
        state_lbl = self.alarm_state
        offline_count = sum(
            1
            for eid in self.all_sensor_entities
            if (st := self.hass.states.get(eid)) is None or str(st.state).lower() in ("unavailable", "unknown")
        )
        queue_n = self._pending_queue_count()
        msg = (
            f"Centrale Sentinelle opérationnelle (état : {state_lbl}, "
            f"{len(self.all_sensor_entities) - offline_count}/{len(self.all_sensor_entities)} capteurs en ligne, "
            f"file réseau : {queue_n})."
        )
        self._append_diagnostic("info", "Battement de cœur envoyé", msg, "Supervision", "heartbeat")
        await self.async_send_push("Sentinelle — Battement de cœur", msg, critical=False, force=True)
        await self._async_save()

    async def _async_maybe_run_weekly_selftest(self, now: datetime) -> None:
        if not bool(self.logics.get("weekly_selftest_enabled", False)):
            return
        target_day = max(0, min(6, int(self.logics.get("weekly_selftest_day") or 0)))
        if now.weekday() != target_day:
            return
        raw_time = str(self.logics.get("weekly_selftest_time") or "10:00").strip()
        try:
            hh, mm = [int(p) for p in raw_time.split(":", 1)]
        except ValueError:
            hh, mm = 10, 0
        if now.hour != hh or now.minute != mm:
            return
        week_key = now.strftime("%Y-W%W-%w-%H:%M")
        if self._last_selftest_key == week_key:
            return
        self._last_selftest_key = week_key
        await self.async_run_selftest(notify=True)

    async def async_export_security_journal(self) -> tuple[bool, str, str | None]:
        """Exporte le journal sécurité en JSON horodaté vers le stockage local (et distants actifs)."""
        ts_slug = datetime.now().strftime("%Y%m%d_%H%M%S")
        filename = f"sentinelle_journal_{ts_slug}.json"
        loc_cfg = self.storage_config.get("local", {})
        base_dir = self._sanitize_local_folder(str(loc_cfg.get("folder") or "/media/sentinelle"))
        export_payload = {
            "exported_at": datetime.now().isoformat(),
            "alarm_state": self.alarm_state,
            "events_count": len(self.events),
            "events": self.events[:200],
            "diagnostic_events_count": len(self.diagnostic_events),
        }
        raw_json = json.dumps(export_payload, ensure_ascii=False, indent=2)
        local_path = os.path.join(base_dir, filename)
        try:
            def _write() -> None:
                os.makedirs(base_dir, exist_ok=True)
                with open(local_path, "w", encoding="utf-8") as fh:
                    fh.write(raw_json)
            await self.hass.async_add_executor_job(_write)
        except Exception as err:  # noqa: BLE001
            msg = f"Échec export journal local ({local_path}) : {err}"
            self._append_diagnostic("warning", "Échec export journal", msg, "Journal", "journal_export")
            return False, msg, None
        await self._async_upload_file_to_remotes(local_path, filename)
        self._append_diagnostic(
            "info",
            "Journal sécurité exporté",
            f"{filename} ({len(self.events)} événement(s) sécurité).",
            "Journal",
            "journal_export",
        )
        self._notify_entities()
        await self._async_save()
        return True, f"Journal exporté : {filename}", local_path

    async def async_run_selftest(self, notify: bool = True) -> dict[str, Any]:
        """Exécute un auto-test complet du matériel et des stockages."""
        offline_sensors: list[str] = []
        low_batteries: list[str] = []
        for eid in self.all_sensor_entities:
            st = self.hass.states.get(eid)
            if st is None or str(st.state).lower() in ("unavailable", "unknown"):
                offline_sensors.append(self._friendly_name(eid))
                continue
            batt, _sig, _unit = self._read_entity_battery_and_signal(eid)
            if isinstance(batt, (int, float)) and batt <= 15:
                low_batteries.append(f"{self._friendly_name(eid)} ({int(batt)}%)")

        unreachable_cameras: list[str] = []
        for cam in self._get_cameras_detail():
            ceid = str(cam.get("entity_id") or cam.get("id") or "")
            if not ceid:
                continue
            cst = self.hass.states.get(ceid)
            if cst is None or str(cst.state).lower() in ("unavailable", "unknown"):
                unreachable_cameras.append(str(cam.get("name") or ceid))

        unavailable_sirens: list[str] = []
        for sir in self._get_sirens_detail():
            seid = str(sir.get("entity_id") or sir.get("id") or "")
            if not seid:
                continue
            sst = self.hass.states.get(seid)
            if sst is None or str(sst.state).lower() in ("unavailable", "unknown"):
                unavailable_sirens.append(str(sir.get("name") or seid))

        storage_issues: list[str] = []
        loc_cfg = self.storage_config.get("local", {})
        if loc_cfg.get("enabled"):
            folder = self._sanitize_local_folder(str(loc_cfg.get("folder") or "/media/sentinelle"))
            try:
                ok_local = await self.hass.async_add_executor_job(
                    lambda: (os.makedirs(folder, exist_ok=True) or True) and os.access(folder, os.W_OK)
                )
                if not ok_local:
                    storage_issues.append(f"Local non accessible en écriture ({folder})")
            except Exception as err:  # noqa: BLE001
                storage_issues.append(f"Local ({err})")
        wd_cfg = self.storage_config.get("webdav", {})
        if wd_cfg.get("enabled") and wd_cfg.get("url"):
            try:
                ok_wd, msg_wd = await self.hass.async_add_executor_job(self._test_webdav_sync, wd_cfg)
                if not ok_wd:
                    storage_issues.append(f"WebDAV ({msg_wd})")
            except Exception as err:  # noqa: BLE001
                storage_issues.append(f"WebDAV ({err})")
        ftp_cfg = self.storage_config.get("ftp", {})
        if ftp_cfg.get("enabled") and ftp_cfg.get("host"):
            try:
                ok_ftp, msg_ftp = await self.hass.async_add_executor_job(self._test_ftp_sync, ftp_cfg)
                if not ok_ftp:
                    storage_issues.append(f"FTP ({msg_ftp})")
            except Exception as err:  # noqa: BLE001
                storage_issues.append(f"FTP ({err})")
        smb_cfg = self.storage_config.get("samba", {})
        if smb_cfg.get("enabled") and smb_cfg.get("host") and smb_cfg.get("share"):
            try:
                ok_smb, msg_smb = await self.hass.async_add_executor_job(self._test_samba_sync, smb_cfg)
                if not ok_smb:
                    storage_issues.append(f"Samba ({msg_smb})")
            except Exception as err:  # noqa: BLE001
                storage_issues.append(f"Samba ({err})")

        pending_q = self._pending_queue_count()
        total_issues = (
            len(offline_sensors)
            + len(low_batteries)
            + len(unreachable_cameras)
            + len(unavailable_sirens)
            + len(storage_issues)
            + (1 if pending_q > 0 else 0)
        )
        status = "ok" if total_issues == 0 else "warning"
        summary_parts = [
            f"Capteurs hors ligne : {len(offline_sensors)}",
            f"Piles faibles (≤15%) : {len(low_batteries)}",
            f"Caméras indisponibles : {len(unreachable_cameras)}",
            f"Sirènes indisponibles : {len(unavailable_sirens)}",
            f"Stockages en erreur : {len(storage_issues)}",
            f"File réseau : {pending_q}",
        ]
        summary = " · ".join(summary_parts)
        result: dict[str, Any] = {
            "timestamp": datetime.now().isoformat(),
            "status": status,
            "summary": summary,
            "offline_sensors": offline_sensors,
            "low_batteries": low_batteries,
            "unreachable_cameras": unreachable_cameras,
            "unavailable_sirens": unavailable_sirens,
            "storage_issues": storage_issues,
            "pending_queue_count": pending_q,
        }
        self.last_selftest = result
        self._append_diagnostic(
            "info" if status == "ok" else "warning",
            "Auto-test matériel réussi" if status == "ok" else "Auto-test matériel : anomalies détectées",
            summary,
            "Auto-test",
            "selftest",
        )
        await self.async_export_security_journal()
        if notify:
            await self.async_send_push(
                "Sentinelle — Auto-test matériel" + (" OK" if status == "ok" else " (anomalies)"),
                summary,
                critical=(len(offline_sensors) > 0 or len(unavailable_sirens) > 0),
                force=True,
            )
        self._notify_entities()
        await self._async_save()
        return result

    def _reconcile_global_state_from_zones(self) -> None:
        """Aligne l'état global avec les zones : partiellement armé si mixte."""
        if self.alarm_state in (STATE_TRIGGERED, STATE_PENDING):
            return
        if self._unsub_timer is not None and self.alarm_state == STATE_ARMING:
            return
        self._ensure_zone_states()
        if not self.zone_states:
            return
        states = [str(zs.get("alarm_state") or STATE_DISARMED) for zs in self.zone_states.values()]
        if any(s == STATE_TRIGGERED for s in states) or any(s == STATE_PENDING for s in states):
            return
        armed_modes = {s for s in states if s in ARM_MODES}
        has_arming = any(s == STATE_ARMING for s in states)
        has_disarmed = any(s == STATE_DISARMED for s in states)

        if not armed_modes and not has_arming:
            self.alarm_state = STATE_DISARMED
            self.target_mode = None
            return
        if has_disarmed or len(armed_modes) > 1 or (has_arming and armed_modes):
            self.alarm_state = STATE_PARTIALLY_ARMED
            if len(armed_modes) == 1:
                self.target_mode = next(iter(armed_modes))
            return
        if len(armed_modes) == 1 and not has_arming and not has_disarmed:
            only_mode = next(iter(armed_modes))
            self.alarm_state = only_mode
            self.target_mode = only_mode
            return
        # Toutes les zones sont en train d'être armées sans qu'aucune ne soit désarmée
        if has_arming and not has_disarmed:
            self.alarm_state = STATE_PARTIALLY_ARMED

    def _cancel_timer(self) -> None:
        if self._unsub_timer:
            self._unsub_timer()
            self._unsub_timer = None
        self.countdown_remaining = 0

    def _normalize_alarm_zones(self, raw_zones: Any) -> list[dict[str, str]]:
        if not isinstance(raw_zones, list):
            return deepcopy(DEFAULT_ALARM_ZONES)
        result: list[dict[str, str]] = []
        seen: set[str] = set()
        for idx, item in enumerate(raw_zones[:40]):
            if isinstance(item, str):
                name = item.strip()
                if not name or name.startswith("zone."):
                    continue
                slug = "".join(ch.lower() if ch.isalnum() else "_" for ch in name).strip("_") or f"z{idx}"
                zid = f"zone_{slug}"
            elif isinstance(item, dict):
                name = str(item.get("name") or "").strip()
                raw_id = str(item.get("id") or "").strip()
                if not name:
                    continue
                if raw_id and not raw_id.startswith("zone."):
                    zid = raw_id
                else:
                    slug = "".join(ch.lower() if ch.isalnum() else "_" for ch in name).strip("_") or f"z{idx}"
                    zid = f"zone_{slug}"
            else:
                continue
            if zid in seen:
                continue
            seen.add(zid)
            result.append({"id": zid, "name": name})
        return result if result else deepcopy(DEFAULT_ALARM_ZONES)

    def _ensure_zone_states(self) -> None:
        valid_ids = {z["id"] for z in self.alarm_zones}
        now_iso = datetime.now().isoformat()
        for z in self.alarm_zones:
            zid = z["id"]
            existing = self.zone_states.get(zid)
            if not isinstance(existing, dict):
                self.zone_states[zid] = {
                    "id": zid,
                    "name": z["name"],
                    "alarm_state": STATE_DISARMED,
                    "target_mode": None,
                    "countdown_remaining": 0,
                    "trigger_reason": None,
                    "last_updated_at": now_iso,
                }
            else:
                existing["id"] = zid
                existing["name"] = z["name"]
                existing.setdefault("alarm_state", STATE_DISARMED)
                existing.setdefault("target_mode", None)
                existing.setdefault("countdown_remaining", 0)
                existing.setdefault("trigger_reason", None)
                existing.setdefault("last_updated_at", now_iso)
        for stale_id in list(self.zone_states.keys()):
            if stale_id not in valid_ids:
                self.zone_states.pop(stale_id, None)
                self._cancel_zone_timer(stale_id)
                self._zone_recent_triggers.pop(stale_id, None)
        for eid, zid in list(self.sensor_zones.items()):
            if zid not in valid_ids:
                self.sensor_zones.pop(eid, None)

    def _sensor_zone_id(self, entity_id: str) -> str:
        zid = str(self.sensor_zones.get(entity_id) or (self.custom_sensors.get(entity_id) or {}).get("zone_id") or "").strip()
        if zid and any(z["id"] == zid for z in self.alarm_zones):
            return zid
        return ""

    def _zone_name(self, zone_id: str | None) -> str:
        if not zone_id:
            return ""
        for z in self.alarm_zones:
            if z["id"] == zone_id:
                return z["name"]
        return str(zone_id)

    def _sync_global_countdown_from_zones(self) -> None:
        """Synchronise le décompte global avec le délai d'entrée actif des zones."""
        if self._unsub_timer is not None:
            return
        if self.alarm_state == STATE_PENDING:
            pending_vals = [
                int(zs.get("countdown_remaining") or 0)
                for zs in self.zone_states.values()
                if isinstance(zs, dict) and zs.get("alarm_state") == STATE_PENDING
            ]
            self.countdown_remaining = max(pending_vals) if pending_vals else 0

    def _cancel_zone_timer(self, zone_id: str) -> None:
        unsub = self._zone_timers.pop(zone_id, None)
        if unsub:
            unsub()
        zs = self.zone_states.get(zone_id)
        if isinstance(zs, dict):
            zs["countdown_remaining"] = 0
        self._sync_global_countdown_from_zones()

    def _cancel_all_zone_timers(self) -> None:
        for zid in list(self._zone_timers.keys()):
            self._cancel_zone_timer(zid)

    def set_zone_entities_sync_callback(self, cb: Any) -> None:
        """Enregistre le callback chargé de synchroniser les entités alarm_control_panel par zone."""
        self._zone_entities_sync_cb = cb

    async def _async_sync_zone_entities(self) -> None:
        cb = self._zone_entities_sync_cb
        if cb is None:
            return
        try:
            res = cb()
            if asyncio.iscoroutine(res):
                await res
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Échec de synchronisation des entités par zone : %s", err)

    def get_zone_entities_payload(self) -> list[dict[str, Any]]:
        """Retourne la liste des entités alarm_control_panel (Globale + chaque zone)."""
        registry = er.async_get(self.hass) if getattr(self, "hass", None) is not None else None
        entry_id = getattr(getattr(self, "entry", None), "entry_id", "")

        def _resolve_eid(unique_id: str, fallback: str) -> str:
            if registry is not None and entry_id:
                try:
                    eid = registry.async_get_entity_id("alarm_control_panel", DOMAIN, unique_id)
                    if eid:
                        return str(eid)
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug("Résolution d'entité de zone impossible (%s) : %s", unique_id, err)
            return fallback

        items: list[dict[str, Any]] = [
            {
                "zone_id": "global",
                "name": "Globale",
                "entity_id": _resolve_eid(f"{entry_id}_alarm_panel", "alarm_control_panel.sentinelle"),
                "is_global": True,
            }
        ]
        for z in self.alarm_zones:
            zid = str(z.get("id") or "").strip()
            zname = str(z.get("name") or zid).strip()
            if not zid:
                continue
            slug = re.sub(r"[^a-z0-9_]+", "_", self._normalize_field_key(zname)).strip("_") or zid
            items.append(
                {
                    "zone_id": zid,
                    "name": zname,
                    "entity_id": _resolve_eid(
                        f"{entry_id}_zone_{zid}_alarm_panel",
                        f"alarm_control_panel.sentinelle_zone_{slug}",
                    ),
                    "is_global": False,
                }
            )
        return items

    def _start_zone_countdown(self, zone_id: str, seconds: int, on_expire_coro) -> None:
        self._cancel_zone_timer(zone_id)
        self._ensure_zone_states()
        zs = self.zone_states.get(zone_id)
        if not isinstance(zs, dict):
            return
        zs["countdown_remaining"] = max(1, int(seconds))
        self._sync_global_countdown_from_zones()

        async def _tick(_now: datetime) -> None:
            cur = self.zone_states.get(zone_id)
            if not isinstance(cur, dict):
                self._cancel_zone_timer(zone_id)
                return
            cur["countdown_remaining"] = int(cur.get("countdown_remaining") or 0) - 1
            if cur["countdown_remaining"] <= 0:
                self._cancel_zone_timer(zone_id)
                await on_expire_coro()
            else:
                self._sync_global_countdown_from_zones()
                self._notify_entities()

        self._zone_timers[zone_id] = async_track_time_interval(
            self.hass, _tick, timedelta(seconds=1)
        )

    def _set_all_zones_state(
        self,
        alarm_state: str,
        target_mode: str | None,
        countdown_remaining: int = 0,
        trigger_reason: str | None = None,
    ) -> None:
        self._ensure_zone_states()
        now_iso = datetime.now().isoformat()
        for zid, zs in self.zone_states.items():
            if alarm_state != STATE_ARMING and alarm_state != STATE_PENDING:
                self._cancel_zone_timer(zid)
            zs["alarm_state"] = alarm_state
            zs["target_mode"] = target_mode
            zs["countdown_remaining"] = countdown_remaining
            zs["trigger_reason"] = trigger_reason
            zs["last_updated_at"] = now_iso

    def _cancel_geo_rearm_timer(self) -> None:
        if self._unsub_geo_rearm:
            self._unsub_geo_rearm()
            self._unsub_geo_rearm = None

    def _schedule_geo_rearm_home(self) -> None:
        self._cancel_geo_rearm_timer()

        def _on_expire(_now: datetime) -> None:
            self._unsub_geo_rearm = None
            self.hass.async_create_task(self._async_geo_rearm_home())

        self._unsub_geo_rearm = async_call_later(self.hass, 300, _on_expire)

    async def _async_geo_rearm_home(self) -> None:
        if not self.logics.get("geo_auto_disarm_enabled"):
            self._disarmed_by_geo = False
            return
        if self.alarm_state != STATE_DISARMED or not self._disarmed_by_geo:
            self._disarmed_by_geo = False
            return
        tracked = self.persons
        any_home = any(self._is_person_at_home(pid) for pid in tracked) if tracked else False
        self._disarmed_by_geo = False
        if not any_home:
            return
        await self.async_arm(MODE_HOME, actor="Géolocalisation (présence 5 min)")

    def _resolve_area_name(self, entity_id: str) -> str:
        """Résout le vrai nom de la pièce/zone Home Assistant depuis les registres."""
        try:
            area_reg = ar.async_get(self.hass)
            ent_reg = er.async_get(self.hass)
            dev_reg = dr.async_get(self.hass)
            ent = ent_reg.async_get(entity_id)
            if ent:
                if ent.area_id:
                    area = area_reg.async_get_area(ent.area_id)
                    if area and area.name:
                        return str(area.name)
                if ent.device_id:
                    dev = dev_reg.async_get(ent.device_id)
                    if dev and dev.area_id:
                        area = area_reg.async_get_area(dev.area_id)
                        if area and area.name:
                            return str(area.name)
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Résolution de la pièce impossible pour %s : %s", entity_id, err)
        st = self.hass.states.get(entity_id)
        if st and st.attributes:
            raw = str(st.attributes.get("area_name") or "").strip()
            if raw and raw.lower() != "home assistant":
                return raw
        return ""

    @staticmethod
    def _parse_numeric_value(raw: Any) -> float | None:
        """Convertit une valeur brute (int, float, str numérique) en float, ou None."""
        if raw is None or isinstance(raw, bool):
            return None
        if isinstance(raw, (int, float)):
            return float(raw)
        if isinstance(raw, str):
            cleaned = raw.strip().replace("%", "").strip()
            if not cleaned or cleaned.lower() in ("unknown", "unavailable", "none", "nan"):
                return None
            try:
                return float(cleaned)
            except ValueError:
                return None
        return None

    def _read_entity_battery_and_signal(
        self, entity_id: str
    ) -> tuple[int | None, int | float | None, str | None]:
        """Lit le vrai niveau de batterie et la force du signal depuis l'entité ou les capteurs frères du même appareil HA."""
        batt: int | None = None
        signal: int | float | None = None
        signal_unit: str | None = None

        st = self.hass.states.get(entity_id)
        if st and st.attributes:
            attrs = st.attributes
            for key in ("battery_level", "battery"):
                val = self._parse_numeric_value(attrs.get(key))
                if val is not None and 0 <= val <= 100:
                    batt = round(val)
                    break
            for key, unit in (
                ("signal_strength", "dBm"),
                ("rssi", "dBm"),
                ("linkquality", "lqi"),
                ("lqi", "lqi"),
            ):
                val = self._parse_numeric_value(attrs.get(key))
                if val is not None:
                    signal = round(val) if float(val).is_integer() else round(val, 1)
                    signal_unit = unit
                    break

        if batt is None or signal is None:
            try:
                ent_reg = er.async_get(self.hass)
                ent = ent_reg.async_get(entity_id)
                if ent and ent.device_id:
                    siblings = er.async_entries_for_device(
                        ent_reg, ent.device_id, include_disabled_entities=False
                    )
                    for sib in siblings:
                        if sib.entity_id == entity_id or not sib.entity_id.startswith("sensor."):
                            continue
                        sib_st = self.hass.states.get(sib.entity_id)
                        if not sib_st or sib_st.state in ("unknown", "unavailable", "none"):
                            continue
                        sib_attrs = sib_st.attributes or {}
                        dc = str(sib_attrs.get("device_class") or sib.original_device_class or "").lower()
                        sib_id_low = sib.entity_id.lower()
                        sib_unit = str(sib_attrs.get("unit_of_measurement") or "").strip()

                        if batt is None:
                            is_batt_sensor = dc == "battery" or (
                                "battery" in sib_id_low
                                and not any(
                                    excl in sib_id_low
                                    for excl in ("battery_low", "battery_state", "battery_type", "voltage")
                                )
                            )
                            if is_batt_sensor:
                                val = self._parse_numeric_value(sib_st.state)
                                if val is not None and 0 <= val <= 100:
                                    batt = round(val)

                        if signal is None:
                            is_signal_sensor = dc == "signal_strength" or any(
                                tok in sib_id_low for tok in ("signal_strength", "rssi", "linkquality", "lqi")
                            )
                            if is_signal_sensor:
                                val = self._parse_numeric_value(sib_st.state)
                                if val is not None:
                                    signal = round(val) if float(val).is_integer() else round(val, 1)
                                    if sib_unit:
                                        signal_unit = sib_unit
                                    elif "linkquality" in sib_id_low or "lqi" in sib_id_low:
                                        signal_unit = "lqi"
                                    else:
                                        signal_unit = "dBm"

                        if batt is not None and signal is not None:
                            break
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Lecture batterie/signal impossible pour %s : %s", entity_id, err)

        return batt, signal, signal_unit

    def _guest_category_label(self, category: str) -> str:
        return {
            "friend": "Ami",
            "cleaner": "Aide ménagère",
            "babysitter": "Baby sitter",
            "works": "Travaux",
            "family": "Famille",
        }.get(category, "Invité")

    @staticmethod
    def _local_now() -> datetime:
        """Retourne l'heure locale Home Assistant (avec repli sur datetime.now())."""
        try:
            from homeassistant.util import dt as dt_util

            return dt_util.now()
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Repli datetime.now() utilisé : %s", err)
            return datetime.now()

    def _is_guest_expired(self, guest: dict[str, Any], now: datetime | None = None) -> bool:
        now = now or self._local_now()
        today = now.strftime("%Y-%m-%d")
        cur_time = now.strftime("%H:%M")
        valid_to = str(guest.get("valid_to") or guest.get("validTo") or "").strip()
        time_from = str(guest.get("time_from") or guest.get("timeFrom") or "").strip()
        time_to = str(guest.get("time_to") or guest.get("timeTo") or "").strip()
        if valid_to and today > valid_to:
            return True
        return bool(
            valid_to
            and today == valid_to
            and time_to
            and cur_time > time_to
            and (not time_from or time_from <= time_to)
        )

    def _is_guest_within_window(self, guest: dict[str, Any], now: datetime | None = None) -> bool:
        if not guest.get("active", True):
            return False
        now = now or self._local_now()
        if self._is_guest_expired(guest, now):
            return False
        today = now.strftime("%Y-%m-%d")
        cur_time = now.strftime("%H:%M")
        # Convert Python weekday (Mon=0..Sun=6) to JS day (Sun=0..Sat=6)
        js_day = (now.weekday() + 1) % 7
        valid_from = str(guest.get("valid_from") or guest.get("validFrom") or "").strip()
        valid_to = str(guest.get("valid_to") or guest.get("validTo") or "").strip()
        if valid_from and today < valid_from:
            return False
        if valid_to and today > valid_to:
            return False
        days = guest.get("days")
        if isinstance(days, list) and js_day not in [int(d) for d in days]:
            return False
        tf = str(guest.get("time_from") or guest.get("timeFrom") or "").strip()
        tt = str(guest.get("time_to") or guest.get("timeTo") or "").strip()
        if not tf and not tt:
            return True
        if tf and tt:
            if tf <= tt:
                return tf <= cur_time <= tt
            return cur_time >= tf or cur_time <= tt
        if tf:
            return cur_time >= tf
        return cur_time <= tt

    def _purge_expired_guests(self) -> bool:
        if not self.guest_users:
            return False
        now = self._local_now()
        kept: list[dict[str, Any]] = []
        removed: list[dict[str, Any]] = []
        for g in self.guest_users:
            if self._is_guest_expired(g, now):
                removed.append(g)
            else:
                kept.append(g)
        if not removed:
            return False
        self.guest_users = kept
        for g in removed:
            self._append_event(
                "info",
                f"Invité expiré supprimé : {g.get('name', 'Invité')}",
                f"Période dépassée ({g.get('valid_from', '—')} → {g.get('valid_to', '—')}).",
                "Sécurité & Accès",
                "pin_auth",
            )
        return True

    async def _async_create_persistent_notification(
        self, notification_id: str, title: str, message: str
    ) -> None:
        if not self.hass.services.has_service("persistent_notification", "create"):
            _LOGGER.warning("%s : service persistent_notification.create indisponible.", title)
            return
        try:
            await self.hass.services.async_call(
                "persistent_notification",
                "create",
                {
                    "notification_id": notification_id,
                    "title": title,
                    "message": message,
                },
                blocking=False,
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Impossible de créer la notification persistante %s : %s", notification_id, err)

    def _is_pin_in_use(
        self,
        code: str,
        exclude_pin_id: str | None = None,
        exclude_guest_id: str | None = None,
        exclude_duress: bool = False,
    ) -> bool:
        for idx, u in enumerate(self.pin_users):
            uid = str(u.get("id") or f"pin_{idx}")
            if exclude_pin_id and uid == exclude_pin_id:
                continue
            if _verify_pin_value(code, u.get("code")):
                return True
        for g in self.guest_users:
            gid = str(g.get("id") or "")
            if exclude_guest_id and gid == exclude_guest_id:
                continue
            if _verify_pin_value(code, g.get("code")):
                return True
        return bool(not exclude_duress and self.duress_code and _verify_pin_value(code, self.duress_code))

    @staticmethod
    def _pin_lock_key(user_id: str | None = None) -> str:
        return f"user:{user_id}" if user_id else "global"

    def _serialize_pin_lockout(self) -> dict[str, Any]:
        now_mono = time.monotonic()
        now_wall = time.time()
        cutoff = now_mono - PIN_FAILURE_WINDOW_SEC
        failed_attempts: dict[str, list[float]] = {}
        for k, timestamps in self._pin_failed_attempts.items():
            active = [now_wall + (t - now_mono) for t in timestamps if t >= cutoff]
            if active:
                failed_attempts[k] = active
        locked_until: dict[str, float] = {}
        for k, until in self._pin_locked_until.items():
            if until > now_mono:
                locked_until[k] = now_wall + min(float(PIN_LOCKOUT_DURATION_SEC), until - now_mono)
        global_attempts = [now_wall + (t - now_mono) for t in self._pin_global_failed_attempts if t >= cutoff]
        global_locked = (
            now_wall + min(float(PIN_LOCKOUT_DURATION_SEC), self._pin_global_locked_until - now_mono)
            if self._pin_global_locked_until > now_mono
            else 0.0
        )
        return {
            "failed_attempts": failed_attempts,
            "locked_until": locked_until,
            "global_failed_attempts": global_attempts,
            "global_locked_until": global_locked,
        }

    def _restore_pin_lockout(self, raw: Any) -> None:
        self._pin_failed_attempts = {}
        self._pin_locked_until = {}
        self._pin_global_failed_attempts = []
        self._pin_global_locked_until = 0.0
        if not isinstance(raw, dict):
            return
        now_mono = time.monotonic()
        now_wall = time.time()
        raw_attempts = raw.get("failed_attempts")
        if isinstance(raw_attempts, dict):
            for k, ts_list in raw_attempts.items():
                if not isinstance(ts_list, list):
                    continue
                restored = [
                    now_mono + (float(wt) - now_wall)
                    for wt in ts_list
                    if isinstance(wt, (int, float)) and 0 <= (now_wall - float(wt)) <= PIN_FAILURE_WINDOW_SEC
                ]
                if restored:
                    self._pin_failed_attempts[str(k)] = restored
        raw_locks = raw.get("locked_until")
        if isinstance(raw_locks, dict):
            for k, wt in raw_locks.items():
                if isinstance(wt, (int, float)):
                    rem = float(wt) - now_wall
                    if rem > 0:
                        self._pin_locked_until[str(k)] = now_mono + min(float(PIN_LOCKOUT_DURATION_SEC), rem)
        raw_global_attempts = raw.get("global_failed_attempts")
        if isinstance(raw_global_attempts, list):
            self._pin_global_failed_attempts = [
                now_mono + (float(wt) - now_wall)
                for wt in raw_global_attempts
                if isinstance(wt, (int, float)) and 0 <= (now_wall - float(wt)) <= PIN_FAILURE_WINDOW_SEC
            ]
        raw_global_lock = raw.get("global_locked_until")
        if isinstance(raw_global_lock, (int, float)):
            rem = float(raw_global_lock) - now_wall
            if rem > 0:
                self._pin_global_locked_until = now_mono + min(float(PIN_LOCKOUT_DURATION_SEC), rem)

    def _is_pin_locked(self, user_id: str | None = None, now_mono: float | None = None) -> tuple[bool, int]:
        now = time.monotonic() if now_mono is None else now_mono
        if now < self._pin_global_locked_until:
            remaining = max(1, math.ceil(self._pin_global_locked_until - now))
            return True, remaining
        key = self._pin_lock_key(user_id)
        until = self._pin_locked_until.get(key, 0.0)
        if now < until:
            remaining = max(1, math.ceil(until - now))
            return True, remaining
        return False, 0

    def _reset_pin_failures(self, user_id: str | None = None) -> None:
        key = self._pin_lock_key(user_id)
        self._pin_failed_attempts.pop(key, None)
        self._pin_locked_until.pop(key, None)

    async def _async_record_pin_failure(self, action_label: str, user_id: str | None = None) -> tuple[bool, str]:
        now = time.monotonic()
        key = self._pin_lock_key(user_id)
        cutoff = now - PIN_FAILURE_WINDOW_SEC
        attempts_list = [t for t in self._pin_failed_attempts.get(key, []) if t >= cutoff]
        attempts_list.append(now)
        self._pin_failed_attempts[key] = attempts_list
        attempts = len(attempts_list)

        self._pin_global_failed_attempts = [t for t in self._pin_global_failed_attempts if t >= cutoff]
        self._pin_global_failed_attempts.append(now)
        global_attempts = len(self._pin_global_failed_attempts)

        caller_label = ""
        if user_id:
            ha_user = await self.hass.auth.async_get_user(user_id) if getattr(self.hass, "auth", None) else None
            caller_label = getattr(ha_user, "name", None) or user_id
        detail_suffix = f" ({caller_label})" if caller_label else ""

        self._append_event(
            "warning",
            "Code PIN refusé",
            f"Tentative invalide ({action_label}){detail_suffix} — {attempts}/{PIN_MAX_FAILED_ATTEMPTS}.",
            "Clavier PIN",
            "pin_auth",
        )

        if global_attempts >= PIN_GLOBAL_MAX_FAILED_ATTEMPTS:
            self._pin_global_locked_until = now + PIN_LOCKOUT_DURATION_SEC
            self._pin_global_failed_attempts.clear()
            lock_msg = (
                f"Clavier PIN verrouillé globalement pendant {PIN_LOCKOUT_DURATION_SEC // 60} minutes "
                f"après {PIN_GLOBAL_MAX_FAILED_ATTEMPTS} tentatives invalides (tous utilisateurs confondus)."
            )
            self._append_event(
                "critical",
                "Verrouillage global du clavier PIN",
                lock_msg,
                "Sécurité & Accès",
                "pin_auth",
            )
            await self.async_send_push(
                "ALERTE — Verrouillage global du clavier PIN",
                lock_msg,
                critical=True,
                force=True,
            )
            self._notify_entities()
            await self._async_save()
            return True, lock_msg

        if attempts >= PIN_MAX_FAILED_ATTEMPTS:
            self._pin_locked_until[key] = now + PIN_LOCKOUT_DURATION_SEC
            self._pin_failed_attempts.pop(key, None)
            lock_msg = (
                f"Clavier PIN verrouillé{detail_suffix} pendant {PIN_LOCKOUT_DURATION_SEC // 60} minutes "
                f"après {PIN_MAX_FAILED_ATTEMPTS} tentatives invalides."
            )
            self._append_event(
                "critical",
                "Clavier PIN verrouillé",
                lock_msg,
                "Sécurité & Accès",
                "pin_auth",
            )
            await self.async_send_push(
                "ALERTE — Clavier PIN verrouillé",
                lock_msg,
                critical=True,
                force=True,
            )
            self._notify_entities()
            await self._async_save()
            return True, lock_msg

        self._notify_entities()
        await self._async_save()
        return False, "Code PIN invalide."

    def verify_pin(self, code: str | None) -> dict[str, Any] | None:
        if not code:
            return None
        cleaned = str(code).strip()
        for user in self.pin_users:
            if user.get("active", True) and _verify_pin_value(cleaned, user.get("code")):
                return user
        return None

    def find_guest_by_pin(self, code: str | None, *, purge_expired: bool = True) -> dict[str, Any] | None:
        if not code:
            return None
        if purge_expired:
            self._purge_expired_guests()
        cleaned = str(code).strip()
        for guest in self.guest_users:
            if _verify_pin_value(cleaned, guest.get("code")):
                return guest
        return None

    def is_duress_pin(self, code: str | None) -> bool:
        if not code or not self.duress_code or not self.duress_config.get("enabled", True):
            return False
        return _verify_pin_value(code, self.duress_code)

    def is_sensor_open(self, entity_id: str) -> bool:
        if entity_id in self.simulated_open_sensors:
            return True
        st = self.hass.states.get(entity_id)
        if not st:
            return False
        return st.state.lower() in OPEN_STATES

    def is_sensor_unavailable(self, entity_id: str) -> bool:
        if entity_id in self.simulated_open_sensors:
            return False
        st = self.hass.states.get(entity_id)
        if not st:
            return False
        return str(st.state).lower() in ("unavailable", "unknown")

    def _get_category_default_behavior(self, category: str, mode: str) -> str:
        if category in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
            return BEHAVIOR_INSTANT
        return (
            self.mode_configs.get(mode, DEFAULT_MODE_CONFIGS.get(mode, DEFAULT_MODE_CONFIGS[MODE_AWAY]))
            .get("category_defaults", {})
            .get(category, BEHAVIOR_INSTANT)
        )

    def _prune_redundant_sensor_rules(self) -> bool:
        """Ne conserve dans sensor_rules que les exceptions différant des valeurs par défaut de catégorie."""
        changed = False
        for eid, rules in list(self.sensor_rules.items()):
            if not isinstance(rules, dict):
                self.sensor_rules.pop(eid, None)
                changed = True
                continue
            cat = self.sensor_categories.get(eid)
            if cat is not None:
                if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                    self.sensor_rules.pop(eid, None)
                    changed = True
                    continue
                for mode, behavior in list(rules.items()):
                    if (
                        mode not in ARM_MODES
                        or behavior not in (
                            BEHAVIOR_OFF,
                            BEHAVIOR_DELAYED,
                            BEHAVIOR_INSTANT,
                        )
                        or behavior == self._get_category_default_behavior(cat, mode)
                    ):
                        rules.pop(mode, None)
                        changed = True
            else:
                for mode, behavior in list(rules.items()):
                    if mode not in ARM_MODES or behavior not in (
                        BEHAVIOR_OFF,
                        BEHAVIOR_DELAYED,
                        BEHAVIOR_INSTANT,
                    ):
                        rules.pop(mode, None)
                        changed = True
            if not rules:
                self.sensor_rules.pop(eid, None)
                changed = True
        return changed

    def get_sensor_behavior(self, entity_id: str, mode: str) -> str:
        cat = self.sensor_categories.get(entity_id, CATEGORY_OPENING)
        if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
            return BEHAVIOR_INSTANT
        rules = self.sensor_rules.get(entity_id, {})
        if mode in rules and rules[mode] in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
            return rules[mode]
        return self._get_category_default_behavior(cat, mode)

    async def async_arm(
        self,
        mode: str,
        code: str | None = None,
        actor: str | None = None,
        bypass: bool = False,
        skip_tts: bool = False,
        user_id: str | None = None,
    ) -> tuple[bool, str]:
        """Arme la centrale dans le mode demandé, y compris par bascule directe depuis un autre mode armé."""
        if mode not in ARM_MODES:
            return False, f"Mode d'armement invalide : {mode}"

        if actor is None:
            locked, remaining_sec = self._is_pin_locked(user_id)
            if locked:
                return False, f"Clavier PIN verrouillé temporairement ({remaining_sec} s restantes)."
            user = self.verify_pin(code)
            if user:
                self._reset_pin_failures(user_id)
                user["last_used_at"] = datetime.now().isoformat()
                actor = str(user["name"])
            else:
                guest = self.find_guest_by_pin(code, purge_expired=False)
                if not guest:
                    self._purge_expired_guests()
                    _, fail_msg = await self._async_record_pin_failure(f"armement {mode}", user_id=user_id)
                    return False, fail_msg
                if not self._is_guest_within_window(guest):
                    cat_lbl = self._guest_category_label(str(guest.get("category", "friend")))
                    msg = f"{guest.get('name', 'Invité')} ({cat_lbl}) a tenté un armement hors de la période autorisée."
                    self._append_event("warning", "Code invité utilisé hors période", msg, "Clavier PIN (Invité)", "pin_auth")
                    await self.async_send_push_to_targets(
                        "Code invité utilisé hors période",
                        msg,
                        self.guest_alert_recipients,
                        force=True,
                        prefer_targets=True,
                    )
                    self._purge_expired_guests()
                    self._notify_entities()
                    await self._async_save()
                    return False, f"Code invité non autorisé en dehors de la période définie ({guest.get('name', 'Invité')})."
                self._purge_expired_guests()
                self._reset_pin_failures(user_id)
                guest["last_used_at"] = datetime.now().isoformat()
                cat_lbl = self._guest_category_label(str(guest.get("category", "friend")))
                actor = f"Invité {guest.get('name', 'Invité')} ({cat_lbl})"

        mode_cfg = self.mode_configs.get(mode, DEFAULT_MODE_CONFIGS[mode])
        auto_bypass = (
            bool(mode_cfg.get("auto_bypass_open", False))
            or bool(self.logics.get("bypass_open_sensors", False))
            or bypass
        )

        blocking: list[str] = []
        unavailable_blocking: list[str] = []
        auto_bypassed_names: list[str] = []
        for eid in self.all_sensor_entities:
            if eid in self.bypassed_sensors:
                continue
            behavior = self.get_sensor_behavior(eid, mode)
            if behavior == BEHAVIOR_OFF:
                continue
            if self.is_sensor_unavailable(eid):
                if auto_bypass:
                    self.bypassed_sensors.add(eid)
                    auto_bypassed_names.append(f"{self._friendly_name(eid)} (hors ligne)")
                else:
                    unavailable_blocking.append(self._friendly_name(eid))
            elif self.is_sensor_open(eid):
                if auto_bypass:
                    self.bypassed_sensors.add(eid)
                    auto_bypassed_names.append(self._friendly_name(eid))
                else:
                    blocking.append(self._friendly_name(eid))

        if blocking or unavailable_blocking:
            parts: list[str] = []
            if blocking:
                parts.append(f"Capteurs ouverts bloquants : {', '.join(blocking)}")
            if unavailable_blocking:
                parts.append(f"Capteurs indisponibles : {', '.join(unavailable_blocking)}")
                unavail_msg = f"Capteurs hors ligne détectés lors de la tentative d'armement : {', '.join(unavailable_blocking)}."
                self._append_event("warning", "Capteur indisponible détecté", unavail_msg, "Diagnostic Capteurs", "sensor_trigger")
                await self.async_send_push("Capteur indisponible — Sentinelle", unavail_msg, critical=False)
            reason_str = " · ".join(parts)
            await self.async_execute_trigger_actions("arm_failed", reason_str, zone_id="global", mode=mode)
            self._notify_entities()
            await self._async_save()
            return False, reason_str

        self._cancel_timer()
        self._cancel_all_zone_timers()
        self._cancel_geo_rearm_timer()
        self._disarmed_by_geo = False
        self._recent_sensor_triggers.clear()
        self._zone_recent_triggers.clear()
        was_armed = self.alarm_state in (STATE_ARMED_HOME, STATE_ARMED_AWAY, STATE_ARMED_NIGHT)
        exit_delay = 0 if was_armed else int(mode_cfg.get("exit_delay", 15))
        label = mode_cfg.get("label", mode)
        self.target_mode = mode
        self.trigger_reason = None
        self.trigger_zone_id = None
        self.trigger_zone_name = None
        self.last_auth_by = actor
        self._skip_next_armed_tts = bool(skip_tts)

        if auto_bypassed_names:
            self._append_event(
                "warning",
                f"Capteur(s) contourné(s) ({label})",
                f"Contournement temporaire jusqu'au désarmement : {', '.join(auto_bypassed_names)}.",
                actor,
                "sensor_trigger",
            )

        if exit_delay <= 0:
            self.alarm_state = mode
            self._set_all_zones_state(mode, mode, 0, None)
            verb = "Bascule directe vers" if was_armed else "Armement immédiat en mode"
            self._append_event("info", f"Alarme armée ({label})", f"{verb} {label} par {actor}.", actor)
            if not skip_tts:
                await self.async_announce_rule("armed", mode=label, actor=actor)
            push_msg = self._render_announcement_rule("armed", mode=label, actor=actor) or f"{verb} {label} ({actor})."
            await self.async_send_push(f"Alarme armée — {label}", push_msg)
            await self.async_execute_trigger_actions("armed", f"{verb} {label} ({actor})", zone_id="global", mode=mode)
        else:
            self.alarm_state = STATE_ARMING
            self.countdown_remaining = exit_delay
            self._set_all_zones_state(STATE_ARMING, mode, exit_delay, None)
            self._append_event("info", f"Armement {label} en cours", f"Temporisation de sortie {exit_delay}s ({actor}).", actor)
            if not skip_tts:
                await self.async_announce_rule("arming", mode=label, delay=exit_delay, actor=actor)
            await self.async_execute_trigger_actions("exit_delay", f"Temporisation de sortie {exit_delay}s ({label})", zone_id="global", mode=mode)
            self._start_countdown(exit_delay, self._async_finish_arming)

        self._notify_entities()
        await self._async_save()
        return True, "OK"

    async def _async_finish_arming(self) -> None:
        mode = self.target_mode or MODE_AWAY
        label = self.mode_configs.get(mode, {}).get("label", mode)
        self.alarm_state = mode
        self.countdown_remaining = 0
        self._set_all_zones_state(mode, mode, 0, None)
        skip_tts = self._skip_next_armed_tts
        self._skip_next_armed_tts = False
        self._append_event("info", f"Système armé ({label})", f"Protection active en mode {label}.", "Centrale Sentinelle")
        if not skip_tts:
            await self.async_announce_rule("armed", mode=label)
        push_msg = self._render_announcement_rule("armed", mode=label) or f"La surveillance en mode {label} est désormais active."
        await self.async_send_push(f"Alarme armée — {label}", push_msg)
        await self.async_execute_trigger_actions("armed", f"Protection active ({label})", zone_id="global", mode=mode)

        # Revérification post-temporisation de sortie : capteurs restés ouverts ou passés hors ligne
        open_after_exit: list[str] = []
        unavailable_after_exit: list[str] = []
        for eid in self.all_sensor_entities:
            if eid in self.bypassed_sensors:
                continue
            cat = self.sensor_categories.get(eid, CATEGORY_OPENING)
            if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                continue
            if self.get_sensor_behavior(eid, mode) == BEHAVIOR_OFF:
                continue
            if self.is_sensor_unavailable(eid):
                unavailable_after_exit.append(eid)
            elif self.is_sensor_open(eid):
                open_after_exit.append(eid)

        if unavailable_after_exit:
            names = ", ".join(self._friendly_name(e) for e in unavailable_after_exit)
            unavail_msg = f"Capteur(s) indisponible(s) à l'issue du délai de sortie : {names}."
            self._append_event("critical", "Capteur hors ligne après armement", unavail_msg, "Centrale Sentinelle", "sensor_trigger")
            await self.async_send_push("ALERTE — Capteur indisponible", unavail_msg, critical=True)

        for eid in open_after_exit:
            await self._async_handle_sensor_triggered(eid)
            if self.alarm_state == STATE_TRIGGERED:
                break

        self._notify_entities()
        await self._async_save()

    async def _async_verify_zone_auth(
        self,
        *,
        action_label: str,
        code: str | None = None,
        rfid_uid: str | None = None,
        user_id: str | None = None,
        allow_duress: bool = False,
    ) -> tuple[bool, str, str, bool, dict[str, Any] | None]:
        """Vérifie le code PIN ou le badge RFID requis pour piloter une zone manuellement."""
        cleaned_uid = str(rfid_uid or "").strip().upper()
        if cleaned_uid:
            badge = next(
                (
                    b
                    for b in self.rfid_badges
                    if b.get("active", True) and str(b.get("uid", "")).strip().upper() == cleaned_uid
                ),
                None,
            )
            if not badge:
                self._append_event(
                    "warning",
                    "Badge RFID non autorisé",
                    f"Lecture du badge UID {cleaned_uid} refusée ({action_label}).",
                    "Lecteur RFID",
                    "rfid_scan",
                )
                self._notify_entities()
                await self._async_save()
                return False, f"Badge RFID ({cleaned_uid}) inconnu ou révoqué.", "", False, None
            badge["scan_count"] = int(badge.get("scan_count", 0)) + 1
            badge["last_scanned_at"] = datetime.now().isoformat()
            actor_name = f"{badge.get('user_name', 'Badge')} (Badge {badge.get('label', cleaned_uid)})"
            return True, "OK", actor_name, False, None

        cleaned_code = str(code or "").strip()
        if not cleaned_code:
            return False, "Un code PIN ou un badge RFID est requis pour piloter cette zone.", "", False, None

        locked, remaining_sec = self._is_pin_locked(user_id)
        if locked:
            return False, f"Clavier PIN verrouillé temporairement ({remaining_sec} s restantes).", "", False, None

        if allow_duress and self.is_duress_pin(cleaned_code):
            self._reset_pin_failures(user_id)
            return True, "OK", "Code PIN", True, None

        user = self.verify_pin(cleaned_code)
        if user:
            self._reset_pin_failures(user_id)
            user["last_used_at"] = datetime.now().isoformat()
            return True, "OK", str(user["name"]), False, None

        guest = self.find_guest_by_pin(cleaned_code, purge_expired=False)
        if not guest:
            self._purge_expired_guests()
            _, fail_msg = await self._async_record_pin_failure(action_label, user_id=user_id)
            return False, fail_msg, "", False, None

        if not self._is_guest_within_window(guest):
            cat_lbl = self._guest_category_label(str(guest.get("category", "friend")))
            msg = f"{guest.get('name', 'Invité')} ({cat_lbl}) a tenté : {action_label} hors de la période autorisée."
            self._append_event("warning", "Code invité utilisé hors période", msg, "Clavier PIN (Invité)", "pin_auth")
            await self.async_send_push_to_targets(
                "Code invité utilisé hors période",
                msg,
                self.guest_alert_recipients,
                force=True,
                prefer_targets=True,
            )
            self._purge_expired_guests()
            self._notify_entities()
            await self._async_save()
            return False, f"Code invité non autorisé en dehors de la période définie ({guest.get('name', 'Invité')}).", "", False, None

        self._purge_expired_guests()
        self._reset_pin_failures(user_id)
        guest["last_used_at"] = datetime.now().isoformat()
        cat_lbl = self._guest_category_label(str(guest.get("category", "friend")))
        return True, "OK", f"Invité {guest.get('name', 'Invité')} ({cat_lbl})", False, guest

    async def async_arm_zone(
        self,
        zone_id: str,
        mode: str,
        actor: str | None = None,
        bypass: bool = False,
        code: str | None = None,
        rfid_uid: str | None = None,
        user_id: str | None = None,
    ) -> tuple[bool, str]:
        """Arme une zone personnalisée indépendamment des autres zones (PIN/RFID requis en manuel)."""
        self._ensure_zone_states()
        if zone_id not in self.zone_states:
            return False, f"Zone introuvable : {zone_id}"
        if mode not in ARM_MODES:
            return False, f"Mode d'armement invalide : {mode}"

        z_name = self._zone_name(zone_id)
        if actor is None:
            ok_auth, auth_msg, resolved_actor, _, _ = await self._async_verify_zone_auth(
                action_label=f"armement zone {z_name} ({mode})",
                code=code,
                rfid_uid=rfid_uid,
                user_id=user_id,
                allow_duress=False,
            )
            if not ok_auth:
                return False, auth_msg
            actor = resolved_actor

        mode_cfg = self.mode_configs.get(mode, DEFAULT_MODE_CONFIGS[mode])
        auto_bypass = (
            bool(mode_cfg.get("auto_bypass_open", False))
            or bool(self.logics.get("bypass_open_sensors", False))
            or bypass
        )
        blocking: list[str] = []
        unavailable_blocking: list[str] = []
        for eid in self.all_sensor_entities:
            if self._sensor_zone_id(eid) != zone_id:
                continue
            if eid in self.bypassed_sensors:
                continue
            if self.get_sensor_behavior(eid, mode) == BEHAVIOR_OFF:
                continue
            if self.is_sensor_unavailable(eid):
                if auto_bypass:
                    self.bypassed_sensors.add(eid)
                else:
                    unavailable_blocking.append(self._friendly_name(eid))
            elif self.is_sensor_open(eid):
                if auto_bypass:
                    self.bypassed_sensors.add(eid)
                else:
                    blocking.append(self._friendly_name(eid))

        if blocking or unavailable_blocking:
            parts: list[str] = []
            if blocking:
                parts.append(f"Capteurs ouverts ({z_name}) : {', '.join(blocking)}")
            if unavailable_blocking:
                parts.append(f"Capteurs indisponibles ({z_name}) : {', '.join(unavailable_blocking)}")
            reason_str = " · ".join(parts)
            await self.async_execute_trigger_actions("arm_failed", reason_str, zone_id=zone_id, mode=mode)
            self._notify_entities()
            await self._async_save()
            return False, reason_str

        zs = self.zone_states[zone_id]
        was_armed = zs.get("alarm_state") in (STATE_ARMED_HOME, STATE_ARMED_AWAY, STATE_ARMED_NIGHT)
        exit_delay = 0 if was_armed else int(mode_cfg.get("exit_delay", 15))
        label = mode_cfg.get("label", mode)
        mode_with_zone = f"{label} ({z_name})"
        verb = "Bascule directe vers" if was_armed else "Armement immédiat en mode"
        self._cancel_zone_timer(zone_id)
        self._zone_recent_triggers.pop(zone_id, None)
        zs["target_mode"] = mode
        zs["trigger_reason"] = None
        zs["last_updated_at"] = datetime.now().isoformat()

        if exit_delay <= 0:
            zs["alarm_state"] = mode
            zs["countdown_remaining"] = 0
            self._append_event("info", f"Zone {z_name} armée ({label})", f"{verb} {label} sur {z_name} par {actor}.", actor)
            await self.async_announce_rule("armed", mode=mode_with_zone, actor=actor)
            push_msg = (
                self._render_announcement_rule("armed", mode=mode_with_zone, actor=actor)
                or f"{verb} {label} sur {z_name} ({actor})."
            )
            await self.async_send_push(f"Zone {z_name} armée — {label}", push_msg)
            await self.async_execute_trigger_actions("armed", f"Zone {z_name} armée ({label})", zone_id=zone_id, mode=mode)
        else:
            zs["alarm_state"] = STATE_ARMING
            zs["countdown_remaining"] = exit_delay
            self._append_event("info", f"Armement {z_name} ({label})", f"Temporisation de sortie {exit_delay}s sur {z_name}.", actor)
            await self.async_announce_rule("arming", mode=mode_with_zone, delay=exit_delay, actor=actor)
            await self.async_execute_trigger_actions("exit_delay", f"Délai de sortie {exit_delay}s ({z_name})", zone_id=zone_id, mode=mode)

            async def _finish_zone() -> None:
                cur = self.zone_states.get(zone_id)
                if not isinstance(cur, dict):
                    return
                cur["alarm_state"] = mode
                cur["countdown_remaining"] = 0
                cur["last_updated_at"] = datetime.now().isoformat()
                self._append_event("info", f"Zone {z_name} armée ({label})", f"Protection active sur {z_name} ({label}).", "Centrale Sentinelle")
                await self.async_announce_rule("armed", mode=mode_with_zone)
                push_msg = (
                    self._render_announcement_rule("armed", mode=mode_with_zone)
                    or f"La surveillance en mode {label} est désormais active sur la zone {z_name}."
                )
                await self.async_send_push(f"Zone {z_name} armée — {label}", push_msg)
                await self.async_execute_trigger_actions("armed", f"Zone {z_name} armée ({label})", zone_id=zone_id, mode=mode)
                self._reconcile_global_state_from_zones()
                self._notify_entities()
                await self._async_save()

            self._start_zone_countdown(zone_id, exit_delay, _finish_zone)

        self._reconcile_global_state_from_zones()
        self._notify_entities()
        await self._async_save()
        return True, "OK"

    async def async_disarm_zone(
        self,
        zone_id: str,
        actor: str | None = None,
        code: str | None = None,
        rfid_uid: str | None = None,
        user_id: str | None = None,
    ) -> tuple[bool, str]:
        """Désarme une zone personnalisée indépendamment des autres zones (PIN/RFID requis en manuel)."""
        self._ensure_zone_states()
        if zone_id not in self.zone_states:
            return False, f"Zone introuvable : {zone_id}"
        z_name = self._zone_name(zone_id)
        is_duress = False
        matched_guest: dict[str, Any] | None = None
        if actor is None:
            ok_auth, auth_msg, resolved_actor, is_duress, matched_guest = await self._async_verify_zone_auth(
                action_label=f"désarmement zone {z_name}",
                code=code,
                rfid_uid=rfid_uid,
                user_id=user_id,
                allow_duress=True,
            )
            if not ok_auth:
                return False, auth_msg
            actor = resolved_actor

        zs = self.zone_states[zone_id]
        prev_mode = zs.get("target_mode") or (
            zs.get("alarm_state") if zs.get("alarm_state") in ARM_MODES else None
        )
        was_triggered = zs.get("alarm_state") == STATE_TRIGGERED

        self._cancel_zone_timer(zone_id)
        self._zone_recent_triggers.pop(zone_id, None)
        for eid in list(self.bypassed_sensors):
            if self._sensor_zone_id(eid) == zone_id:
                self.bypassed_sensors.discard(eid)
        zs["alarm_state"] = STATE_DISARMED
        zs["target_mode"] = None
        zs["countdown_remaining"] = 0
        zs["trigger_reason"] = None
        zs["last_updated_at"] = datetime.now().isoformat()

        if is_duress:
            self._append_event(
                "critical",
                f"Désactivation sous contrainte ({z_name})",
                f"Alerte silencieuse déclenchée lors du désarmement de la zone {z_name}.",
                "Sécurité",
            )
            await self.async_send_push(
                f"ALERTE SILENCIEUSE — CONTRAINTE ({z_name})",
                f"Désactivation de la zone {z_name} effectuée avec le code sous contrainte.",
                critical=True,
                force=True,
                notification_uniquement=True,
            )
        else:
            if was_triggered:
                await self.async_execute_trigger_actions("trigger_cleared", f"Zone {z_name} désarmée", zone_id=zone_id, mode=prev_mode)
            await self.async_execute_trigger_actions("disarmed", f"Zone {z_name} désarmée par {actor}", zone_id=zone_id, mode=prev_mode)
            if matched_guest and bool(matched_guest.get("delete_after_first_disarm") or matched_guest.get("deleteAfterFirstDisarm")):
                gid = matched_guest.get("id")
                gname = matched_guest.get("name", "Invité")
                self.guest_users = [g for g in self.guest_users if g.get("id") != gid]
                self._append_event(
                    "info",
                    f"Code invité détruit après usage : {gname}",
                    "Code PIN à usage unique supprimé après le premier désarmement.",
                    "Sécurité & Accès",
                    "pin_auth",
                )

        # Si l'alarme Globale avait été déclenchée par cette zone, bascule vers une autre zone déclenchée ou efface le déclenchement
        if self.alarm_state == STATE_TRIGGERED and self.trigger_zone_id == zone_id:
            other_triggered = next(
                ((zid, s) for zid, s in self.zone_states.items() if s.get("alarm_state") == STATE_TRIGGERED),
                None,
            )
            if other_triggered:
                self.trigger_zone_id = other_triggered[0]
                self.trigger_zone_name = other_triggered[1].get("name") or self._zone_name(other_triggered[0])
                self.trigger_reason = other_triggered[1].get("trigger_reason")
            else:
                await self.async_silence_sirens(explicit=False, was_triggered=True)
                self._stop_alarm_recording()
                self.trigger_zone_id = None
                self.trigger_zone_name = None
                self.trigger_reason = None
                self.alarm_state = self.target_mode if self.target_mode in ARM_MODES else STATE_DISARMED
                await self.async_execute_trigger_actions("trigger_cleared", f"Fin d'alerte globale ({z_name} désarmée)", zone_id="global", mode=self.target_mode)
        elif self.alarm_state == STATE_PENDING and self.trigger_zone_id == zone_id:
            other_pending = next(
                ((zid, s) for zid, s in self.zone_states.items() if s.get("alarm_state") == STATE_PENDING),
                None,
            )
            if other_pending:
                self.trigger_zone_id = other_pending[0]
                self.trigger_zone_name = other_pending[1].get("name") or self._zone_name(other_pending[0])
                other_reason = other_pending[1].get("trigger_reason") or "Délai d'entrée"
                self.trigger_reason = f"[{self.trigger_zone_name}] {other_reason}"
                self._sync_global_countdown_from_zones()
            else:
                self.trigger_zone_id = None
                self.trigger_zone_name = None
                self.trigger_reason = None
                self.countdown_remaining = 0
                self.alarm_state = self.target_mode if self.target_mode in ARM_MODES else STATE_DISARMED

        if not is_duress:
            zone_actor = f"{actor} (zone {z_name})"
            self._append_event("info", f"Zone {z_name} désarmée", f"Zone {z_name} désarmée par {actor}.", actor)
            await self.async_announce_rule("disarmed", actor=zone_actor)
            push_msg = (
                self._render_announcement_rule("disarmed", actor=zone_actor)
                or f"Zone {z_name} désarmée par {actor}."
            )
            await self.async_send_push(f"Zone {z_name} désarmée", push_msg)
        self._reconcile_global_state_from_zones()
        self._notify_entities()
        await self._async_save()
        return True, "OK"

    async def async_disarm(
        self,
        code: str | None = None,
        actor: str | None = None,
        user_id: str | None = None,
    ) -> tuple[bool, str]:
        """Désarme la centrale, ou déclenche l'alerte silencieuse si code sous contrainte."""
        is_duress = False
        matched_guest: dict[str, Any] | None = None
        if actor is None:
            locked, remaining_sec = self._is_pin_locked(user_id)
            if locked:
                return False, f"Clavier PIN verrouillé temporairement ({remaining_sec} s restantes)."
            if self.is_duress_pin(code):
                is_duress = True
                actor = "Code PIN"
                self._reset_pin_failures(user_id)
            else:
                user = self.verify_pin(code)
                if user:
                    self._reset_pin_failures(user_id)
                    user["last_used_at"] = datetime.now().isoformat()
                    actor = str(user["name"])
                else:
                    matched_guest = self.find_guest_by_pin(code, purge_expired=False)
                    if not matched_guest:
                        self._purge_expired_guests()
                        _, fail_msg = await self._async_record_pin_failure("désarmement", user_id=user_id)
                        return False, fail_msg
                    if not self._is_guest_within_window(matched_guest):
                        cat_lbl = self._guest_category_label(str(matched_guest.get("category", "friend")))
                        msg = f"{matched_guest.get('name', 'Invité')} ({cat_lbl}) a tenté un désarmement hors de la période autorisée."
                        self._append_event("warning", "Code invité utilisé hors période", msg, "Clavier PIN (Invité)", "pin_auth")
                        await self.async_send_push_to_targets(
                            "Code invité utilisé hors période",
                            msg,
                            self.guest_alert_recipients,
                            force=True,
                            prefer_targets=True,
                        )
                        self._purge_expired_guests()
                        self._notify_entities()
                        await self._async_save()
                        return False, f"Code invité non autorisé en dehors de la période définie ({matched_guest.get('name', 'Invité')})."
                    self._purge_expired_guests()
                    self._reset_pin_failures(user_id)
                    matched_guest["last_used_at"] = datetime.now().isoformat()
                    cat_lbl = self._guest_category_label(str(matched_guest.get("category", "friend")))
                    actor = f"Invité {matched_guest.get('name', 'Invité')} ({cat_lbl})"

        was_triggered = self.alarm_state == STATE_TRIGGERED
        prev_mode = self.target_mode or (self.alarm_state if self.alarm_state in ARM_MODES else None)
        self._cancel_timer()
        self._cancel_all_zone_timers()
        if actor != "Géolocalisation auto":
            self._cancel_geo_rearm_timer()
            self._disarmed_by_geo = False
        self._recent_sensor_triggers.clear()
        self._zone_recent_triggers.clear()
        self.bypassed_sensors.clear()
        self.alarm_state = STATE_DISARMED
        self.target_mode = None
        self.trigger_reason = None
        self.trigger_zone_id = None
        self.trigger_zone_name = None
        self.last_auth_by = actor
        self._set_all_zones_state(STATE_DISARMED, None, 0, None)

        await self.async_silence_sirens(explicit=False, was_triggered=was_triggered)
        self._stop_alarm_recording()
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
                notification_uniquement=True,
            )
        else:
            self._append_event("info", "Alarme désarmée", f"Centrale désarmée par {actor}.", actor)
            await self.async_announce_rule("disarmed", actor=actor)
            push_msg = self._render_announcement_rule("disarmed", actor=actor) or f"Système désarmé par {actor}."
            await self.async_send_push("Alarme désarmée", push_msg)
            if was_triggered:
                await self.async_execute_trigger_actions("trigger_cleared", f"Alarme désarmée par {actor}", zone_id="global", mode=prev_mode)
            await self.async_execute_trigger_actions("disarmed", f"Désarmement par {actor}", zone_id="global", mode=prev_mode)
            if matched_guest and bool(matched_guest.get("delete_after_first_disarm") or matched_guest.get("deleteAfterFirstDisarm")):
                gid = matched_guest.get("id")
                gname = matched_guest.get("name", "Invité")
                self.guest_users = [g for g in self.guest_users if g.get("id") != gid]
                self._append_event(
                    "info",
                    f"Code invité détruit après usage : {gname}",
                    "Code PIN à usage unique supprimé après le premier désarmement.",
                    "Sécurité & Accès",
                    "pin_auth",
                )

        self._notify_entities()
        await self._async_save()
        return True, "OK"

    async def async_trigger(
        self,
        reason: str,
        sensor_name: str | None = None,
        is_24h: bool = False,
        category: str = CATEGORY_OPENING,
        zone_id: str | None = None,
        zone_name: str | None = None,
        mode: str | None = None,
        trigger_entity_id: str | None = None,
    ) -> None:
        """Déclenche l'alarme globale (et la zone d'origine si fournie sans impacter les autres zones)."""
        self._cancel_timer()
        resolved_z_id = zone_id if (zone_id and zone_id != "global") else None
        resolved_z_name = (zone_name or self._zone_name(resolved_z_id)) if resolved_z_id else None
        zone_target_mode: str | None = None
        if resolved_z_id:
            self._ensure_zone_states()
            self._cancel_zone_timer(resolved_z_id)
            zs = self.zone_states.get(resolved_z_id)
            if isinstance(zs, dict):
                raw_z_mode = zs.get("target_mode") or (
                    zs.get("alarm_state") if zs.get("alarm_state") in ARM_MODES else None
                )
                if raw_z_mode in ARM_MODES:
                    zone_target_mode = str(raw_z_mode)
                zs["alarm_state"] = STATE_TRIGGERED
                zs["countdown_remaining"] = 0
                zs["trigger_reason"] = reason
                zs["last_updated_at"] = datetime.now().isoformat()

        active_mode = mode or zone_target_mode or self.target_mode or MODE_AWAY
        self.alarm_state = STATE_TRIGGERED
        self.trigger_zone_id = resolved_z_id
        self.trigger_zone_name = resolved_z_name
        full_reason = f"[{resolved_z_name}] {reason}" if resolved_z_name and not reason.startswith("[") else reason
        self.trigger_reason = full_reason

        siren_policy = SIREN_ALL if is_24h else self.mode_configs.get(active_mode, {}).get("siren_policy", SIREN_ALL)
        await self._async_activate_sirens(siren_policy)
        await self._async_trigger_cameras(
            active_mode=active_mode,
            is_24h=is_24h,
            trigger_entity_id=trigger_entity_id,
        )

        self._append_event(
            "critical",
            f"ALARME DÉCLENCHÉE — {resolved_z_name}" if resolved_z_name else "ALARME DÉCLENCHÉE",
            full_reason,
            sensor_name or resolved_z_name or "Centrale",
        )

        rule_key = "intrusion"
        if category == CATEGORY_TAMPER:
            rule_key = "tamper"
        elif category == CATEGORY_TECHNICAL:
            rule_key = "technical"

        mode_label = self.mode_configs.get(active_mode, {}).get("label", active_mode)
        room_name = (
            (self._resolve_area_name(trigger_entity_id) if trigger_entity_id else "")
            or resolved_z_name
            or "Domicile"
        )
        await self.async_announce_rule(
            rule_key,
            sensor=sensor_name or full_reason,
            room=room_name,
            mode=mode_label,
            entity_id=trigger_entity_id,
        )
        push_msg = (
            self._render_announcement_rule(
                rule_key,
                sensor=sensor_name or full_reason,
                room=room_name,
                mode=mode_label,
                entity_id=trigger_entity_id,
            )
            or full_reason
        )
        await self.async_send_push(
            f"ALERTE CRITIQUE SENTINELLE ({resolved_z_name})" if resolved_z_name else "ALERTE CRITIQUE SENTINELLE",
            push_msg,
            critical=True,
        )
        await self.async_execute_trigger_actions(
            "triggered",
            full_reason,
            zone_id=resolved_z_id or "global",
            mode=active_mode,
        )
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

    def _schedule_resync_check(self) -> None:
        if self._unsub_resync_check is not None:
            self._unsub_resync_check()
            self._unsub_resync_check = None

        @callback
        def _on_resync_timeout(_now: Any) -> None:
            self.hass.async_create_task(self._async_flush_resync_open_sensors())

        self._unsub_resync_check = async_call_later(self.hass, 120, _on_resync_timeout)

    async def _async_flush_resync_open_sensors(self) -> None:
        self._unsub_resync_check = None
        sensors = sorted(self._resync_open_sensors)
        self._resync_open_sensors.clear()
        if not sensors:
            return
        if self.alarm_state not in (
            STATE_ARMED_HOME,
            STATE_ARMED_AWAY,
            STATE_ARMED_NIGHT,
            STATE_PARTIALLY_ARMED,
        ):
            return
        still_open: list[str] = []
        for eid in sensors:
            if eid in self.bypassed_sensors:
                continue
            state_obj = self.hass.states.get(eid)
            if state_obj is not None and str(state_obj.state).lower() in OPEN_STATES:
                still_open.append(eid)
        if not still_open:
            return
        names = ", ".join(self._friendly_name(eid) for eid in still_open)
        msg = f"Capteurs ouverts après reprise de communication : {names}"
        is_critical = self.alarm_state == STATE_ARMED_AWAY
        self._append_event(
            "warning",
            "Capteurs ouverts après reprise de communication",
            msg,
            "Centrale Sentinelle",
            "sensor_trigger",
        )
        await self.async_send_push(
            "Capteurs ouverts après reprise de communication",
            msg,
            critical=is_critical,
        )
        self._notify_entities()
        await self._async_save()

    @callback
    def _async_on_sensor_change(self, event: Event) -> None:
        entity_id = event.data.get("entity_id")
        old_state = event.data.get("old_state")
        new_state = event.data.get("new_state")
        if not entity_id or not new_state:
            return
        eid = str(entity_id)
        old_low = str(old_state.state).lower() if old_state is not None else ""
        state_low = str(new_state.state).lower()
        now_mono = time.monotonic()

        if state_low in ("unavailable", "unknown"):
            if old_low not in ("unavailable", "unknown"):
                cutoff = now_mono - 300.0
                self._offline_history = [(ts, s) for ts, s in self._offline_history if ts >= cutoff]
                self._offline_history.append((now_mono, eid))
                self._sensor_offline_at[eid] = now_mono
                self._sensor_mass_loss.discard(eid)
                nearby = {s for ts, s in self._offline_history if abs(now_mono - ts) <= 30.0}
                if len(nearby) >= 4:
                    for s in nearby:
                        if s in self._sensor_offline_at and (now_mono - self._sensor_offline_at[s]) <= 300.0:
                            self._sensor_mass_loss.add(s)
                self.hass.async_create_task(
                    self._async_handle_sensor_unavailable(eid, str(new_state.state))
                )
            else:
                self._notify_entities()
            return

        if state_low not in OPEN_STATES:
            if old_state is None or old_low in ("unavailable", "unknown"):
                if eid in self._pending_unavailable_sensors:
                    self._record_short_offline_diagnostic(eid, old_state, now_mono)
                self._sensor_offline_at.pop(eid, None)
                self._sensor_mass_loss.discard(eid)
                self._pending_unavailable_sensors.discard(eid)
            self._notify_entities()
            return

        category = self.sensor_categories.get(eid, CATEGORY_OPENING)
        was_missing_or_unavailable = old_state is None or old_low in ("unavailable", "unknown")
        if was_missing_or_unavailable:
            if eid in self._pending_unavailable_sensors:
                self._record_short_offline_diagnostic(eid, old_state, now_mono)
            self._pending_unavailable_sensors.discard(eid)
        if was_missing_or_unavailable and category not in (CATEGORY_TAMPER, CATEGORY_TECHNICAL):
            lost_at = self._sensor_offline_at.pop(eid, None)
            was_mass_loss = eid in self._sensor_mass_loss
            self._sensor_mass_loss.discard(eid)
            in_startup_grace = now_mono < self._startup_grace_until
            is_mass_recovery = (
                was_mass_loss
                and lost_at is not None
                and (now_mono - lost_at) <= 300.0
            )
            if in_startup_grace or is_mass_recovery:
                self._resync_open_sensors.add(eid)
                self._schedule_resync_check()
                self._notify_entities()
                return

        self.hass.async_create_task(self._async_handle_sensor_triggered(eid))

    def _sensor_effective_arm_state(self, entity_id: str) -> tuple[bool, str | None]:
        """Retourne (est_armé, mode_actif) d'après la zone du capteur, ou l'état global en repli."""
        armed_states = (
            STATE_ARMED_HOME,
            STATE_ARMED_AWAY,
            STATE_ARMED_NIGHT,
            STATE_PARTIALLY_ARMED,
            STATE_ARMING,
            STATE_PENDING,
            STATE_TRIGGERED,
        )
        zid = self._sensor_zone_id(entity_id)
        if zid:
            zs = self.zone_states.get(zid)
            if isinstance(zs, dict):
                z_state = str(zs.get("alarm_state") or STATE_DISARMED)
                if z_state in armed_states:
                    z_target = str(zs.get("target_mode") or "")
                    z_mode = (
                        z_target
                        if z_target in ARM_MODES
                        else (z_state if z_state in ARM_MODES else None)
                    )
                    if z_mode is None and self.target_mode in ARM_MODES:
                        z_mode = self.target_mode
                    return True, z_mode
                return False, None
        if self.alarm_state not in armed_states:
            return False, None
        g_mode = (
            self.target_mode
            if self.target_mode in ARM_MODES
            else (self.alarm_state if self.alarm_state in ARM_MODES else None)
        )
        return True, g_mode

    def _is_sensor_offline_critical(self, entity_id: str) -> bool:
        """Évalue la criticité d'un capteur hors ligne selon sa catégorie et le mode de sa zone."""
        category = self.sensor_categories.get(entity_id, CATEGORY_OPENING)
        if category in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
            return True
        is_armed, active_mode = self._sensor_effective_arm_state(entity_id)
        if not is_armed:
            return False
        if active_mode not in ARM_MODES:
            return True
        return self.get_sensor_behavior(entity_id, active_mode) != BEHAVIOR_OFF

    def _resolve_sensor_integration(self, entity_id: str) -> str:
        """Retourne l'intégration (platform) Home Assistant associée au capteur."""
        try:
            ent_reg = er.async_get(self.hass)
            ent = ent_reg.async_get(entity_id) if ent_reg is not None else None
            platform = str(getattr(ent, "platform", "") or "").strip() if ent is not None else ""
            if platform:
                return platform
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Résolution de l'intégration impossible pour %s : %s", entity_id, err)
        return ""

    def _is_ha_starting(self) -> bool:
        """Indique si Home Assistant est encore en démarrage ou dans la période de grâce."""
        if not getattr(self.hass, "is_running", True):
            return True
        return time.monotonic() < self._startup_grace_until

    def _record_short_offline_diagnostic(
        self, entity_id: str, old_state: Any, now_mono: float
    ) -> None:
        """Trace en diagnostic une coupure brève (< 60 s) sans alerte ni notification."""
        if self._is_ha_starting():
            return
        duration_sec: float | None = None
        old_lc = getattr(old_state, "last_changed", None) if old_state is not None else None
        if old_lc is not None:
            try:
                duration_sec = max(0.0, (dt_util.utcnow() - old_lc).total_seconds())
            except TypeError:
                duration_sec = None
        if duration_sec is None:
            lost_at = self._sensor_offline_at.get(entity_id)
            if lost_at is not None:
                duration_sec = max(0.0, now_mono - lost_at)
        sensor_name = self._friendly_name(entity_id)
        platform = self._resolve_sensor_integration(entity_id)
        label = f" ({platform})" if platform else ""
        dur_txt = f"{round(duration_sec)} s" if duration_sec is not None else "< 60 s"
        self._append_diagnostic(
            "info",
            f"Micro-coupure capteur — {sensor_name}",
            f"{sensor_name}{label} revenu en ligne après {dur_txt} (non signalé dans le journal principal, aucune notification).",
            platform or sensor_name,
            evt_type="sensor_offline_short",
        )

    def _schedule_unavailable_flush(self, delay_sec: float = 60.0) -> None:
        if self._unsub_unavailable_push is not None:
            return
        safe_delay = max(5.0, float(delay_sec))

        @callback
        def _schedule_flush(_now: Any) -> None:
            self.hass.async_create_task(self._async_flush_unavailable_push())

        self._unsub_unavailable_push = async_call_later(self.hass, safe_delay, _schedule_flush)

    async def _async_flush_unavailable_push(self) -> None:
        self._unsub_unavailable_push = None
        pending = sorted(self._pending_unavailable_sensors)
        self._pending_unavailable_sensors.clear()
        self._pending_unavailable_critical = False
        if not pending:
            return
        sensors: list[str] = []
        for eid in pending:
            if eid in self.bypassed_sensors:
                continue
            state_obj = self.hass.states.get(eid)
            state_low = str(state_obj.state).lower() if state_obj is not None else "unavailable"
            if state_low not in ("unavailable", "unknown"):
                continue
            sensors.append(eid)
        if not sensors:
            return

        # Aucun signalement pendant le démarrage de Home Assistant : on conserve
        # les capteurs toujours hors ligne pour les revérifier après la grâce.
        if self._is_ha_starting():
            self._pending_unavailable_sensors.update(sensors)
            self._pending_unavailable_critical = any(
                self._is_sensor_offline_critical(eid) for eid in sensors
            )
            if not getattr(self.hass, "is_running", True):
                delay = 60.0
            else:
                delay = max(5.0, min(90.0, self._startup_grace_until - time.monotonic()))
            self._schedule_unavailable_flush(delay)
            return

        # Chaque capteur doit être hors ligne depuis ~60 s ; les plus récents attendent.
        now = dt_util.utcnow()
        ages = {
            e: (now - st.last_changed).total_seconds()
            for e in sensors
            if (st := self.hass.states.get(e)) is not None and st.last_changed is not None
        }
        young = [e for e, age in ages.items() if age < 58]
        if young:
            self._pending_unavailable_sensors.update(young)
            self._schedule_unavailable_flush(60 - max(ages[e] for e in young))
            sensors = [e for e in sensors if e not in young]
            if not sensors:
                return

        is_global_armed = self.alarm_state in (
            STATE_ARMED_HOME,
            STATE_ARMED_AWAY,
            STATE_ARMED_NIGHT,
            STATE_PARTIALLY_ARMED,
            STATE_ARMING,
            STATE_PENDING,
            STATE_TRIGGERED,
        )
        count = len(sensors)
        jam_enabled = bool(self.logics.get("jamming_detection_enabled", True))
        raw_jam_count = self.logics.get("jamming_threshold_count")
        parsed_jam_count = 8 if raw_jam_count is None else int(raw_jam_count)
        jam_count_th = 0 if parsed_jam_count <= 0 else max(2, min(100, parsed_jam_count))
        jam_pct_th = max(0, min(100, int(self.logics.get("jamming_threshold_percent") or 0)))
        total_sensors = max(1, len(self.all_sensor_entities))
        offline_total = sum(
            1
            for eid in self.all_sensor_entities
            if eid not in self.bypassed_sensors
            and ((st := self.hass.states.get(eid)) is None or str(st.state).lower() in ("unavailable", "unknown"))
        )
        pct_offline = (offline_total / total_sensors) * 100.0
        jam_triggered = jam_enabled and (
            (jam_count_th > 0 and (count >= jam_count_th or offline_total >= jam_count_th))
            or (jam_pct_th > 0 and pct_offline >= jam_pct_th)
        )
        if jam_triggered:
            integrations = sorted(
                {plat for eid in sensors if (plat := self._resolve_sensor_integration(eid))}
            )
            int_info = f" Intégration(s) : {', '.join(integrations)}." if integrations else ""
            title = "Brouillage radio / perte massive détectée"
            msg = (
                f"Perte de communication massive : {count} nouveau(x) capteur(s) hors ligne "
                f"depuis au moins 60 s ({offline_total}/{total_sensors}, {pct_offline:.0f}% indisponibles).{int_info}"
            )
            self._append_event("critical", title, msg, "Supervision radio")
            await self.async_send_push(title, msg, critical=True, force=True)
            any_zone_armed = is_global_armed or any(
                self._sensor_effective_arm_state(eid)[0] for eid in sensors
            )
            if any_zone_armed and bool(self.logics.get("jamming_trigger_alarm_when_armed", False)):
                await self.async_trigger(
                    msg,
                    sensor_name="Supervision radio",
                    is_24h=True,
                    category=CATEGORY_TAMPER,
                )
            self._notify_entities()
            await self._async_save()
            return

        # Une seule alerte groupée par intégration lorsque plusieurs capteurs tombent ensemble.
        groups: dict[str, list[str]] = {}
        for eid in sensors:
            platform = self._resolve_sensor_integration(eid)
            groups.setdefault(platform, []).append(eid)

        for platform in sorted(groups.keys()):
            group_eids = groups[platform]
            group_critical = any(self._is_sensor_offline_critical(eid) for eid in group_eids)
            severity = "critical" if group_critical else "warning"
            label = f" ({platform})" if platform else ""
            if len(group_eids) == 1:
                sensor_name = self._friendly_name(group_eids[0])
                title = f"Capteur hors ligne — {sensor_name}"
                msg = (
                    f"{sensor_name}{label} est hors ligne depuis au moins 60 s "
                    "(perte de signal ou brouillage possible)."
                )
                source = sensor_name
            else:
                names = ", ".join(self._friendly_name(eid) for eid in group_eids)
                title = f"{len(group_eids)} capteurs hors ligne{label}"
                msg = f"Capteurs indisponibles depuis au moins 60 s{label} : {names}."
                source = platform or "Supervision capteurs"
            self._append_event(severity, title, msg, source, "sensor_trigger")
            if group_critical:
                await self.async_send_push(title, msg, critical=True)

        self._notify_entities()
        await self._async_save()

    async def _async_handle_sensor_unavailable(self, entity_id: str, _state_str: str) -> None:
        if entity_id in self.bypassed_sensors:
            self._notify_entities()
            return
        self._pending_unavailable_sensors.add(entity_id)
        if self._is_sensor_offline_critical(entity_id):
            self._pending_unavailable_critical = True
        # Ne journalise ni n'envoie de push immédiatement : attend ~60 s (et la fin du démarrage HA)
        # pour éviter le spam lors des micro-coupures et regrouper les capteurs d'une même intégration.
        self._schedule_unavailable_flush(60.0)
        self._notify_entities()

    @callback
    def _async_on_camera_change(self, event: Event) -> None:
        entity_id = str(event.data.get("entity_id") or "").strip()
        new_state = event.data.get("new_state")
        if entity_id and new_state is not None and self.alarm_state == STATE_TRIGGERED:
            state_str = str(getattr(new_state, "state", "") or "").lower()
            attrs = getattr(new_state, "attributes", None) or {}
            motion_active = state_str in OPEN_STATES or bool(attrs.get("motion_detected") or attrs.get("motion"))
            if motion_active:
                active_mode = self.target_mode or MODE_AWAY
                for cam_eid in self._find_cameras_for_motion_entity(entity_id):
                    if cam_eid not in self._recording_cameras and self._is_camera_allowed_for_mode(cam_eid, active_mode):
                        self.hass.async_create_task(self._async_start_camera_on_motion(cam_eid))
        self._notify_entities()

    @callback
    def _async_on_person_change(self, event: Event) -> None:
        entity_id = str(event.data.get("entity_id") or "")
        if entity_id and entity_id in self.simulated_persons:
            return
        self.hass.async_create_task(self._async_evaluate_geolocation())

    def _person_distance_meters(self, st: Any) -> int | None:
        if not st:
            return None
        eid = st.entity_id
        sim = self.simulated_persons.get(eid)
        if sim is not None:
            if sim == "home":
                return 10
            try:
                limit = int(self.logics.get("geo_reminder_distance_meters", 250))
            except (TypeError, ValueError):
                limit = 250
            return max(500, limit + 150)
        home_st = self.hass.states.get(self.home_zone)
        if not home_st:
            return None
        p_lat = (st.attributes or {}).get("latitude")
        p_lon = (st.attributes or {}).get("longitude")
        h_lat = (home_st.attributes or {}).get("latitude")
        h_lon = (home_st.attributes or {}).get("longitude")
        if None in (p_lat, p_lon, h_lat, h_lon):
            return None
        try:
            return round(_haversine_meters(float(p_lat), float(p_lon), float(h_lat), float(h_lon)))
        except (TypeError, ValueError):
            return None

    def _is_person_at_home(self, entity_id: str) -> bool:
        sim = self.simulated_persons.get(entity_id)
        if sim is not None:
            return sim == "home"
        st = self.hass.states.get(entity_id)
        if not st:
            return False
        if st.state.lower() == "home":
            return True
        dist = self._person_distance_meters(st)
        if dist is not None:
            try:
                limit = int(self.logics.get("geo_reminder_distance_meters", 250))
            except (TypeError, ValueError):
                limit = 250
            return dist <= limit
        return False

    async def _async_evaluate_geolocation(self) -> str:
        tracked = self.persons
        if not tracked:
            return "Aucune personne suivie (cochez au moins une personne dans Zones & Personnes)."
        departed: list[str] = []
        states_map: dict[str, bool] = {}
        for pid in tracked:
            is_away = not self._is_person_at_home(pid)
            prev_away = self._person_away_state.get(pid)
            self._person_away_state[pid] = is_away
            states_map[pid] = is_away
            if prev_away is False and is_away:
                departed.append(pid)

        if self.logics.get("geo_leave_notify_enabled") and self.alarm_state == STATE_DISARMED and departed:
            for pid in departed:
                pname = self._friendly_name(pid)
                msg = f"{pname} a quitté la zone alors que l'alarme n'est pas armée."
                self._append_event("warning", "Sortie de zone — Alarme désarmée", msg, "Logique Géolocalisation", "push_sent")
                await self.async_send_push("Sortie de zone — Alarme désarmée", msg, force=True)
            self._notify_entities()
            await self._async_save()

        any_home = any(not away for away in states_map.values())
        all_away = all(states_map.values())
        if not any_home and self._disarmed_by_geo:
            self._cancel_geo_rearm_timer()
            self._disarmed_by_geo = False

        if all_away:
            if not self.logics.get("geo_auto_arm_enabled"):
                return "Toutes les personnes suivies sont absentes, mais l'armement automatique géolocalisé est désactivé dans Paramètres → Logiques."
            if self.alarm_state in (STATE_PENDING, STATE_TRIGGERED):
                state_labels = {
                    STATE_PENDING: "Délai d'entrée",
                    STATE_TRIGGERED: "Déclenchée",
                }
                cur = state_labels.get(self.alarm_state, self.alarm_state)
                return f"Toutes les personnes suivies sont absentes, mais l'alarme est en état « {cur} » : la temporisation d'entrée ou l'alerte en cours n'est pas interrompue."
            if self.alarm_state == STATE_ARMED_AWAY:
                return "L'alarme est déjà armée en mode Absent."
            if self.alarm_state == STATE_ARMING and self.target_mode == MODE_AWAY:
                return f"Armement automatique en mode Absent déjà en cours (temporisation {self.countdown_remaining} s)."
            prev_state = self.alarm_state
            ok, reason = await self.async_arm(MODE_AWAY, actor="Géolocalisation auto", skip_tts=True)
            if not ok:
                msg = f"Toutes les personnes suivies sont absentes, mais l'armement automatique a échoué : {reason}"
                _LOGGER.warning("Sentinelle: %s", msg)
                self._append_event(
                    "warning",
                    "Armement géolocalisé impossible",
                    msg,
                    "Logique Géolocalisation",
                    "state_change",
                )
                await self.async_send_push("Armement géolocalisé impossible", msg, critical=False)
                self._notify_entities()
                await self._async_save()
                return msg
            if self.alarm_state == STATE_ARMING:
                if prev_state == STATE_ARMING:
                    return f"Armement automatique réorienté vers le mode Absent (temporisation {self.countdown_remaining} s)."
                return f"Armement automatique lancé en mode Absent (temporisation {self.countdown_remaining} s)."
            if prev_state in (STATE_ARMED_HOME, STATE_ARMED_NIGHT):
                return "Bascule automatique effectuée vers le mode Absent (toutes les personnes suivies sont absentes)."
            return "Alarme armée automatiquement en mode Absent."

        if (
            self.logics.get("geo_auto_disarm_enabled")
            and self.alarm_state == STATE_ARMED_AWAY
            and any_home
        ):
            await self.async_disarm(actor="Géolocalisation auto")
            self._disarmed_by_geo = True
            self._schedule_geo_rearm_home()
            return "Désarmement automatique effectué (personne détectée à domicile)."

        still_home = [self._friendly_name(pid) for pid, away in states_map.items() if not away]
        try:
            limit = int(self.logics.get("geo_reminder_distance_meters", 250))
        except (TypeError, ValueError):
            limit = 250
        return f"En attente : {', '.join(still_home)} encore présent(e)(s) dans le périmètre ({limit} m)."

    async def _async_handle_sensor_triggered(self, entity_id: str) -> None:
        category = self.sensor_categories.get(entity_id, CATEGORY_OPENING)
        sensor_name = self._friendly_name(entity_id)
        z_id = self._sensor_zone_id(entity_id)
        z_name = self._zone_name(z_id) if z_id else ""

        if category == CATEGORY_TECHNICAL:
            await self.async_trigger(
                f"Alerte technique 24h : {sensor_name}",
                sensor_name=sensor_name,
                is_24h=True,
                category=category,
                zone_id=z_id or None,
                zone_name=z_name or None,
                trigger_entity_id=entity_id,
            )
            return

        if category == CATEGORY_TAMPER:
            await self.async_trigger(
                f"Sabotage : {sensor_name}",
                sensor_name=sensor_name,
                is_24h=True,
                category=category,
                zone_id=z_id or None,
                zone_name=z_name or None,
                trigger_entity_id=entity_id,
            )
            return

        if entity_id in self.bypassed_sensors:
            return

        # Si l'alarme est déjà déclenchée et que ce capteur est lié au mouvement d'une caméra, démarrer son enregistrement
        if self.alarm_state == STATE_TRIGGERED:
            active_mode = self.target_mode or MODE_AWAY
            for cam_eid in self._find_cameras_for_motion_entity(entity_id):
                if cam_eid not in self._recording_cameras and self._is_camera_allowed_for_mode(cam_eid, active_mode):
                    await self._async_start_camera_on_motion(cam_eid)

        self._ensure_zone_states()
        zone_state_obj = self.zone_states.get(z_id) if z_id else None
        if zone_state_obj is not None:
            active_state = str(zone_state_obj.get("alarm_state") or STATE_DISARMED)
        else:
            active_state = self.alarm_state

        if active_state not in (
            STATE_ARMED_HOME,
            STATE_ARMED_AWAY,
            STATE_ARMED_NIGHT,
            STATE_PARTIALLY_ARMED,
        ):
            self._notify_entities()
            return

        mode = (
            self.target_mode
            if active_state == STATE_PARTIALLY_ARMED and self.target_mode in ARM_MODES
            else (MODE_AWAY if active_state == STATE_PARTIALLY_ARMED else active_state)
        )
        behavior = self.get_sensor_behavior(entity_id, mode)
        if behavior == BEHAVIOR_OFF:
            return

        # Logique de confirmation d'intrusion (>= 2 capteurs distincts sous X secondes)
        if self.logics.get("intrusion_confirmation_enabled"):
            now = datetime.now()
            window_sec = max(5, int(self.logics.get("intrusion_confirmation_delay_sec", 30)))
            bucket = self._zone_recent_triggers.setdefault(z_id, {}) if z_id else self._recent_sensor_triggers
            bucket = {
                eid: ts
                for eid, ts in bucket.items()
                if (now - ts).total_seconds() <= window_sec
            }
            bucket[entity_id] = now
            if z_id:
                self._zone_recent_triggers[z_id] = bucket
            else:
                self._recent_sensor_triggers = bucket
            if len(bucket) < 2:
                scope_lbl = f" ({z_name})" if z_name else ""
                self._append_event(
                    "warning",
                    f"Pré-alerte{scope_lbl} (confirmation requise)",
                    f"1er capteur activé ({sensor_name}). En attente d'un 2e capteur sous {window_sec}s.",
                    sensor_name,
                )
                self._notify_entities()
                await self._async_save()
                return

        if behavior == BEHAVIOR_INSTANT:
            await self.async_trigger(
                f"Intrusion immédiate ({sensor_name})",
                sensor_name=sensor_name,
                category=category,
                zone_id=z_id or None,
                zone_name=z_name or None,
                mode=mode,
                trigger_entity_id=entity_id,
            )
            return

        entry_delay = int(self.mode_configs.get(mode, {}).get("entry_delay", 15))
        if entry_delay <= 0:
            await self.async_trigger(
                f"Intrusion ({sensor_name})",
                sensor_name=sensor_name,
                category=category,
                zone_id=z_id or None,
                zone_name=z_name or None,
                mode=mode,
                trigger_entity_id=entity_id,
            )
            return

        if zone_state_obj is not None:
            if zone_state_obj.get("alarm_state") != STATE_PENDING:
                zone_state_obj["alarm_state"] = STATE_PENDING
                zone_state_obj["trigger_reason"] = f"Délai d'entrée : {sensor_name}"
                zone_state_obj["last_updated_at"] = datetime.now().isoformat()
                if self.alarm_state != STATE_TRIGGERED:
                    self.alarm_state = STATE_PENDING
                    self.trigger_zone_id = z_id
                    self.trigger_zone_name = z_name
                    self.trigger_reason = f"[{z_name}] Délai d'entrée : {sensor_name}"
                self._append_event("warning", f"Temporisation d'entrée ({z_name})", f"Détection sur {sensor_name} ({entry_delay}s).", sensor_name)
                entry_room = self._resolve_area_name(entity_id) or z_name or "Domicile"
                mode_label = self.mode_configs.get(mode, {}).get("label", mode)
                await self.async_announce_rule(
                    "entry_delay",
                    sensor=sensor_name,
                    delay=entry_delay,
                    room=entry_room,
                    mode=mode_label,
                    entity_id=entity_id,
                )
                push_msg = (
                    self._render_announcement_rule(
                        "entry_delay",
                        sensor=sensor_name,
                        delay=entry_delay,
                        room=entry_room,
                        mode=mode_label,
                        entity_id=entity_id,
                    )
                    or f"{sensor_name} ({z_name}) activé. Désarmez sous {entry_delay}s."
                )
                await self.async_send_push(f"Temporisation d'entrée — {z_name}", push_msg)
                await self.async_execute_trigger_actions("entry_delay", f"Délai d'entrée ({sensor_name})", zone_id=z_id, mode=mode)

                async def _on_zone_entry_expired() -> None:
                    await self.async_trigger(
                        f"Délai d'entrée expiré ({sensor_name})",
                        sensor_name=sensor_name,
                        category=category,
                        zone_id=z_id,
                        zone_name=z_name,
                        mode=mode,
                        trigger_entity_id=entity_id,
                    )

                self._start_zone_countdown(z_id, entry_delay, _on_zone_entry_expired)
                self._notify_entities()
                await self._async_save()
            return

        if self.alarm_state != STATE_PENDING:
            self.alarm_state = STATE_PENDING
            self.trigger_reason = f"Délai d'entrée : {sensor_name}"
            self._append_event("warning", "Temporisation d'entrée", f"Détection sur {sensor_name} ({entry_delay}s).", sensor_name)
            entry_room = self._resolve_area_name(entity_id) or "Domicile"
            mode_label = self.mode_configs.get(mode, {}).get("label", mode)
            await self.async_announce_rule(
                "entry_delay",
                sensor=sensor_name,
                delay=entry_delay,
                room=entry_room,
                mode=mode_label,
                entity_id=entity_id,
            )
            push_msg = (
                self._render_announcement_rule(
                    "entry_delay",
                    sensor=sensor_name,
                    delay=entry_delay,
                    room=entry_room,
                    mode=mode_label,
                    entity_id=entity_id,
                )
                or f"{sensor_name} activé. Désarmez sous {entry_delay}s."
            )
            await self.async_send_push("Temporisation d'entrée", push_msg)
            await self.async_execute_trigger_actions("entry_delay", f"Délai d'entrée ({sensor_name})", zone_id="global", mode=mode)

            async def _on_entry_expired() -> None:
                await self.async_trigger(
                    f"Délai d'entrée expiré ({sensor_name})",
                    sensor_name=sensor_name,
                    category=category,
                    mode=mode,
                    trigger_entity_id=entity_id,
                )

            self._start_countdown(entry_delay, _on_entry_expired)
            self._notify_entities()
            await self._async_save()

    @callback
    def _async_on_tag_scanned(self, event: Event) -> None:
        tag_id = str(event.data.get("tag_id", "")).strip().upper()
        if not tag_id:
            return
        raw_mode = str(event.data.get("target_mode") or event.data.get("mode") or "").strip()
        target_mode = raw_mode if raw_mode in ARM_MODES else None
        self.hass.async_create_task(self.async_handle_rfid_scan(tag_id, target_mode))

    async def async_handle_rfid_scan(self, tag_uid: str, target_mode: str | None = None) -> tuple[bool, str]:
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

        badge["scan_count"] = int(badge.get("scan_count", 0)) + 1
        badge["last_scanned_at"] = datetime.now().isoformat()
        actor = f"Badge RFID {badge.get('user_name') or badge.get('label') or cleaned}"
        if self.alarm_state == STATE_DISARMED:
            badge_mode = str(badge.get("target_mode") or badge.get("targetMode") or "").strip()
            effective_mode = (
                target_mode
                if target_mode in ARM_MODES
                else (badge_mode if badge_mode in ARM_MODES else MODE_AWAY)
            )
            return await self.async_arm(effective_mode, actor=actor)
        return await self.async_disarm(actor=actor)

    async def async_set_sensor_mode_rule(self, entity_id: str, mode: str, behavior: str) -> None:
        if mode not in ARM_MODES or behavior not in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
            return
        cat = self.sensor_categories.get(entity_id, CATEGORY_OPENING)
        if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
            return
        if behavior == self._get_category_default_behavior(cat, mode):
            existing = self.sensor_rules.get(entity_id)
            if isinstance(existing, dict):
                existing.pop(mode, None)
                if not existing:
                    self.sensor_rules.pop(entity_id, None)
        else:
            self.sensor_rules.setdefault(entity_id, {})[mode] = behavior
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
        raw_defaults = patch.get("category_defaults")
        if isinstance(raw_defaults, dict):
            merged_defaults = dict(cfg.get("category_defaults", {}))
            defaults_changed = False
            for cat, beh in raw_defaults.items():
                if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                    continue
                if (
                    beh in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT)
                    and merged_defaults.get(cat) != beh
                ):
                    merged_defaults[cat] = beh
                    defaults_changed = True
            cfg["category_defaults"] = merged_defaults
            if defaults_changed:
                self._prune_redundant_sensor_rules()
        self._append_event("info", "Mode mis à jour", f"Configuration du mode {cfg.get('label', mode)} enregistrée.", "Configuration")
        self._notify_entities()
        await self._async_save()

    def _normalize_schedules(self, raw_schedules: Any) -> dict[str, list[dict[str, Any]]]:
        """Normalise les planifications en listes par mode (compatible avec l'ancien format objet unique)."""
        defaults = deepcopy(DEFAULT_LOGICS["schedules"])
        if not isinstance(raw_schedules, dict):
            return defaults
        normalized: dict[str, list[dict[str, Any]]] = {}
        for mode_key in ARM_MODES:
            incoming = raw_schedules.get(mode_key)
            if isinstance(incoming, list):
                items = incoming
            elif isinstance(incoming, dict):
                items = [incoming]
            else:
                normalized[mode_key] = defaults.get(mode_key, [])
                continue
            cleaned: list[dict[str, Any]] = []
            for idx, entry in enumerate(items):
                if not isinstance(entry, dict):
                    continue
                arm_time = str(entry.get("armTime") or "22:00")
                disarm_time = str(entry.get("disarmTime") or "07:00")
                if len(arm_time) != 5 or arm_time[2] != ":":
                    arm_time = "22:00"
                if len(disarm_time) != 5 or disarm_time[2] != ":":
                    disarm_time = "07:00"
                raw_days = entry.get("days")
                if isinstance(raw_days, list):
                    days = [int(d) for d in raw_days if isinstance(d, (int, float)) and 0 <= int(d) <= 6]
                else:
                    days = [1, 2, 3, 4, 5, 6, 0]
                rule_id = str(entry.get("id") or f"sched_{mode_key}_{idx + 1}")
                cleaned.append(
                    {
                        "id": rule_id,
                        "enabled": bool(entry.get("enabled", False)),
                        "armTime": arm_time,
                        "disarmTime": disarm_time,
                        "days": days,
                    }
                )
            normalized[mode_key] = cleaned
        return normalized

    async def _async_evaluate_schedules(self, now: datetime | None = None) -> None:
        """Évalue et exécute les plages de planification actives pour chaque mode."""
        mode_priority = {
            STATE_DISARMED: 0,
            MODE_HOME: 1,
            MODE_NIGHT: 2,
            MODE_AWAY: 3,
        }
        current = now or datetime.now()
        # Conversion Python weekday (0=Lun..6=Dim) vers JS getDay (0=Dim, 1=Lun..6=Sam)
        js_day = (current.weekday() + 1) % 7
        prev_js_day = (js_day + 6) % 7
        hhmm = current.strftime("%H:%M")
        day_key = current.strftime("%Y-%m-%d")
        schedules = self._normalize_schedules(self.logics.get("schedules"))

        for mode_key in ARM_MODES:
            label = self.mode_configs.get(mode_key, {}).get("label", mode_key)
            for idx, rule in enumerate(schedules.get(mode_key, [])):
                if not rule.get("enabled"):
                    continue
                days = rule.get("days", [])
                arm_time = str(rule.get("armTime") or "")
                disarm_time = str(rule.get("disarmTime") or "")
                rule_id = str(rule.get("id") or f"{mode_key}_{idx}")

                if arm_time == hhmm and js_day in days:
                    dedup_key = f"{day_key}:{mode_key}:{rule_id}:arm:{hhmm}"
                    if dedup_key not in self._last_schedule_fired:
                        self._last_schedule_fired.add(dedup_key)
                        cur_prio = mode_priority.get(self.alarm_state)
                        target_prio = mode_priority.get(mode_key, 0)
                        # Ne jamais rétrograder un mode plus protecteur (ex: Absent -> Présent) ni interrompre arming/pending/triggered
                        if cur_prio is not None and target_prio > cur_prio:
                            ok, msg = await self.async_arm(mode_key, actor=f"Planification ({label})")
                            if not ok:
                                self._append_event(
                                    "warning",
                                    f"Échec armement planifié ({label})",
                                    msg,
                                    "Planification",
                                    "sensor_trigger",
                                )
                                await self.async_send_push(
                                    f"Échec armement planifié — {label}",
                                    f"Armement automatique en mode {label} impossible : {msg}",
                                    critical=True,
                                )
                                self._notify_entities()
                                await self._async_save()

                # Si la plage traverse minuit (ex: 23:00 -> 06:30), le désarmement dépend du jour de départ (veille)
                disarm_day = prev_js_day if disarm_time < arm_time else js_day
                if disarm_time == hhmm and disarm_day in days:
                    dedup_key = f"{day_key}:{mode_key}:{rule_id}:disarm:{hhmm}"
                    if dedup_key not in self._last_schedule_fired:
                        self._last_schedule_fired.add(dedup_key)
                        if self.alarm_state == mode_key:
                            await self.async_disarm(actor=f"Planification ({label})")

        if len(self._last_schedule_fired) > 200:
            self._last_schedule_fired = {k for k in self._last_schedule_fired if k.startswith(day_key)}

    def _normalize_trigger_actions(self, raw_actions: Any) -> list[dict[str, Any]]:
        valid_events = (
            "armed",
            "disarmed",
            "triggered",
            "trigger_cleared",
            "arm_failed",
            "exit_delay",
            "entry_delay",
        )
        if not isinstance(raw_actions, list):
            return []
        result: list[dict[str, Any]] = []
        seen: set[tuple[str, str, tuple[str, ...], tuple[str, ...]]] = set()
        for idx, item in enumerate(raw_actions[:100]):
            if not isinstance(item, dict):
                continue
            eid = str(item.get("entity_id") or item.get("entityId") or "").strip().lower()
            if not eid or (not eid.startswith("automation.") and not eid.startswith("script.")):
                continue
            if any(ch in eid for ch in (" ", ";", '"', "'", "\r", "\n", "\x00")):
                continue
            raw_event = str(item.get("event") or "triggered").strip()
            event = raw_event if raw_event in valid_events else "triggered"
            raw_zones = item.get("zone_ids") if "zone_ids" in item else item.get("zoneIds")
            zone_ids = (
                sorted({str(z).strip() for z in raw_zones if str(z).strip()})
                if isinstance(raw_zones, list)
                else []
            )
            raw_modes = item.get("modes")
            modes = (
                sorted({str(m).strip() for m in raw_modes if str(m).strip() in ARM_MODES})
                if isinstance(raw_modes, list)
                else []
            )
            dedup_key = (event, eid, tuple(zone_ids), tuple(modes))
            if dedup_key in seen:
                continue
            seen.add(dedup_key)
            act_type = "automation" if eid.startswith("automation.") else "script"
            name = str(item.get("name") or self._friendly_name(eid) or eid).strip()
            aid = str(item.get("id") or f"act_{idx}_{uuid.uuid4().hex[:6]}").strip()
            result.append(
                {
                    "id": aid,
                    "event": event,
                    "zone_ids": zone_ids,
                    "modes": modes,
                    "entity_id": eid,
                    "name": name,
                    "type": act_type,
                    "enabled": bool(item.get("enabled", True)),
                }
            )
        return result

    async def _async_call_single_trigger_action(self, eid: str, blocking: bool = False) -> tuple[bool, str]:
        eid_clean = str(eid or "").strip().lower()
        if eid_clean.startswith("automation."):
            if not self.hass.states.get(eid_clean):
                return False, f"Automatisation introuvable : {eid_clean}."
            try:
                await self.hass.services.async_call(
                    "automation",
                    "trigger",
                    {"entity_id": eid_clean, "skip_condition": True},
                    blocking=blocking,
                )
                return True, f"Automatisation exécutée : {self._friendly_name(eid_clean)}."
            except Exception as err:  # noqa: BLE001
                return False, f"Échec automatisation {eid_clean} : {err}"
        if eid_clean.startswith("script."):
            script_name = eid_clean.split(".", 1)[1]
            try:
                await self.hass.services.async_call(
                    "script",
                    "turn_on",
                    {"entity_id": eid_clean},
                    blocking=blocking,
                )
                return True, f"Script exécuté : {self._friendly_name(eid_clean)} ({script_name})."
            except Exception as err:  # noqa: BLE001
                return False, f"Échec script {eid_clean} : {err}"
        return False, "L’entité doit commencer par automation. ou script."

    async def async_execute_trigger_actions(
        self,
        event: str,
        reason: str = "",
        zone_id: str | None = None,
        mode: str | None = None,
    ) -> None:
        actions = self.logics.get("trigger_actions") or []
        matching: list[dict[str, Any]] = []
        for a in actions:
            if not isinstance(a, dict) or not a.get("enabled", True):
                continue
            if str(a.get("event") or "triggered") != event:
                continue
            z_filter = a.get("zone_ids") or []
            if z_filter:
                effective_zone = zone_id or "global"
                if effective_zone not in z_filter and not (effective_zone != "global" and "global" in z_filter):
                    continue
            m_filter = a.get("modes") or []
            if m_filter and mode not in m_filter:
                continue
            matching.append(a)
        if not matching:
            return
        executed: list[str] = []
        failed: list[str] = []
        for act in matching:
            eid = str(act.get("entity_id") or "")
            label = str(act.get("name") or eid)
            ok, err_msg = await self._async_call_single_trigger_action(eid, blocking=False)
            if ok:
                executed.append(label)
            else:
                failed.append(err_msg)
                _LOGGER.warning("Action Sentinelle échouée (%s / %s) : %s", event, eid, err_msg)
        if executed:
            z_lbl = f" · zone {self._zone_name(zone_id)}" if zone_id and zone_id != "global" else ""
            self._append_event(
                "info",
                f"Actions exécutées ({event})",
                f"{', '.join(executed)}{z_lbl}{f' · {reason}' if reason else ''}.",
                "Logiques",
            )
        if failed:
            self._append_event(
                "warning",
                f"Échec action ({event})",
                " · ".join(failed),
                "Logiques",
            )

    async def async_set_logics(self, patch: dict[str, Any]) -> None:
        geo_changed = False
        power_changed = False
        for key in DEFAULT_LOGICS:
            if key in patch and patch[key] is not None:
                if key == "schedules":
                    self.logics[key] = self._normalize_schedules(patch[key])
                elif key == "trigger_actions":
                    self.logics[key] = self._normalize_trigger_actions(patch[key])
                elif key == "jamming_threshold_count":
                    raw_cnt = int(patch[key])
                    self.logics[key] = 0 if raw_cnt <= 0 else max(2, min(100, raw_cnt))
                elif key == "jamming_threshold_percent":
                    self.logics[key] = max(0, min(100, int(patch[key])))
                else:
                    self.logics[key] = patch[key]
                    if key.startswith("geo_"):
                        geo_changed = True
                    if key.startswith("power_monitor_"):
                        power_changed = True
        self._append_event("info", "Logiques mises à jour", "Paramètres comportement/géolocalisation/planification/actions/résilience enregistrés.", "Configuration")
        if power_changed:
            self._refresh_power_status_snapshot()
            self._register_ha_listeners()
        if geo_changed:
            await self._async_evaluate_geolocation()
        self._notify_entities()
        await self._async_save()

    async def async_set_push_enabled(self, enabled: bool) -> None:
        self.push_enabled = bool(enabled)
        self._notify_entities()
        await self._async_save()

    def _is_siren_state_active(self, st: Any) -> bool:
        return bool(st and str(st.state).lower() in ("on", "active", "playing", "triggered"))

    def _cancel_siren_timer(self, entity_id: str) -> None:
        unsub = self._siren_stop_unsubs.pop(entity_id, None)
        if unsub:
            unsub()

    def _cancel_all_siren_timers(self) -> None:
        for unsub in list(self._siren_stop_unsubs.values()):
            unsub()
        self._siren_stop_unsubs.clear()
        if self._silent_trigger_stop_unsub is not None:
            self._silent_trigger_stop_unsub()
            self._silent_trigger_stop_unsub = None

    def _get_all_siren_entities(self) -> list[str]:
        entities: list[str] = []
        seen: set[str] = set()
        for eid in self.interior_sirens + self.exterior_sirens:
            if eid and eid not in seen:
                entities.append(eid)
                seen.add(eid)
        if self.custom_sirens:
            for item in self.custom_sirens:
                eid = str(item.get("entity_id") or "").strip()
                if eid and eid not in seen:
                    entities.append(eid)
                    seen.add(eid)
        for eid in list(self._siren_stop_unsubs.keys()):
            if eid and eid not in seen:
                entities.append(eid)
                seen.add(eid)
        return entities

    async def _async_call_siren_service(self, entity_id: str, turn_on: bool) -> bool:
        if not entity_id:
            return False
        service = "turn_on" if turn_on else "turn_off"
        domain = entity_id.split(".")[0] if "." in entity_id else "homeassistant"
        candidates: list[str] = []
        if domain in ("siren", "switch", "light", "media_player"):
            candidates.append(domain)
        if "homeassistant" not in candidates:
            candidates.append("homeassistant")
        for srv_domain in candidates:
            if self.hass.services.has_service(srv_domain, service):
                try:
                    await self.hass.services.async_call(
                        srv_domain, service, {"entity_id": entity_id}, blocking=False
                    )
                    return True
                except Exception as err:  # noqa: BLE001
                    _LOGGER.warning("Échec %s.%s pour %s : %s", srv_domain, service, entity_id, err)
        return False

    def _default_trigger_timeout_sec(self) -> int:
        durations = []
        for raw in (self.siren_durations or {}).values():
            try:
                durations.append(max(10, min(1800, int(raw))))
            except (TypeError, ValueError):
                continue
        return max(durations) if durations else 180

    def _cancel_silent_trigger_timer(self) -> None:
        if self._silent_trigger_stop_unsub is not None:
            self._silent_trigger_stop_unsub()
            self._silent_trigger_stop_unsub = None

    async def _async_handle_trigger_timeout(self, duration: int, silent: bool = False) -> None:
        if self.alarm_state != STATE_TRIGGERED:
            return
        if bool(self.logics.get("disarm_after_trigger", False)):
            actor = "Auto (fin alerte silencieuse)" if silent else "Auto (fin sirène)"
            reason_prefix = (
                f"Fin de l'alerte silencieuse ({duration}s)"
                if silent
                else f"Fin du temps de fonctionnement des sirènes ({duration}s)"
            )
            triggered_zone_ids = [
                zid
                for zid, zs in self.zone_states.items()
                if isinstance(zs, dict) and zs.get("alarm_state") == STATE_TRIGGERED
            ]
            if triggered_zone_ids:
                zone_names = ", ".join(self._zone_name(zid) for zid in triggered_zone_ids)
                self._append_event(
                    "info",
                    "Zone(s) déclenchée(s) désarmée(s) automatiquement",
                    f"{reason_prefix} — désactivation après déclenchement limitée aux zones déclenchées ({zone_names}).",
                    "Logiques",
                    "state_change",
                )
                for zid in triggered_zone_ids:
                    await self.async_disarm_zone(zid, actor=actor)
                # Filet de sécurité si trigger_zone_id ne pointait vers aucune des zones désarmées.
                if self.alarm_state == STATE_TRIGGERED and not any(
                    isinstance(zs, dict) and zs.get("alarm_state") == STATE_TRIGGERED
                    for zs in self.zone_states.values()
                ):
                    await self.async_silence_sirens(explicit=False, was_triggered=True)
                    self._stop_alarm_recording()
                    self.trigger_zone_id = None
                    self.trigger_zone_name = None
                    self.trigger_reason = None
                    self.alarm_state = self.target_mode if self.target_mode in ARM_MODES else STATE_DISARMED
                    await self.async_execute_trigger_actions(
                        "trigger_cleared",
                        f"Fin d'alerte automatique ({zone_names})",
                        zone_id="global",
                        mode=self.target_mode,
                    )
                    self._reconcile_global_state_from_zones()
                    self._notify_entities()
                    await self._async_save()
                return

            self._append_event(
                "info",
                "Alarme désactivée automatiquement",
                f"{reason_prefix} — désactivation après déclenchement activée.",
                "Logiques",
                "state_change",
            )
            await self.async_disarm(actor=actor)
            return

        prev_z = self.trigger_zone_id or "global"
        prev_m = self.target_mode
        await self.async_execute_trigger_actions(
            "trigger_cleared",
            f"Fin du temps de déclenchement ({duration}s)",
            zone_id=prev_z,
            mode=prev_m,
        )
        self._notify_entities()
        await self._async_save()

    def _schedule_silent_trigger_auto_stop(self, duration: int) -> None:
        self._cancel_silent_trigger_timer()
        safe_duration = max(10, min(1800, int(duration or 180)))

        async def _silent_auto_stop(_now: Any) -> None:
            self._silent_trigger_stop_unsub = None
            if not self._active_sirens and not self._siren_stop_unsubs and self.alarm_state == STATE_TRIGGERED:
                await self._async_handle_trigger_timeout(safe_duration, silent=True)

        self._silent_trigger_stop_unsub = async_call_later(
            self.hass, timedelta(seconds=safe_duration), _silent_auto_stop
        )

    def _schedule_siren_auto_stop(self, entity_id: str) -> None:
        self._cancel_silent_trigger_timer()
        self._cancel_siren_timer(entity_id)
        duration = max(10, min(1800, int(self.siren_durations.get(entity_id, 180) or 180)))

        async def _auto_stop(_now: Any) -> None:
            self._siren_stop_unsubs.pop(entity_id, None)
            self._active_sirens.discard(entity_id)
            await self._async_call_siren_service(entity_id, False)
            name = self._friendly_name(entity_id)
            self._append_event(
                "info",
                f"{name} arrêtée automatiquement",
                f"Temps de fonctionnement écoulé ({duration}s).",
                entity_id,
                "siren",
            )
            if not self._active_sirens and not self._siren_stop_unsubs and self.alarm_state == STATE_TRIGGERED:
                await self._async_handle_trigger_timeout(duration, silent=False)
                return
            self._notify_entities()
            await self._async_save()

        self._siren_stop_unsubs[entity_id] = async_call_later(
            self.hass, timedelta(seconds=duration), _auto_stop
        )

    async def _async_activate_sirens(self, policy: str) -> None:
        if policy == SIREN_SILENT:
            if bool(self.logics.get("disarm_after_trigger", False)) and not self._siren_stop_unsubs:
                self._schedule_silent_trigger_auto_stop(self._default_trigger_timeout_sec())
            return
        targets = list(self.interior_sirens)
        if policy == SIREN_ALL:
            targets.extend(self.exterior_sirens)

        if not targets:
            if bool(self.logics.get("disarm_after_trigger", False)) and not self._siren_stop_unsubs:
                self._schedule_silent_trigger_auto_stop(self._default_trigger_timeout_sec())
            return

        for entity_id in targets:
            await self._async_call_siren_service(entity_id, True)
            self._active_sirens.add(entity_id)
            self._schedule_siren_auto_stop(entity_id)

    async def async_silence_sirens(self, explicit: bool = False, was_triggered: bool = False) -> None:
        timer_entities = set(self._siren_stop_unsubs.keys())
        self._cancel_all_siren_timers()
        all_sirens = self._get_all_siren_entities()

        targets: list[str] = []
        for entity_id in all_sirens:
            tracked = (entity_id in self._active_sirens) or (entity_id in timer_entities)
            state_active = False
            if was_triggered:
                st = self.hass.states.get(entity_id)
                state_active = self._is_siren_state_active(st)
            if tracked or explicit or state_active:
                targets.append(entity_id)

        silenced: list[str] = []
        for entity_id in targets:
            self._active_sirens.discard(entity_id)
            if await self._async_call_siren_service(entity_id, False):
                silenced.append(entity_id)

        if silenced:
            self._append_event(
                "info",
                "Sirènes arrêtées",
                "Toutes les sirènes actives ont été coupées." if explicit else "Extinction des sirènes actives.",
                "Utilisateur" if explicit else "Centrale HA",
                "siren",
            )
            self._notify_entities()

    def _scan_storage_folders_sync(self) -> list[str]:
        """Scanne les répertoires locaux Home Assistant disponibles (exécuté hors boucle d'évènements)."""
        candidates = [
            "/media/sentinelle",
            "/media",
            "/share/sentinelle",
            "/share",
            "/backup",
        ]
        found: list[str] = list(candidates)
        for root in ("/media", "/share"):
            if os.path.isdir(root):
                try:
                    for entry in sorted(os.listdir(root)):
                        if entry.startswith("."):
                            continue
                        full = os.path.join(root, entry)
                        if os.path.isdir(full) and full not in found:
                            found.append(full)
                        if len(found) >= 50:
                            return found
                except OSError:
                    continue
        return found

    async def async_refresh_available_storage_folders(self) -> list[str]:
        self._available_storage_folders = await self.hass.async_add_executor_job(
            self._scan_storage_folders_sync
        )
        return list(self._available_storage_folders)

    def _has_any_storage_enabled(self) -> bool:
        return bool(
            self.storage_config.get("local", {}).get("enabled")
            or self.storage_config.get("webdav", {}).get("enabled")
            or self.storage_config.get("ftp", {}).get("enabled")
            or self.storage_config.get("samba", {}).get("enabled")
        )

    @staticmethod
    def _is_forbidden_www_path(raw_folder: str) -> bool:
        folder = str(raw_folder or "").strip()
        if not folder:
            return False
        if not folder.startswith("/"):
            folder = f"/media/{folder.lstrip('/')}"
        normalized = os.path.normpath(folder)
        return normalized == "/config/www" or normalized.startswith("/config/www/")

    @staticmethod
    def _sanitize_local_folder(raw_folder: str) -> str:
        folder = str(raw_folder or "/media/sentinelle").strip()
        if not folder or ".." in folder.split("/"):
            return "/media/sentinelle"
        if not folder.startswith("/"):
            folder = f"/media/{folder.lstrip('/')}"
        normalized = os.path.normpath(folder)
        if normalized == "/config/www" or normalized.startswith("/config/www/"):
            return "/media/sentinelle"
        return normalized

    @staticmethod
    def _migrate_forbidden_www_files_sync(old_folder: str, new_folder: str) -> int:
        old_raw = str(old_folder or "").strip()
        if not old_raw:
            return 0
        if not old_raw.startswith("/"):
            old_raw = f"/media/{old_raw.lstrip('/')}"
        old_norm = os.path.normpath(old_raw)
        if not (old_norm == "/config/www" or old_norm.startswith("/config/www/")):
            return 0
        if not os.path.isdir(old_norm):
            return 0
        moved = 0
        try:
            entries = os.listdir(old_norm)
        except OSError as err:
            _LOGGER.warning("Impossible de lire le dossier interdit %s : %s", old_norm, err)
            return 0
        for name in entries:
            if not name.startswith("sentinelle_"):
                continue
            src = os.path.join(old_norm, name)
            dst = os.path.join(new_folder, name)
            if not os.path.isfile(src) or os.path.exists(dst):
                continue
            try:
                if moved == 0:
                    os.makedirs(new_folder, exist_ok=True)
                shutil.move(src, dst)
                moved += 1
            except OSError as err:
                _LOGGER.warning("Impossible de déplacer %s vers %s : %s", src, dst, err)
        return moved

    async def _async_migrate_forbidden_www_files(self, old_folder: str, new_folder: str) -> int:
        try:
            moved = await self.hass.async_add_executor_job(
                self._migrate_forbidden_www_files_sync, old_folder, new_folder
            )
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Migration des fichiers hors de %s échouée : %s", old_folder, err)
            return 0
        if moved > 0:
            self._append_event(
                "warning",
                f"{moved} fichiers déplacés hors d'un dossier public",
                f"Les enregistrements Sentinelle ont été déplacés de « {old_folder} » vers « {new_folder} ».",
                "Stockage",
                "ha_sync",
            )
        return moved

    @staticmethod
    def _clean_remote_segments(remote_folder: str) -> list[str]:
        raw = str(remote_folder or "").replace("\\", "/")
        segments: list[str] = []
        for seg in raw.split("/"):
            s = seg.strip()
            if not s or s == ".":
                continue
            if s == "..":
                raise ValueError("Le chemin distant ne peut pas contenir « .. ».")
            if any(ch in s for ch in (";", '"', "\r", "\n", "\x00")):
                raise ValueError("Le chemin distant contient des caractères interdits.")
            segments.append(s)
        return segments

    @staticmethod
    def _normalize_webdav_base_url(raw_url: str) -> str:
        url = str(raw_url or "").strip()
        if not url:
            return ""
        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return ""
        path = parsed.path or ""
        # Si l'utilisateur colle un lien de l'interface web Nextcloud, remonte à la racine Nextcloud
        for marker in ("/index.php/apps/", "/apps/"):
            idx = path.find(marker)
            if idx != -1:
                path = path[:idx]
                break
        path = path.rstrip("/")
        return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))

    @classmethod
    def _webdav_candidate_urls(cls, raw_url: str, username: str) -> list[str]:
        base = cls._normalize_webdav_base_url(raw_url)
        if not base:
            return []
        candidates = [base]
        low = base.lower()
        if "/remote.php/" not in low:
            user_clean = str(username or "").strip()
            if user_clean:
                nc_dav = f"{base}/remote.php/dav/files/{urllib.parse.quote(user_clean, safe='')}"
                if nc_dav not in candidates:
                    candidates.append(nc_dav)
            nc_legacy = f"{base}/remote.php/webdav"
            if nc_legacy not in candidates:
                candidates.append(nc_legacy)
        return candidates

    @classmethod
    def _build_webdav_url(cls, base_url: str, remote_folder: str, filename: str = "") -> str:
        base = base_url.strip().rstrip("/")
        parts = [base]
        for seg in cls._clean_remote_segments(remote_folder):
            parts.append(urllib.parse.quote(seg, safe=""))
        if filename:
            parts.append(urllib.parse.quote(filename, safe=""))
        return "/".join(parts) + ("" if filename else "/")

    @staticmethod
    def _webdav_auth_header(username: str, password: str) -> dict[str, str]:
        if not username and not password:
            return {}
        token = base64.b64encode(f"{username}:{password}".encode()).decode("ascii")
        return {"Authorization": f"Basic {token}"}

    @staticmethod
    def _webdav_request_sync(
        url: str,
        method: str,
        headers: dict[str, str],
        data: bytes | Any | None = None,
        *,
        verify_ssl: bool = True,
        timeout: int = 12,
        content_length: int | None = None,
    ) -> tuple[int, str, str, bytes]:
        """Effectue une requête WebDAV compatible Nextcloud en préservant la méthode et l'auth lors des redirections même-hôte."""
        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, hdrs, newurl):  # type: ignore[no-untyped-def]
                return None

        ctx = ssl.create_default_context() if verify_ssl else ssl._create_unverified_context()
        opener = urllib.request.build_opener(_NoRedirect(), urllib.request.HTTPSHandler(context=ctx))

        req_headers = {
            "User-Agent": "Sentinelle/1.4.38",
            "OCS-APIRequest": "true",
            **headers,
        }
        if content_length is not None:
            req_headers["Content-Length"] = str(content_length)
        elif method in ("MKCOL", "PROPFIND") and data is None and "Content-Length" not in req_headers:
            req_headers["Content-Length"] = "0"

        current_url = url
        for _ in range(5):
            if hasattr(data, "seek"):
                try:
                    data.seek(0)
                except OSError:
                    pass
            req = urllib.request.Request(current_url, data=data, headers=req_headers, method=method)
            try:
                with opener.open(req, timeout=timeout) as resp:
                    status = int(resp.getcode() or 0)
                    ctype = str(resp.headers.get("Content-Type") or "")
                    body = resp.read(8192)
                    return status, current_url, ctype, body
            except urllib.error.HTTPError as err:
                code = int(err.code)
                if code in (301, 302, 303, 307, 308):
                    location = err.headers.get("Location")
                    err.close()
                    if not location:
                        return code, current_url, str(err.headers.get("Content-Type") or ""), b""
                    next_url = urllib.parse.urljoin(current_url, location)
                    cur_p = urllib.parse.urlsplit(current_url)
                    nxt_p = urllib.parse.urlsplit(next_url)
                    if (
                        nxt_p.scheme not in ("http", "https")
                        or nxt_p.hostname != cur_p.hostname
                        or (cur_p.scheme == "https" and nxt_p.scheme == "http")
                    ):
                        raise RuntimeError(f"Redirection externe refusée vers {nxt_p.netloc or next_url}.") from err
                    current_url = next_url
                    continue
                ctype = str(err.headers.get("Content-Type") or "")
                body = b""
                try:
                    body = err.read(8192)
                finally:
                    err.close()
                return code, current_url, ctype, body
        raise RuntimeError("Trop de redirections HTTP WebDAV.")

    @staticmethod
    def _is_valid_webdav_response(status: int, content_type: str, body: bytes) -> bool:
        if status == 207:
            return True
        if 200 <= status < 300:
            ct_low = content_type.lower()
            if "xml" in ct_low:
                return True
            return b"multistatus" in body.lower()
        return False

    def _resolve_working_webdav_endpoint(
        self, cfg: dict[str, Any]
    ) -> tuple[str | None, int, str, bool]:
        """Tente l'URL saisie puis, si nécessaire, les points de terminaison Nextcloud standard."""
        raw_url = str(cfg.get("url") or "").strip()
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        verify_ssl = bool(cfg.get("verify_ssl", True))
        headers = {**self._webdav_auth_header(username, password), "Depth": "0"}
        candidates = self._webdav_candidate_urls(raw_url, username)
        if not candidates:
            return None, 0, "L’URL WebDAV doit commencer par http:// ou https://", False

        last_status = 0
        last_err = ""
        for idx, cand in enumerate(candidates):
            probe_url = cand.rstrip("/") + "/"
            try:
                status, final_url, ctype, body = self._webdav_request_sync(
                    probe_url, "PROPFIND", headers, verify_ssl=verify_ssl, timeout=10
                )
            except ssl.SSLError as err:
                return None, 0, f"Erreur de certificat SSL ({err}). Désactivez « Vérifier le certificat SSL » si votre serveur Nextcloud utilise un certificat auto-signé.", False
            except urllib.error.URLError as err:
                reason = err.reason
                if isinstance(reason, ssl.SSLError) or "CERTIFICATE_VERIFY_FAILED" in str(reason):
                    return None, 0, f"Certificat SSL non reconnu ({reason}). Désactivez « Vérifier le certificat SSL » si vous utilisez un certificat auto-signé.", False
                return None, 0, f"Impossible de joindre le serveur WebDAV : {reason}", False
            except Exception as err:  # noqa: BLE001
                return None, 0, f"Impossible de joindre le serveur WebDAV : {err}", False

            if self._is_valid_webdav_response(status, ctype, body):
                return final_url.rstrip("/"), status, "", idx > 0

            last_status = status
            if status in (401, 403):
                return cand, status, "auth", idx > 0
            if status == 405 and idx == len(candidates) - 1:
                try:
                    opt_status, _, _, _ = self._webdav_request_sync(
                        probe_url, "OPTIONS", self._webdav_auth_header(username, password), verify_ssl=verify_ssl, timeout=10
                    )
                    if 200 <= opt_status < 300:
                        return cand, opt_status, "options_only", idx > 0
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug("Sonde OPTIONS WebDAV échouée sur %s : %s", probe_url, err)
            if status in (200, 301, 302, 404, 405):
                last_err = f"HTTP {status} sur {probe_url}" + (" (page HTML détectée — endpoint WebDAV incorrect)" if "html" in ctype.lower() else "")
                continue
            last_err = f"Réponse WebDAV inattendue (HTTP {status}) sur {probe_url}"

        return None, last_status, last_err or "Aucun point de terminaison WebDAV valide trouvé.", False

    def _test_webdav_sync(self, cfg: dict[str, Any]) -> tuple[bool, str]:
        raw_url = str(cfg.get("url") or "").strip()
        if not raw_url.startswith(("http://", "https://")):
            return False, "L’URL WebDAV doit commencer par http:// ou https://"
        try:
            folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        except ValueError as err:
            return False, str(err)

        endpoint, status, err_msg, auto_detected = self._resolve_working_webdav_endpoint(cfg)
        if err_msg == "auth":
            return (
                False,
                f"Authentification WebDAV refusée (HTTP {status}). Sur Nextcloud, vérifiez votre identifiant exact et utilisez un mot de passe d’application (Paramètres → Sécurité → Appareils et sessions) si la 2FA est activée.",
            )
        if not endpoint:
            if status == 404 and "/remote.php/dav/files/" in raw_url.lower():
                return (
                    False,
                    "Dossier Nextcloud introuvable (HTTP 404). Vérifiez que le nom d’utilisateur dans l’URL (/remote.php/dav/files/<utilisateur>/) correspond exactement à votre identifiant Nextcloud.",
                )
            return False, err_msg

        verify_ssl = bool(cfg.get("verify_ssl", True))
        headers = {
            **self._webdav_auth_header(str(cfg.get("username") or ""), str(cfg.get("password") or "")),
            "Depth": "0",
        }
        folder_note = ""
        if folder_segs:
            folder_url = self._build_webdav_url(endpoint, "/".join(folder_segs))
            try:
                f_status, _, f_ctype, f_body = self._webdav_request_sync(
                    folder_url, "PROPFIND", headers, verify_ssl=verify_ssl, timeout=10
                )
                if self._is_valid_webdav_response(f_status, f_ctype, f_body):
                    folder_note = f" · dossier « /{'/'.join(folder_segs)} » accessible"
                elif f_status == 404:
                    folder_note = f" · dossier « /{'/'.join(folder_segs)} » à créer lors du 1er envoi"
                elif f_status in (401, 403):
                    return False, f"Accès refusé au dossier « /{'/'.join(folder_segs)} » (HTTP {f_status})."
            except Exception as err:  # noqa: BLE001
                folder_note = f" · vérification dossier ignorée ({err})"

        if auto_detected:
            return (
                True,
                f"Connexion Nextcloud WebDAV réussie (HTTP {status}){folder_note}. URL détectée : {endpoint}/",
            )
        if err_msg == "options_only":
            return True, f"Serveur WebDAV joignable (OPTIONS HTTP {status}){folder_note}."
        return True, f"Connexion WebDAV réussie (HTTP {status}){folder_note}."

    def _ensure_webdav_folder_sync(self, endpoint: str, cfg: dict[str, Any]) -> None:
        folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        if not endpoint or not folder_segs:
            return
        verify_ssl = bool(cfg.get("verify_ssl", True))
        headers = self._webdav_auth_header(str(cfg.get("username") or ""), str(cfg.get("password") or ""))
        current = endpoint.rstrip("/")
        for segment in folder_segs:
            current = f"{current}/{urllib.parse.quote(segment, safe='')}"
            status, _, _, _ = self._webdav_request_sync(
                current + "/", "MKCOL", headers, verify_ssl=verify_ssl, timeout=10, content_length=0
            )
            # Nextcloud renvoie 405 Method Not Allowed si le dossier existe déjà
            if status in (200, 201, 204, 405):
                continue
            if status in (401, 403):
                raise RuntimeError(f"Droits insuffisants pour créer le dossier « {segment} » (HTTP {status}).")
            if status == 507:
                raise RuntimeError("Espace disque insuffisant sur le serveur WebDAV/Nextcloud (HTTP 507).")
            if status == 409:
                raise RuntimeError(f"Conflit lors de la création du dossier « {segment} » (HTTP 409 — dossier parent manquant).")
            raise RuntimeError(f"Échec création du dossier « {segment} » (HTTP {status}).")

    def _upload_webdav_file_sync(self, cfg: dict[str, Any], local_path: str, filename: str) -> None:
        raw_url = str(cfg.get("url") or "").strip()
        if not raw_url.startswith(("http://", "https://")) or not os.path.isfile(local_path):
            return
        endpoint = self._normalize_webdav_base_url(raw_url)
        if "/remote.php/" not in endpoint.lower():
            resolved, _, err_msg, _ = self._resolve_working_webdav_endpoint(cfg)
            if resolved and err_msg != "auth":
                endpoint = resolved
        self._ensure_webdav_folder_sync(endpoint, cfg)
        dest_url = self._build_webdav_url(endpoint, str(cfg.get("remote_folder") or ""), filename)
        file_size = os.path.getsize(local_path)
        content_type = "video/mp4" if filename.endswith(".mp4") else "image/jpeg"
        verify_ssl = bool(cfg.get("verify_ssl", True))
        headers = {
            **self._webdav_auth_header(str(cfg.get("username") or ""), str(cfg.get("password") or "")),
            "Content-Type": content_type,
        }
        with open(local_path, "rb") as fh:
            status, _, _, _ = self._webdav_request_sync(
                dest_url,
                "PUT",
                headers,
                data=fh,
                verify_ssl=verify_ssl,
                timeout=60,
                content_length=file_size,
            )
        if not (200 <= status < 300):
            if status in (401, 403):
                raise RuntimeError(f"Authentification ou droits WebDAV/Nextcloud refusés (HTTP {status}).")
            if status == 507:
                raise RuntimeError("Quota dépassé sur le serveur WebDAV/Nextcloud (HTTP 507).")
            if status == 413:
                raise RuntimeError("Fichier trop volumineux pour le serveur WebDAV/Nextcloud (HTTP 413).")
            raise RuntimeError(f"Échec envoi WebDAV (HTTP {status}) vers {dest_url}.")

    @staticmethod
    def _clean_samba_host(raw_host: str) -> str:
        host = str(raw_host or "").strip()
        host = host.replace("\\", "/")
        for prefix in ("smb://", "cifs://"):
            if host.lower().startswith(prefix):
                host = host[len(prefix):]
        host = host.lstrip("/").split("/")[0].strip()
        if any(ch in host for ch in ("\r", "\n", "\x00")):
            return ""
        return host

    @staticmethod
    def _clean_samba_share(raw_share: str) -> str:
        share = str(raw_share or "").strip().replace("\\", "/")
        parts = [p.strip() for p in share.split("/") if p.strip()]
        if not parts:
            return ""
        first = parts[0]
        if first in (".", "..") or any(ch in first for ch in ("\r", "\n", "\x00")):
            return ""
        return first

    @staticmethod
    def _samba_effective_username(username: str, domain: str) -> str:
        user = str(username or "").strip()
        dom = str(domain or "").strip()
        if dom and user and "\\" not in user and "@" not in user:
            return f"{dom}\\{user}"
        return user

    def _test_samba_sync(self, cfg: dict[str, Any]) -> tuple[bool, str]:
        host = self._clean_samba_host(str(cfg.get("host") or ""))
        if not host:
            return False, "Veuillez renseigner l’hôte ou l’adresse IP du serveur Samba."
        share = self._clean_samba_share(str(cfg.get("share") or ""))
        if not share:
            return False, "Veuillez renseigner le nom du partage Samba."
        try:
            port = max(1, min(65535, int(cfg.get("port") or 445)))
        except (TypeError, ValueError):
            port = 445
        try:
            folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        except ValueError as err:
            return False, str(err)

        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        domain = str(cfg.get("domain") or "").strip()

        # 1. Méthode native Python via smbprotocol (aucun sous-processus, aucune fuite d'identifiants)
        try:
            from smbprotocol.connection import Connection
            from smbprotocol.exceptions import SMBException
            from smbprotocol.open import (
                CreateDisposition,
                CreateOptions,
                DirectoryAccessMask,
                FileAttributes,
                ImpersonationLevel,
                Open,
                ShareAccess,
            )
            from smbprotocol.session import Session
            from smbprotocol.tree import TreeConnect

            conn = Connection(uuid.uuid4(), host, port)
            try:
                conn.connect(timeout=10)
                session = Session(conn, username=self._samba_effective_username(username, domain) or "guest", password=password)
                session.connect()
                tree = TreeConnect(session, f"\\\\{host}\\{share}")
                tree.connect()
                folder_note = ""
                if folder_segs:
                    rel_path = "\\".join(folder_segs)
                    dir_open = Open(tree, rel_path)
                    try:
                        dir_open.create(
                            ImpersonationLevel.Impersonation,
                            DirectoryAccessMask.FILE_LIST_DIRECTORY | DirectoryAccessMask.FILE_READ_ATTRIBUTES,
                            FileAttributes.FILE_ATTRIBUTE_DIRECTORY,
                            ShareAccess.FILE_SHARE_READ | ShareAccess.FILE_SHARE_WRITE | ShareAccess.FILE_SHARE_DELETE,
                            CreateDisposition.FILE_OPEN,
                            CreateOptions.FILE_DIRECTORY_FILE,
                        )
                        dir_open.close()
                        folder_note = f" · dossier « /{'/'.join(folder_segs)} » accessible"
                    except SMBException:
                        folder_note = f" · dossier « /{'/'.join(folder_segs)} » à créer lors du 1er envoi"
                tree.disconnect()
                session.disconnect()
                return True, f"Connexion Samba réussie (//{host}:{port}/{share}){folder_note}."
            except Exception as err:  # noqa: BLE001
                err_txt = str(err)
                if "STATUS_LOGON_FAILURE" in err_txt or "logon" in err_txt.lower():
                    return False, f"Authentification Samba refusée sur {host} ({err_txt})."
                if "STATUS_BAD_NETWORK_NAME" in err_txt:
                    return False, f"Partage Samba « {share} » introuvable sur {host}."
                return False, f"Connexion Samba échouée (//{host}:{port}/{share}) : {err_txt}"
            finally:
                try:
                    conn.disconnect(close=True)
                except Exception as close_err:  # noqa: BLE001
                    _LOGGER.debug("Fermeture connexion Samba (test) échouée : %s", close_err)
        except ImportError:
            pass

        # 2. Repli CLI smbclient si disponible (fichier d'authentification temporaire 0600, sans shell)
        smb_bin = shutil.which("smbclient")
        if not smb_bin:
            return (
                False,
                "Le client Samba (smbprotocol) n’est pas encore installé. Redémarrez Home Assistant après la mise à jour de l’intégration Sentinelle.",
            )
        auth_fd, auth_path = tempfile.mkstemp(prefix="sentinelle_smb_")
        try:
            os.chmod(auth_path, 0o600)
            with os.fdopen(auth_fd, "w", encoding="utf-8") as af:
                af.write(f"username={username or 'guest'}\n")
                af.write(f"password={password}\n")
                if domain:
                    af.write(f"domain={domain}\n")
            cmd = [smb_bin, f"//{host}/{share}", "-p", str(port), "-A", auth_path, "-c", "ls"]
            if not username and not password:
                cmd.append("-N")
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=12, check=False)
            if proc.returncode == 0:
                return True, f"Connexion Samba réussie (//{host}:{port}/{share})."
            detail = (proc.stderr or proc.stdout or "").strip() or f"code {proc.returncode}"
            return False, f"Échec connexion Samba (//{host}:{port}/{share}) : {detail}"
        except Exception as err:  # noqa: BLE001
            return False, f"Impossible de joindre le serveur Samba (//{host}:{port}/{share}) : {err}"
        finally:
            try:
                os.remove(auth_path)
            except OSError:
                pass

    def _upload_samba_file_sync(self, cfg: dict[str, Any], local_path: str, filename: str) -> None:
        host = self._clean_samba_host(str(cfg.get("host") or ""))
        share = self._clean_samba_share(str(cfg.get("share") or ""))
        if not host or not share or not os.path.isfile(local_path):
            return
        try:
            port = max(1, min(65535, int(cfg.get("port") or 445)))
        except (TypeError, ValueError):
            port = 445
        folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        safe_name = os.path.basename(filename)
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        domain = str(cfg.get("domain") or "").strip()

        try:
            from smbprotocol.connection import Connection
            from smbprotocol.open import (
                CreateDisposition,
                CreateOptions,
                DirectoryAccessMask,
                FileAttributes,
                FilePipePrinterAccessMask,
                ImpersonationLevel,
                Open,
                ShareAccess,
            )
            from smbprotocol.session import Session
            from smbprotocol.tree import TreeConnect

            conn = Connection(uuid.uuid4(), host, port)
            try:
                conn.connect(timeout=15)
                session = Session(conn, username=self._samba_effective_username(username, domain) or "guest", password=password)
                session.connect()
                tree = TreeConnect(session, f"\\\\{host}\\{share}")
                tree.connect()

                # Création récursive des sous-dossiers si nécessaire
                built_parts: list[str] = []
                for seg in folder_segs:
                    built_parts.append(seg)
                    dir_handle = Open(tree, "\\".join(built_parts))
                    dir_handle.create(
                        ImpersonationLevel.Impersonation,
                        DirectoryAccessMask.FILE_LIST_DIRECTORY | DirectoryAccessMask.FILE_ADD_SUBDIRECTORY,
                        FileAttributes.FILE_ATTRIBUTE_DIRECTORY,
                        ShareAccess.FILE_SHARE_READ | ShareAccess.FILE_SHARE_WRITE | ShareAccess.FILE_SHARE_DELETE,
                        CreateDisposition.FILE_OPEN_IF,
                        CreateOptions.FILE_DIRECTORY_FILE,
                    )
                    dir_handle.close()

                remote_rel = "\\".join([*folder_segs, safe_name]) if folder_segs else safe_name
                file_handle = Open(tree, remote_rel)
                file_handle.create(
                    ImpersonationLevel.Impersonation,
                    FilePipePrinterAccessMask.GENERIC_WRITE,
                    FileAttributes.FILE_ATTRIBUTE_NORMAL,
                    ShareAccess.FILE_SHARE_READ,
                    CreateDisposition.FILE_OVERWRITE_IF,
                    CreateOptions.FILE_NON_DIRECTORY_FILE,
                )
                try:
                    offset = 0
                    with open(local_path, "rb") as fh:
                        while True:
                            chunk = fh.read(65536)
                            if not chunk:
                                break
                            written = file_handle.write(chunk, offset)
                            offset += written or len(chunk)
                finally:
                    file_handle.close()
                tree.disconnect()
                session.disconnect()
                return
            finally:
                try:
                    conn.disconnect(close=True)
                except Exception as close_err:  # noqa: BLE001
                    _LOGGER.debug("Fermeture connexion Samba (upload) échouée : %s", close_err)
        except ImportError:
            pass

        smb_bin = shutil.which("smbclient")
        if not smb_bin:
            raise RuntimeError("Module smbprotocol non installé (redémarrez Home Assistant après mise à jour).")
        auth_fd, auth_path = tempfile.mkstemp(prefix="sentinelle_smb_")
        try:
            os.chmod(auth_path, 0o600)
            with os.fdopen(auth_fd, "w", encoding="utf-8") as af:
                af.write(f"username={username or 'guest'}\n")
                af.write(f"password={password}\n")
                if domain:
                    af.write(f"domain={domain}\n")
            cmds: list[str] = []
            cur = ""
            for seg in folder_segs:
                cur = f"{cur}/{seg}" if cur else seg
                cmds.append(f'mkdir "{cur}"')
            remote_target = f"{cur}/{safe_name}" if cur else safe_name
            cmds.append(f'put "{local_path}" "{remote_target}"')
            proc = subprocess.run(
                [smb_bin, f"//{host}/{share}", "-p", str(port), "-A", auth_path, "-c", "; ".join(cmds)],
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            if proc.returncode != 0:
                detail = (proc.stderr or proc.stdout or "").strip() or f"code {proc.returncode}"
                raise RuntimeError(f"Échec upload Samba ({detail})")
        finally:
            try:
                os.remove(auth_path)
            except OSError:
                pass

    @staticmethod
    def _clean_ftp_host(raw_host: str) -> str:
        host = str(raw_host or "").strip()
        if host.startswith(("ftp://", "ftps://")):
            parsed = urllib.parse.urlparse(host)
            return parsed.hostname or host
        return host.split("/")[0]

    def _test_ftp_sync(self, cfg: dict[str, Any]) -> tuple[bool, str]:
        host = self._clean_ftp_host(str(cfg.get("host") or ""))
        if not host:
            return False, "Veuillez renseigner l’hôte ou l’URL du serveur FTP."
        port = max(1, min(65535, int(cfg.get("port") or 21)))
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        remote_folder = str(cfg.get("remote_folder") or "").strip()
        ftp = ftplib.FTP()
        try:
            ftp.connect(host, port, timeout=10)
            ftp.login(username or "anonymous", password)
            if remote_folder:
                try:
                    ftp.cwd(remote_folder)
                except ftplib.error_perm:
                    return True, f"Connexion FTP réussie ({host}:{port}), dossier distant à créer lors du 1er envoi."
            ftp.quit()
            return True, f"Connexion FTP réussie ({host}:{port})."
        except ftplib.error_perm as err:
            return False, f"Authentification ou droits FTP refusés : {err}"
        except Exception as err:  # noqa: BLE001
            return False, f"Impossible de joindre le serveur FTP ({host}:{port}) : {err}"
        finally:
            try:
                ftp.close()
            except Exception as close_err:  # noqa: BLE001
                _LOGGER.debug("Fermeture connexion FTP (test) échouée : %s", close_err)

    def _upload_ftp_file_sync(self, cfg: dict[str, Any], local_path: str, filename: str) -> None:
        host = self._clean_ftp_host(str(cfg.get("host") or ""))
        if not host or not os.path.isfile(local_path):
            return
        port = max(1, min(65535, int(cfg.get("port") or 21)))
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        remote_folder = str(cfg.get("remote_folder") or "").strip()
        ftp = ftplib.FTP()
        try:
            ftp.connect(host, port, timeout=15)
            ftp.login(username or "anonymous", password)
            if remote_folder:
                for segment in [s for s in remote_folder.strip("/").split("/") if s]:
                    try:
                        ftp.cwd(segment)
                    except ftplib.error_perm:
                        ftp.mkd(segment)
                        ftp.cwd(segment)
            with open(local_path, "rb") as fh:
                ftp.storbinary(f"STOR {filename}", fh)
            ftp.quit()
        finally:
            try:
                ftp.close()
            except Exception as close_err:  # noqa: BLE001
                _LOGGER.debug("Fermeture connexion FTP (upload) échouée : %s", close_err)

    @staticmethod
    def _normalize_capture_mode(val: Any) -> str:
        raw = str(val or "both").strip().lower()
        return raw if raw in ("video", "snapshot", "both") else "both"

    def _get_camera_capture_mode(self, cam_eid: str) -> str:
        ov = self.camera_overrides.get(cam_eid, {})
        if isinstance(ov, dict) and ov.get("capture_mode"):
            return self._normalize_capture_mode(ov.get("capture_mode"))
        for meta in self._get_cameras_detail():
            eid = str(meta.get("entity_id") or meta.get("id") or "").strip()
            if eid == cam_eid or str(meta.get("id") or "").strip() == cam_eid:
                return self._normalize_capture_mode(meta.get("capture_mode") or meta.get("captureMode"))
        return "both"

    def _is_camera_allowed_for_mode(self, cam_eid: str, active_mode: str | None) -> bool:
        details = self._get_cameras_detail()
        meta = next(
            (m for m in details if str(m.get("entity_id") or m.get("id") or "").strip() == cam_eid),
            None,
        )
        ov = self.camera_overrides.get(cam_eid, {})
        rec_modes = ov.get("recording_modes") or (meta.get("recording_modes") if meta else None) or {
            "armed_home": False,
            "armed_away": True,
            "armed_night": True,
            "disarmed": False,
        }
        if active_mode in ARM_MODES:
            default_val = active_mode != MODE_HOME
            return bool(rec_modes.get(active_mode, default_val))
        return bool(rec_modes.get("disarmed", False))

    def _find_cameras_for_motion_entity(self, entity_id: str) -> list[str]:
        target = str(entity_id or "").strip()
        if not target:
            return []
        matched: list[str] = []
        for meta in self._get_cameras_detail():
            cam_eid = str(meta.get("entity_id") or meta.get("id") or "").strip()
            ms_eid = str(meta.get("motion_sensor_entity_id") or "").strip()
            if cam_eid and (cam_eid == target or (ms_eid and ms_eid == target)) and cam_eid not in matched:
                matched.append(cam_eid)
        return matched

    def _is_camera_motion_active(self, cam_eid: str) -> bool:
        meta = next(
            (m for m in self._get_cameras_detail() if str(m.get("entity_id") or m.get("id") or "").strip() == cam_eid),
            None,
        )
        ms_eid = str(meta.get("motion_sensor_entity_id") or "").strip() if meta else ""
        if ms_eid:
            ms_state = self.hass.states.get(ms_eid)
            if ms_state is not None and str(ms_state.state).lower() in OPEN_STATES:
                return True
        ov = self.camera_overrides.get(cam_eid, {})
        if isinstance(ov, dict) and bool(ov.get("motionDetected", False)):
            return True
        cam_state = self.hass.states.get(cam_eid)
        if cam_state is not None:
            attrs = getattr(cam_state, "attributes", None) or {}
            if str(cam_state.state).lower() in OPEN_STATES or bool(attrs.get("motion_detected") or attrs.get("motion")):
                return True
        return False

    def _stop_alarm_recording(self) -> None:
        for task in list(self._recording_tasks.values()):
            if task and not task.done():
                task.cancel()
        self._recording_tasks.clear()
        self._recording_cameras.clear()

    def _get_recording_cameras_for_mode(self, active_mode: str | None, is_24h: bool = False) -> list[str]:
        """Retourne les entités caméras autorisées à enregistrer pour le mode actif."""
        selected: list[str] = []
        details = self._get_cameras_detail()
        for meta in details:
            eid = str(meta.get("entity_id") or meta.get("id") or "").strip()
            if not eid:
                continue
            if self._is_camera_allowed_for_mode(eid, active_mode):
                selected.append(eid)
        if not selected and is_24h and active_mode not in ARM_MODES:
            # Secours pour alerte Panic / 24h lorsque la centrale était désarmée
            return [str(m.get("entity_id") or m.get("id")) for m in details if (m.get("entity_id") or m.get("id"))]
        return selected

    @staticmethod
    def _existing_nonempty_paths_sync(paths: list[tuple[str, str]]) -> list[tuple[str, str]]:
        return [(p, n) for p, n in paths if os.path.isfile(p) and os.path.getsize(p) > 0]

    @staticmethod
    def _remove_files_sync(paths: list[str]) -> None:
        for fpath in paths:
            try:
                if os.path.isfile(fpath):
                    os.remove(fpath)
            except OSError:
                pass

    @staticmethod
    def _retention_limits(cfg: dict[str, Any]) -> tuple[int, int, int, int]:
        """Retourne (max_files, max_size_mb, max_trigger_minutes, max_retention_days) bornés."""
        try:
            max_files = max(20, min(5000, int(cfg.get("max_files") if cfg.get("max_files") is not None else 200)))
        except (TypeError, ValueError):
            max_files = 200
        try:
            max_size_mb = max(50, min(51200, int(cfg.get("max_size_mb") if cfg.get("max_size_mb") is not None else 1024)))
        except (TypeError, ValueError):
            max_size_mb = 1024
        try:
            max_trigger_minutes = max(1, min(120, int(cfg.get("max_trigger_minutes") if cfg.get("max_trigger_minutes") is not None else 10)))
        except (TypeError, ValueError):
            max_trigger_minutes = 10
        try:
            max_retention_days = max(0, min(3650, int(cfg.get("max_retention_days") if cfg.get("max_retention_days") is not None else 30)))
        except (TypeError, ValueError):
            max_retention_days = 30
        return max_files, max_size_mb, max_trigger_minutes, max_retention_days

    @classmethod
    def _select_files_to_prune(
        cls,
        items: list[tuple[float, int, Any]],
        max_files: int,
        max_size_mb: int,
        max_retention_days: int,
        now_ts: float | None = None,
    ) -> list[tuple[float, int, Any]]:
        """Sélectionne les fichiers Sentinelle à supprimer selon rétention en jours, nombre max et taille max."""
        if not items:
            return []
        ordered = sorted(items, key=lambda x: x[0])  # Plus ancien en premier
        to_delete: list[tuple[float, int, Any]] = []
        remaining: list[tuple[float, int, Any]] = []
        ref_now = time.time() if now_ts is None else now_ts
        cutoff = (ref_now - max(0, int(max_retention_days)) * 86400) if max_retention_days > 0 else None

        for entry in ordered:
            mtime = float(entry[0])
            if cutoff is not None and mtime > 0 and mtime < cutoff:
                to_delete.append(entry)
            else:
                remaining.append(entry)

        total_bytes = sum(int(x[1]) for x in remaining)
        max_bytes = max(1, int(max_size_mb)) * 1024 * 1024
        max_count = max(1, int(max_files))
        while len(remaining) > 1 and (len(remaining) > max_count or total_bytes > max_bytes):
            victim = remaining.pop(0)
            total_bytes -= int(victim[1])
            to_delete.append(victim)
        return to_delete

    def _enforce_local_storage_quota_sync(
        self,
        folder: str,
        max_files: int,
        max_size_mb: int,
        max_retention_days: int = 30,
    ) -> tuple[int, int]:
        """Purge les plus anciens médias Sentinelle si rétention, nombre ou espace disque est dépassé."""
        if not os.path.isdir(folder):
            return 0, 0
        entries: list[tuple[float, int, str]] = []
        valid_exts = self._MEDIA_VIDEO_EXTS + self._MEDIA_IMAGE_EXTS
        try:
            for entry in os.scandir(folder):
                if not entry.is_file():
                    continue
                low = entry.name.lower()
                if not low.startswith("sentinelle_") or not low.endswith(valid_exts):
                    continue
                try:
                    st = entry.stat()
                    entries.append((float(st.st_mtime), int(st.st_size), entry.path))
                except OSError:
                    continue
        except OSError:
            return 0, 0

        victims = self._select_files_to_prune(entries, max_files, max_size_mb, max_retention_days)
        purged_count = 0
        purged_bytes = 0
        for _mtime, size, path in victims:
            try:
                os.remove(path)
                purged_count += 1
                purged_bytes += size
            except OSError:
                continue
        return purged_count, purged_bytes

    def _enforce_webdav_storage_quota_sync(self, cfg: dict[str, Any]) -> tuple[int, int]:
        """Purge automatiquement les anciens médias Sentinelle sur WebDAV/Nextcloud."""
        raw_url = str(cfg.get("url") or "").strip()
        if not cfg.get("enabled") or not raw_url.startswith(("http://", "https://")):
            return 0, 0
        max_files, max_size_mb, _max_min, max_days = self._retention_limits(cfg)
        endpoint = self._normalize_webdav_base_url(raw_url)
        if "/remote.php/" not in endpoint.lower():
            resolved, _, err_msg, _ = self._resolve_working_webdav_endpoint(cfg)
            if resolved and err_msg != "auth":
                endpoint = resolved
        folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        folder_url = self._build_webdav_url(endpoint, "/".join(folder_segs)) if folder_segs else endpoint.rstrip("/") + "/"
        verify_ssl = bool(cfg.get("verify_ssl", True))
        auth_hdr = self._webdav_auth_header(str(cfg.get("username") or ""), str(cfg.get("password") or ""))
        status, _, ctype, body = self._webdav_request_sync(
            folder_url,
            "PROPFIND",
            {**auth_hdr, "Depth": "1", "Content-Type": "application/xml"},
            data=b'<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getlastmodified/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>',
            verify_ssl=verify_ssl,
            timeout=20,
        )
        if not self._is_valid_webdav_response(status, ctype, body) or not body:
            return 0, 0
        import email.utils
        import xml.etree.ElementTree as ET

        valid_exts = self._MEDIA_VIDEO_EXTS + self._MEDIA_IMAGE_EXTS
        items: list[tuple[float, int, str]] = []
        try:
            root = ET.fromstring(body)
        except ET.ParseError:
            return 0, 0
        for resp in root.iter():
            if not resp.tag.lower().endswith("response"):
                continue
            href = ""
            size = 0
            mtime = 0.0
            is_col = False
            for el in resp.iter():
                tag = el.tag.lower().split("}")[-1]
                if tag == "href" and el.text and not href:
                    href = el.text.strip()
                elif tag == "collection":
                    is_col = True
                elif tag == "getcontentlength" and el.text:
                    try:
                        size = int(el.text.strip())
                    except ValueError:
                        size = 0
                elif tag == "getlastmodified" and el.text:
                    try:
                        mtime = float(email.utils.parsedate_to_datetime(el.text.strip()).timestamp())
                    except Exception:  # noqa: BLE001
                        mtime = 0.0
            if is_col or not href:
                continue
            fname = urllib.parse.unquote(href.rstrip("/").split("/")[-1])
            low = fname.lower()
            if not low.startswith("sentinelle_") or not low.endswith(valid_exts):
                continue
            items.append((mtime, size, fname))

        victims = self._select_files_to_prune(items, max_files, max_size_mb, max_days)
        purged_count = 0
        purged_bytes = 0
        for _mt, sz, fname in victims:
            del_url = self._build_webdav_url(endpoint, "/".join(folder_segs), fname)
            try:
                d_status, _, _, _ = self._webdav_request_sync(del_url, "DELETE", auth_hdr, verify_ssl=verify_ssl, timeout=15)
                if d_status in (200, 204, 404):
                    purged_count += 1
                    purged_bytes += sz
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Suppression WebDAV ignorée (%s) : %s", del_url, err)
                continue
        return purged_count, purged_bytes

    def _enforce_ftp_storage_quota_sync(self, cfg: dict[str, Any]) -> tuple[int, int]:
        """Purge automatiquement les anciens médias Sentinelle sur un serveur FTP."""
        host = self._clean_ftp_host(str(cfg.get("host") or ""))
        if not cfg.get("enabled") or not host:
            return 0, 0
        max_files, max_size_mb, _max_min, max_days = self._retention_limits(cfg)
        port = max(1, min(65535, int(cfg.get("port") or 21)))
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        remote_folder = str(cfg.get("remote_folder") or "").strip()
        valid_exts = self._MEDIA_VIDEO_EXTS + self._MEDIA_IMAGE_EXTS
        ftp = ftplib.FTP()
        purged_count = 0
        purged_bytes = 0
        try:
            ftp.connect(host, port, timeout=15)
            ftp.login(username or "anonymous", password)
            if remote_folder:
                try:
                    ftp.cwd(remote_folder)
                except ftplib.error_perm:
                    ftp.quit()
                    return 0, 0
            items: list[tuple[float, int, str]] = []
            try:
                for fname, facts in ftp.mlsd():
                    low = fname.lower()
                    if facts.get("type") not in (None, "file") or not low.startswith("sentinelle_") or not low.endswith(valid_exts):
                        continue
                    size = int(facts.get("size") or 0)
                    mod_s = str(facts.get("modify") or "")
                    mtime = 0.0
                    if len(mod_s) >= 14:
                        try:
                            mtime = datetime.strptime(mod_s[:14], "%Y%m%d%H%M%S").timestamp()
                        except ValueError:
                            mtime = 0.0
                    items.append((mtime, size, fname))
            except Exception:  # noqa: BLE001
                for fname in ftp.nlst():
                    base = os.path.basename(fname)
                    low = base.lower()
                    if not low.startswith("sentinelle_") or not low.endswith(valid_exts):
                        continue
                    size = 0
                    mtime = 0.0
                    try:
                        size = int(ftp.size(base) or 0)
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.debug("Lecture taille FTP ignorée (%s) : %s", base, err)
                    try:
                        resp = ftp.sendcmd(f"MDTM {base}")
                        if resp.startswith("213 ") and len(resp) >= 18:
                            mtime = datetime.strptime(resp[4:18], "%Y%m%d%H%M%S").timestamp()
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.debug("Lecture date MDTM FTP ignorée (%s) : %s", base, err)
                    items.append((mtime, size, base))

            victims = self._select_files_to_prune(items, max_files, max_size_mb, max_days)
            for _mt, sz, fname in victims:
                try:
                    ftp.delete(fname)
                    purged_count += 1
                    purged_bytes += sz
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug("Suppression FTP ignorée (%s) : %s", fname, err)
                    continue
            ftp.quit()
        finally:
            try:
                ftp.close()
            except Exception as close_err:  # noqa: BLE001
                _LOGGER.debug("Fermeture connexion FTP (purge) échouée : %s", close_err)
        return purged_count, purged_bytes

    def _enforce_samba_storage_quota_sync(self, cfg: dict[str, Any]) -> tuple[int, int]:
        """Purge automatiquement les anciens médias Sentinelle sur un partage Samba (SMB/CIFS)."""
        host = self._clean_samba_host(str(cfg.get("host") or ""))
        share = self._clean_samba_share(str(cfg.get("share") or ""))
        if not cfg.get("enabled") or not host or not share:
            return 0, 0
        max_files, max_size_mb, _max_min, max_days = self._retention_limits(cfg)
        try:
            port = max(1, min(65535, int(cfg.get("port") or 445)))
        except (TypeError, ValueError):
            port = 445
        folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        domain = str(cfg.get("domain") or "").strip()
        valid_exts = self._MEDIA_VIDEO_EXTS + self._MEDIA_IMAGE_EXTS
        purged_count = 0
        purged_bytes = 0
        try:
            from smbprotocol.connection import Connection
            from smbprotocol.open import (
                CreateDisposition,
                CreateOptions,
                DirectoryAccessMask,
                FileAttributes,
                FileInformationClass,
                FilePipePrinterAccessMask,
                ImpersonationLevel,
                Open,
                ShareAccess,
            )
            from smbprotocol.session import Session
            from smbprotocol.tree import TreeConnect

            conn = Connection(uuid.uuid4(), host, port)
            try:
                conn.connect(timeout=15)
                session = Session(conn, username=self._samba_effective_username(username, domain) or "guest", password=password)
                session.connect()
                tree = TreeConnect(session, f"\\\\{host}\\{share}")
                tree.connect()
                rel_dir = "\\".join(folder_segs)
                dir_open = Open(tree, rel_dir)
                dir_open.create(
                    ImpersonationLevel.Impersonation,
                    DirectoryAccessMask.FILE_LIST_DIRECTORY | DirectoryAccessMask.FILE_READ_ATTRIBUTES,
                    FileAttributes.FILE_ATTRIBUTE_DIRECTORY,
                    ShareAccess.FILE_SHARE_READ | ShareAccess.FILE_SHARE_WRITE | ShareAccess.FILE_SHARE_DELETE,
                    CreateDisposition.FILE_OPEN,
                    CreateOptions.FILE_DIRECTORY_FILE,
                )
                items: list[tuple[float, int, str]] = []
                try:
                    for info in dir_open.query_directory("*", FileInformationClass.FILE_BOTH_DIRECTORY_INFORMATION):
                        raw_name = info["file_name"].get_value()
                        fname = raw_name.decode("utf-16-le") if isinstance(raw_name, (bytes, bytearray)) else str(raw_name)
                        low = fname.lower()
                        if not low.startswith("sentinelle_") or not low.endswith(valid_exts):
                            continue
                        attrs = int(info["file_attributes"].get_value() or 0)
                        if attrs & int(FileAttributes.FILE_ATTRIBUTE_DIRECTORY):
                            continue
                        size = int(info["end_of_file"].get_value() or 0)
                        lw = info["last_write_time"].get_value()
                        mtime = lw.timestamp() if hasattr(lw, "timestamp") else 0.0
                        items.append((float(mtime), size, fname))
                finally:
                    dir_open.close()

                victims = self._select_files_to_prune(items, max_files, max_size_mb, max_days)
                for _mt, sz, fname in victims:
                    rel_file = "\\".join([*folder_segs, fname]) if folder_segs else fname
                    f_open = Open(tree, rel_file)
                    try:
                        f_open.create(
                            ImpersonationLevel.Impersonation,
                            FilePipePrinterAccessMask.DELETE,
                            FileAttributes.FILE_ATTRIBUTE_NORMAL,
                            ShareAccess.FILE_SHARE_READ | ShareAccess.FILE_SHARE_WRITE | ShareAccess.FILE_SHARE_DELETE,
                            CreateDisposition.FILE_OPEN,
                            CreateOptions.FILE_NON_DIRECTORY_FILE | CreateOptions.FILE_DELETE_ON_CLOSE,
                        )
                        f_open.close()
                        purged_count += 1
                        purged_bytes += sz
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.debug("Suppression Samba ignorée : %s", err)
                        continue
                tree.disconnect()
                session.disconnect()
            finally:
                try:
                    conn.disconnect(close=True)
                except Exception as close_err:  # noqa: BLE001
                    _LOGGER.debug("Fermeture connexion Samba (purge) échouée : %s", close_err)
        except ImportError:
            return 0, 0
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Échec nettoyage automatique Samba : %s", err)
        return purged_count, purged_bytes

    async def _async_prune_all_storage(self, reason: str = "Nettoyage automatique") -> dict[str, int]:
        """Exécute la purge automatique (rétention jours, max fichiers, max Mo) sur tous les stockages activés."""
        self._last_storage_prune_monotonic = time.monotonic()
        totals: dict[str, int] = {}
        loc_cfg = self.storage_config.get("local", {})
        if loc_cfg.get("enabled"):
            base_dir = self._sanitize_local_folder(str(loc_cfg.get("folder") or "/media/sentinelle"))
            mf, ms, _mt, md = self._retention_limits(loc_cfg)
            cnt, _b = await self.hass.async_add_executor_job(
                self._enforce_local_storage_quota_sync, base_dir, mf, ms, md
            )
            if cnt > 0:
                totals["Local"] = cnt
                self._append_event(
                    "info",
                    "Purge automatique du stockage local",
                    f"{cnt} fichier(s) supprimé(s) ({reason} — {mf} fich. / {ms} Mo / {md or '∞'} j).",
                    "Stockage",
                )

        wd_cfg = self.storage_config.get("webdav", {})
        if wd_cfg.get("enabled") and wd_cfg.get("url"):
            try:
                cnt, _b = await self.hass.async_add_executor_job(self._enforce_webdav_storage_quota_sync, wd_cfg)
                if cnt > 0:
                    totals["WebDAV"] = cnt
                    mf, ms, _mt, md = self._retention_limits(wd_cfg)
                    self._append_event(
                        "info",
                        "Purge automatique WebDAV",
                        f"{cnt} fichier(s) supprimé(s) ({reason} — {mf} fich. / {ms} Mo / {md or '∞'} j).",
                        "Stockage WebDAV",
                    )
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Échec purge WebDAV : %s", err)

        ftp_cfg = self.storage_config.get("ftp", {})
        if ftp_cfg.get("enabled") and ftp_cfg.get("host"):
            try:
                cnt, _b = await self.hass.async_add_executor_job(self._enforce_ftp_storage_quota_sync, ftp_cfg)
                if cnt > 0:
                    totals["FTP"] = cnt
                    mf, ms, _mt, md = self._retention_limits(ftp_cfg)
                    self._append_event(
                        "info",
                        "Purge automatique FTP",
                        f"{cnt} fichier(s) supprimé(s) ({reason} — {mf} fich. / {ms} Mo / {md or '∞'} j).",
                        "Stockage FTP",
                    )
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Échec purge FTP : %s", err)

        smb_cfg = self.storage_config.get("samba", {})
        if smb_cfg.get("enabled") and smb_cfg.get("host") and smb_cfg.get("share"):
            try:
                cnt, _b = await self.hass.async_add_executor_job(self._enforce_samba_storage_quota_sync, smb_cfg)
                if cnt > 0:
                    totals["Samba"] = cnt
                    mf, ms, _mt, md = self._retention_limits(smb_cfg)
                    self._append_event(
                        "info",
                        "Purge automatique Samba",
                        f"{cnt} fichier(s) supprimé(s) ({reason} — {mf} fich. / {ms} Mo / {md or '∞'} j).",
                        "Stockage Samba",
                    )
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Échec purge Samba : %s", err)

        if totals:
            self._notify_entities()
            await self._async_save()
        return totals

    @staticmethod
    def _is_staging_path(local_path: str) -> bool:
        """Indique si un chemin appartient au dossier de transit Sentinelle (_tmp)."""
        norm = os.path.normpath(str(local_path or ""))
        return (
            os.path.basename(os.path.dirname(norm)) == "_tmp"
            and os.path.basename(norm).startswith("sentinelle_")
        )

    def _get_staging_dir(self, local_folder: str | None = None) -> str:
        """Retourne un dossier de transit autorisé par Home Assistant quand le stockage local est désactivé."""
        base = self._sanitize_local_folder(str(local_folder or "/media/sentinelle"))
        candidates = [
            os.path.join(base, "_tmp"),
            "/media/sentinelle/_tmp",
            "/share/sentinelle/_tmp",
        ]
        seen: set[str] = set()
        ordered: list[str] = []
        for cand in candidates:
            norm = os.path.normpath(cand)
            if norm not in seen:
                seen.add(norm)
                ordered.append(norm)
        is_allowed = getattr(getattr(self.hass, "config", None), "is_allowed_path", None)
        if callable(is_allowed):
            for cand in ordered:
                parent = os.path.dirname(cand)
                try:
                    if is_allowed(cand) or is_allowed(parent):
                        return cand
                except Exception as err:  # noqa: BLE001
                    _LOGGER.debug("Vérification is_allowed_path ignorée pour %s : %s", cand, err)
        return ordered[0]

    async def _async_upload_file_to_remotes(self, local_path: str, filename: str) -> bool:
        """Envoie un fichier vers tous les stockages distants actifs. Retourne False si au moins un envoi a échoué."""
        all_ok = True
        wd_cfg = self.storage_config.get("webdav", {})
        if wd_cfg.get("enabled") and wd_cfg.get("url"):
            try:
                await self.hass.async_add_executor_job(
                    self._upload_webdav_file_sync, wd_cfg, local_path, filename
                )
            except Exception as err:  # noqa: BLE001
                all_ok = False
                _LOGGER.warning("Échec upload WebDAV (%s) : %s", filename, err)
                self._append_diagnostic(
                    "warning",
                    "Échec envoi WebDAV",
                    f"{filename} : {err}",
                    "Stockage WebDAV",
                )
                self._enqueue_network_upload("webdav", local_path, filename)
        ftp_cfg = self.storage_config.get("ftp", {})
        if ftp_cfg.get("enabled") and ftp_cfg.get("host"):
            try:
                await self.hass.async_add_executor_job(
                    self._upload_ftp_file_sync, ftp_cfg, local_path, filename
                )
            except Exception as err:  # noqa: BLE001
                all_ok = False
                _LOGGER.warning("Échec upload FTP (%s) : %s", filename, err)
                self._append_diagnostic(
                    "warning",
                    "Échec envoi FTP",
                    f"{filename} : {err}",
                    "Stockage FTP",
                )
                self._enqueue_network_upload("ftp", local_path, filename)
        smb_cfg = self.storage_config.get("samba", {})
        if smb_cfg.get("enabled") and smb_cfg.get("host") and smb_cfg.get("share"):
            try:
                await self.hass.async_add_executor_job(
                    self._upload_samba_file_sync, smb_cfg, local_path, filename
                )
            except Exception as err:  # noqa: BLE001
                all_ok = False
                _LOGGER.warning("Échec upload Samba (%s) : %s", filename, err)
                self._append_diagnostic(
                    "warning",
                    "Échec envoi Samba",
                    f"{filename} : {err}",
                    "Stockage Samba",
                )
                self._enqueue_network_upload("samba", local_path, filename)
        return all_ok

    async def _async_camera_recording_loop(self, cam: str) -> None:
        """Enregistre en continu une caméra (vidéo, instantané ou les 2) jusqu'au désarmement ou quota atteint."""
        loc_cfg = self.storage_config.get("local", {})
        use_local = bool(loc_cfg.get("enabled"))
        enabled_trigger_mins = [
            self._retention_limits(cfg)[2]
            for cfg in self.storage_config.values()
            if isinstance(cfg, dict) and cfg.get("enabled")
        ]
        max_trigger_minutes = max(enabled_trigger_mins) if enabled_trigger_mins else 10
        base_dir = (
            self._sanitize_local_folder(str(loc_cfg.get("folder") or "/media/sentinelle"))
            if use_local
            else self._get_staging_dir(loc_cfg.get("folder"))
        )
        try:
            await self.hass.async_add_executor_job(lambda: os.makedirs(base_dir, exist_ok=True))
        except Exception as err:  # noqa: BLE001
            _LOGGER.warning("Impossible de créer le dossier d'enregistrement %s : %s", base_dir, err)

        active_dests = []
        if use_local:
            active_dests.append(f"Local ({base_dir})")
        if self.storage_config.get("webdav", {}).get("enabled"):
            active_dests.append("WebDAV")
        if self.storage_config.get("ftp", {}).get("enabled"):
            active_dests.append("FTP")
        if self.storage_config.get("samba", {}).get("enabled"):
            active_dests.append("Samba")

        capture_mode = self._get_camera_capture_mode(cam)
        want_snap = capture_mode in ("snapshot", "both")
        want_video = capture_mode in ("video", "both")
        mode_lbl = {"video": "vidéo", "snapshot": "instantané", "both": "vidéo + instantané"}.get(capture_mode, capture_mode)
        cam_name = self._friendly_name(cam)

        self._recording_cameras.add(cam)
        self._append_event(
            "info",
            f"Enregistrement démarré ({cam_name})",
            f"Mouvement détecté · Mode : {mode_lbl} · Destinations : {', '.join(active_dests) or 'aucune'} · Limite {max_trigger_minutes} min.",
            "Stockage",
        )
        self._notify_entities()

        chunk_duration = 30
        started_monotonic = time.monotonic()
        max_duration_sec = max_trigger_minutes * 60
        try:
            while self.alarm_state == STATE_TRIGGERED:
                if (time.monotonic() - started_monotonic) >= max_duration_sec:
                    _LOGGER.warning("Durée maximale atteinte pour %s (%s min).", cam_name, max_trigger_minutes)
                    break
                cur_mode = self._get_camera_capture_mode(cam)
                want_snap = cur_mode in ("snapshot", "both")
                want_video = cur_mode in ("video", "both")
                stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
                safe_cam = cam.replace(".", "_")
                pending_files: list[tuple[str, str]] = []
                if want_snap and self.hass.services.has_service("camera", "snapshot"):
                    jpg_name = f"sentinelle_{stamp}_{safe_cam}.jpg"
                    jpg_path = os.path.join(base_dir, jpg_name)
                    try:
                        await self.hass.services.async_call(
                            "camera",
                            "snapshot",
                            {"entity_id": cam, "filename": jpg_path},
                            blocking=False,
                        )
                        pending_files.append((jpg_path, jpg_name))
                    except Exception as err:  # noqa: BLE001
                        _LOGGER.warning("Échec snapshot %s : %s", cam, err)
                video_started = False
                already_recording = False
                record_timed_out = False
                record_elapsed = 0.0
                if want_video and self.hass.services.has_service("camera", "record"):
                    # Ne pas bloquer sur l'état HA 'recording' : les caméras Frigate/NVR
                    # restent en état 'recording' en permanence (enregistrement continu externe).
                    # L'appel blocking=True (borné par wait_for) empêche tout chevauchement
                    # entre deux segments Sentinelle successifs.
                    mp4_name = f"sentinelle_{stamp}_{safe_cam}.mp4"
                    mp4_path = os.path.join(base_dir, mp4_name)
                    call_started = time.monotonic()
                    try:
                        await asyncio.wait_for(
                            self.hass.services.async_call(
                                "camera",
                                "record",
                                {
                                    "entity_id": cam,
                                    "filename": mp4_path,
                                    "duration": chunk_duration,
                                    "lookback": 0,
                                },
                                blocking=True,
                            ),
                            timeout=chunk_duration + 30,
                        )
                        record_elapsed = time.monotonic() - call_started
                        pending_files.append((mp4_path, mp4_name))
                        video_started = True
                    except TimeoutError:
                        record_timed_out = True
                        pending_files.append((mp4_path, mp4_name))
                        _LOGGER.warning("Délai dépassé pour camera.record sur %s (%ss).", cam, chunk_duration + 30)
                    except Exception as err:  # noqa: BLE001
                        if "already recording" in str(err).lower():
                            already_recording = True
                            _LOGGER.debug("Caméra %s déjà en cours d'enregistrement (%s), reprise différée.", cam, err)
                        else:
                            _LOGGER.warning("Échec camera.record %s : %s", cam, err)

                if video_started:
                    if record_elapsed < chunk_duration:
                        await asyncio.sleep(max(0.0, (chunk_duration + 8) - record_elapsed))
                elif already_recording or record_timed_out:
                    await asyncio.sleep(5)
                else:
                    await asyncio.sleep(15)

                if pending_files:
                    written = await self.hass.async_add_executor_job(
                        self._existing_nonempty_paths_sync, pending_files
                    )
                    to_remove: list[str] = []
                    for fpath, fname in written:
                        all_uploaded = await self._async_upload_file_to_remotes(fpath, fname)
                        if not use_local and all_uploaded:
                            to_remove.append(fpath)
                    if to_remove:
                        await self.hass.async_add_executor_job(self._remove_files_sync, to_remove)
                    await self._async_prune_all_storage(reason="Quota après capture")
        except asyncio.CancelledError:
            pass
        finally:
            self._recording_cameras.discard(cam)
            if self._recording_tasks.get(cam) is asyncio.current_task():
                self._recording_tasks.pop(cam, None)
            self._notify_entities()

    async def _async_fallback_camera_capture(self, cam: str) -> None:
        """Capture de secours (sans stockage configuré) en tâche dédiée pour intercepter les erreurs de camera.record."""
        try:
            fallback_dir = "/media/sentinelle"
            try:
                await self.hass.async_add_executor_job(lambda: os.makedirs(fallback_dir, exist_ok=True))
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Impossible de créer le dossier de capture %s : %s", fallback_dir, err)
            capture_mode = self._get_camera_capture_mode(cam)
            safe_cam = cam.replace(".", "_")
            if capture_mode in ("snapshot", "both") and self.hass.services.has_service("camera", "snapshot"):
                try:
                    await asyncio.wait_for(
                        self.hass.services.async_call(
                            "camera",
                            "snapshot",
                            {"entity_id": cam, "filename": f"{fallback_dir}/sentinelle_{safe_cam}.jpg"},
                            blocking=True,
                        ),
                        timeout=30,
                    )
                except TimeoutError:
                    _LOGGER.warning("Délai dépassé pour camera.snapshot sur %s.", cam)
                except Exception as err:  # noqa: BLE001
                    _LOGGER.warning("Échec snapshot %s : %s", cam, err)
            if capture_mode in ("video", "both") and self.hass.services.has_service("camera", "record"):
                try:
                    await asyncio.wait_for(
                        self.hass.services.async_call(
                            "camera",
                            "record",
                            {"entity_id": cam, "filename": f"{fallback_dir}/sentinelle_{safe_cam}.mp4", "duration": 30, "lookback": 0},
                            blocking=True,
                        ),
                        timeout=45,
                    )
                except TimeoutError:
                    _LOGGER.warning("Délai dépassé pour camera.record sur %s.", cam)
                except Exception as err:  # noqa: BLE001
                    if "already recording" in str(err).lower():
                        _LOGGER.debug("Caméra %s déjà en enregistrement : %s", cam, err)
                    else:
                        _LOGGER.warning("Échec camera.record %s : %s", cam, err)
        except asyncio.CancelledError:
            pass
        finally:
            self._recording_cameras.discard(cam)
            if self._recording_tasks.get(cam) is asyncio.current_task():
                self._recording_tasks.pop(cam, None)
            self._notify_entities()

    async def _async_start_camera_on_motion(self, cam: str) -> None:
        """Démarre l'enregistrement d'une caméra suite à détection de mouvement pendant une alarme."""
        if self.alarm_state != STATE_TRIGGERED:
            return
        if cam in self._recording_cameras:
            return
        existing = self._recording_tasks.get(cam)
        if existing and not existing.done():
            return
        self._recording_cameras.add(cam)
        coro = (
            self._async_camera_recording_loop(cam)
            if self._has_any_storage_enabled()
            else self._async_fallback_camera_capture(cam)
        )
        task = self.hass.async_create_task(coro)
        if task is not None:
            self._recording_tasks[cam] = task
        else:
            self._recording_cameras.discard(cam)
        self._notify_entities()

    async def _async_trigger_cameras(
        self,
        active_mode: str | None = None,
        is_24h: bool = False,
        trigger_entity_id: str | None = None,
    ) -> None:
        """Déclenche l'enregistrement uniquement sur les caméras ayant détecté un mouvement."""
        allowed = self._get_recording_cameras_for_mode(active_mode, is_24h=is_24h)
        if not allowed:
            return
        trigger_cams = set(self._find_cameras_for_motion_entity(trigger_entity_id or ""))
        motion_cams = [
            cam
            for cam in allowed
            if cam in trigger_cams or self._is_camera_motion_active(cam)
        ]
        if not motion_cams:
            trigger_zone_low = (
                str(self.trigger_zone_name or "").strip().lower()
                if self.trigger_zone_name
                else (
                    str(self._zone_name(self._sensor_zone_id(trigger_entity_id))).strip().lower()
                    if trigger_entity_id
                    else ""
                )
            )
            details_by_eid = {
                str(m.get("entity_id") or m.get("id") or "").strip(): m
                for m in self._get_cameras_detail()
            }
            fallback_candidates = [
                cam
                for cam in allowed
                if bool(
                    self.camera_overrides.get(cam, {}).get("fallback_record_on_zone_alarm")
                    or details_by_eid.get(cam, {}).get("fallback_record_on_zone_alarm")
                    or details_by_eid.get(cam, {}).get("fallbackRecordOnZoneAlarm")
                )
            ]
            if fallback_candidates:
                zone_matches = [
                    cam
                    for cam in fallback_candidates
                    if trigger_zone_low
                    and str(details_by_eid.get(cam, {}).get("zone") or "").strip().lower() == trigger_zone_low
                ]
                selected_fallback = zone_matches or fallback_candidates
                self._append_diagnostic(
                    "info",
                    "Enregistrement de secours déclenché",
                    f"Caméra(s) de secours : {', '.join(self._friendly_name(c) for c in selected_fallback)}.",
                    "Stockage",
                )
                for cam in selected_fallback:
                    await self._async_start_camera_on_motion(cam)
                return
            self._append_diagnostic(
                "info",
                "Caméras en veille de détection",
                "Aucune caméra n'a détecté de mouvement au déclenchement ; l'enregistrement démarrera dès détection jusqu'au désarmement.",
                "Stockage",
            )
            return
        for cam in motion_cams:
            await self._async_start_camera_on_motion(cam)

    async def _async_test_camera_recording(self, cam_id: str) -> tuple[bool, str]:
        """Teste la capture d'une caméra selon son mode (vidéo, instantané ou les 2) vers les stockages activés."""
        cam_entity = ""
        cam_name = cam_id
        for meta in self._get_cameras_detail():
            if str(meta.get("id") or "") == cam_id or str(meta.get("entity_id") or "") == cam_id:
                cam_entity = str(meta.get("entity_id") or meta.get("id") or "")
                cam_name = str(meta.get("name") or cam_entity)
                break
        if not cam_entity:
            return False, "Caméra introuvable."
        if cam_entity in self._recording_cameras:
            return False, f"Enregistrement déjà en cours sur {cam_name}. Patientez quelques secondes."

        capture_mode = self._get_camera_capture_mode(cam_entity)
        want_snap = capture_mode in ("snapshot", "both")
        want_video = capture_mode in ("video", "both")

        loc_cfg = self.storage_config.get("local", {})
        wd_cfg = self.storage_config.get("webdav", {})
        ftp_cfg = self.storage_config.get("ftp", {})
        smb_cfg = self.storage_config.get("samba", {})

        use_local = bool(loc_cfg.get("enabled"))
        use_webdav = bool(wd_cfg.get("enabled") and str(wd_cfg.get("url") or "").strip())
        use_ftp = bool(ftp_cfg.get("enabled") and str(ftp_cfg.get("host") or "").strip())
        use_samba = bool(
            smb_cfg.get("enabled")
            and str(smb_cfg.get("host") or "").strip()
            and str(smb_cfg.get("share") or "").strip()
        )

        if not (use_local or use_webdav or use_ftp or use_samba):
            return False, "Aucun espace de stockage n’est activé dans Paramètres → Stockage."

        base_dir = (
            self._sanitize_local_folder(str(loc_cfg.get("folder") or "/media/sentinelle"))
            if use_local
            else self._get_staging_dir(loc_cfg.get("folder"))
        )
        try:
            await self.hass.async_add_executor_job(lambda: os.makedirs(base_dir, exist_ok=True))
        except Exception as err:  # noqa: BLE001
            return False, f"Impossible de créer le dossier de stockage ({base_dir}) : {err}"

        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        safe_cam = cam_entity.replace(".", "_")
        candidates: list[tuple[str, str]] = []
        capture_errors: list[str] = []

        if want_snap:
            if self.hass.services.has_service("camera", "snapshot"):
                jpg_name = f"sentinelle_test_{stamp}_{safe_cam}.jpg"
                jpg_path = os.path.join(base_dir, jpg_name)
                try:
                    await self.hass.services.async_call(
                        "camera",
                        "snapshot",
                        {"entity_id": cam_entity, "filename": jpg_path},
                        blocking=True,
                    )
                    candidates.append((jpg_path, jpg_name))
                except Exception as err:  # noqa: BLE001
                    capture_errors.append(f"snapshot : {err}")
            else:
                capture_errors.append("service camera.snapshot indisponible")

        record_started = False
        if want_video:
            if self.hass.services.has_service("camera", "record"):
                mp4_name = f"sentinelle_test_{stamp}_{safe_cam}.mp4"
                mp4_path = os.path.join(base_dir, mp4_name)
                try:
                    await self.hass.services.async_call(
                        "camera",
                        "record",
                        {
                            "entity_id": cam_entity,
                            "filename": mp4_path,
                            "duration": 5,
                            "lookback": 0,
                        },
                        blocking=False,
                    )
                    candidates.append((mp4_path, mp4_name))
                    record_started = True
                except Exception as err:  # noqa: BLE001
                    capture_errors.append(f"record : {err}")
            else:
                capture_errors.append("service camera.record indisponible")

        # Attendre que le snapshot/clip soit bien écrit sur disque (hors boucle d'évènements)
        if record_started:
            for _ in range(10):
                await asyncio.sleep(1)
                ready = await self.hass.async_add_executor_job(self._existing_nonempty_paths_sync, candidates)
                if len(ready) == len(candidates):
                    break
        elif candidates:
            for _ in range(4):
                ready = await self.hass.async_add_executor_job(self._existing_nonempty_paths_sync, candidates)
                if len(ready) == len(candidates):
                    break
                await asyncio.sleep(0.5)

        created_files = await self.hass.async_add_executor_job(self._existing_nonempty_paths_sync, candidates)
        if not created_files:
            detail = " ; ".join(capture_errors) if capture_errors else "Aucun fichier généré par Home Assistant."
            self._append_event(
                "warning",
                f"Test d’enregistrement échoué ({cam_name})",
                detail,
                cam_entity,
            )
            self._notify_entities()
            await self._async_save()
            return False, f"Échec de la capture pour {cam_name} : {detail}"

        ok_dests: list[str] = []
        err_dests: list[str] = []
        file_names = ", ".join(n for _, n in created_files)

        if use_local:
            ok_dests.append(f"Local ({base_dir})")

        if use_webdav:
            try:
                for fpath, fname in created_files:
                    await self.hass.async_add_executor_job(
                        self._upload_webdav_file_sync, wd_cfg, fpath, fname
                    )
                ok_dests.append("WebDAV")
            except Exception as err:  # noqa: BLE001
                err_dests.append(f"WebDAV ({err})")

        if use_ftp:
            try:
                for fpath, fname in created_files:
                    await self.hass.async_add_executor_job(
                        self._upload_ftp_file_sync, ftp_cfg, fpath, fname
                    )
                ok_dests.append("FTP")
            except Exception as err:  # noqa: BLE001
                err_dests.append(f"FTP ({err})")

        if use_samba:
            try:
                for fpath, fname in created_files:
                    await self.hass.async_add_executor_job(
                        self._upload_samba_file_sync, smb_cfg, fpath, fname
                    )
                ok_dests.append("Samba")
            except Exception as err:  # noqa: BLE001
                err_dests.append(f"Samba ({err})")

        if not use_local:
            await self.hass.async_add_executor_job(
                self._remove_files_sync, [p for p, _ in created_files]
            )
        await self._async_prune_all_storage(reason="Quota après test")

        if ok_dests and not err_dests:
            msg = f"Test réussi ({cam_name}) : {file_names} → {', '.join(ok_dests)}."
            self._append_event("info", f"Test d’enregistrement réussi ({cam_name})", msg, cam_entity)
            self._notify_entities()
            await self._async_save()
            return True, msg

        if ok_dests and err_dests:
            msg = f"Test partiel ({cam_name}) : OK sur {', '.join(ok_dests)} · Échec sur {', '.join(err_dests)}."
            self._append_event("warning", f"Test d’enregistrement partiel ({cam_name})", msg, cam_entity)
            self._notify_entities()
            await self._async_save()
            return False, msg

        msg = f"Échec de l’envoi ({cam_name}) : {', '.join(err_dests)}."
        self._append_event("warning", f"Test d’enregistrement échoué ({cam_name})", msg, cam_entity)
        self._notify_entities()
        await self._async_save()
        return False, msg

    _MEDIA_VIDEO_EXTS = (".mp4", ".mkv", ".mov", ".webm")
    _MEDIA_IMAGE_EXTS = (".jpg", ".jpeg", ".png")
    _MEDIA_MIME_MAP: ClassVar[dict[str, str]] = {
        ".mp4": "video/mp4",
        ".mkv": "video/x-matroska",
        ".mov": "video/quicktime",
        ".webm": "video/webm",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
    }

    def _get_media_folder(self) -> tuple[str, bool]:
        loc_cfg = self.storage_config.get("local", {})
        enabled = bool(loc_cfg.get("enabled"))
        folder = self._sanitize_local_folder(str(loc_cfg.get("folder") or "/media/sentinelle"))
        return folder, enabled

    def resolve_media_path(self, filename: str) -> tuple[str | None, str]:
        """Résout un nom de fichier média Sentinelle de manière strictement sécurisée."""
        raw = str(filename or "").strip()
        if (
            not raw
            or raw != os.path.basename(raw)
            or "/" in raw
            or "\\" in raw
            or raw.startswith(".")
            or not raw.startswith("sentinelle_")
        ):
            return None, ""
        ext = os.path.splitext(raw)[1].lower()
        if ext not in self._MEDIA_MIME_MAP:
            return None, ""
        folder, _enabled = self._get_media_folder()
        if not os.path.isdir(folder):
            return None, ""
        real_base = os.path.realpath(folder)
        candidate = os.path.realpath(os.path.join(real_base, raw))
        if not candidate.startswith(real_base + os.sep) or not os.path.isfile(candidate):
            return None, ""
        return candidate, self._MEDIA_MIME_MAP[ext]

    def list_media_files_sync(self) -> dict[str, Any]:
        """Liste les vidéos et instantanés stockés dans le dossier local, triés par date décroissante."""
        folder, enabled = self._get_media_folder()
        items: list[dict[str, Any]] = []
        if os.path.isdir(folder):
            try:
                for entry in os.scandir(folder):
                    if not entry.is_file():
                        continue
                    name = entry.name
                    if name.startswith(".") or not name.startswith("sentinelle_"):
                        continue
                    ext = os.path.splitext(name)[1].lower()
                    if ext in self._MEDIA_VIDEO_EXTS:
                        media_type = "video"
                    elif ext in self._MEDIA_IMAGE_EXTS:
                        media_type = "snapshot"
                    else:
                        continue
                    try:
                        stat = entry.stat()
                    except OSError:
                        continue
                    items.append(
                        {
                            "id": name,
                            "name": name,
                            "type": media_type,
                            "size": int(stat.st_size),
                            "createdAt": datetime.fromtimestamp(stat.st_mtime).isoformat(),
                            "url": f"/api/sentinelle/media/{urllib.parse.quote(name)}",
                            "mimeType": self._MEDIA_MIME_MAP.get(ext, "application/octet-stream"),
                            "_mtime": float(stat.st_mtime),
                        }
                    )
            except OSError as err:
                _LOGGER.warning("Impossible de lister le dossier médias %s : %s", folder, err)
        items.sort(key=lambda x: x["_mtime"], reverse=True)
        for item in items:
            item.pop("_mtime", None)
        return {"items": items, "folder": folder, "localEnabled": enabled}

    async def async_list_media_files(self) -> dict[str, Any]:
        return await self.hass.async_add_executor_job(self.list_media_files_sync)

    def _delete_webdav_file_sync(self, cfg: dict[str, Any], filename: str) -> bool:
        raw_url = str(cfg.get("url") or "").strip()
        safe_name = os.path.basename(filename)
        if not cfg.get("enabled") or not raw_url.startswith(("http://", "https://")) or not safe_name.startswith("sentinelle_"):
            return False
        endpoint = self._normalize_webdav_base_url(raw_url)
        if "/remote.php/" not in endpoint.lower():
            resolved, _, err_msg, _ = self._resolve_working_webdav_endpoint(cfg)
            if resolved and err_msg != "auth":
                endpoint = resolved
        folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        del_url = self._build_webdav_url(endpoint, "/".join(folder_segs), safe_name)
        verify_ssl = bool(cfg.get("verify_ssl", True))
        auth_hdr = self._webdav_auth_header(str(cfg.get("username") or ""), str(cfg.get("password") or ""))
        d_status, _, _, _ = self._webdav_request_sync(del_url, "DELETE", auth_hdr, verify_ssl=verify_ssl, timeout=15)
        return d_status in (200, 204, 404)

    def _delete_ftp_file_sync(self, cfg: dict[str, Any], filename: str) -> bool:
        host = self._clean_ftp_host(str(cfg.get("host") or ""))
        safe_name = os.path.basename(filename)
        if not cfg.get("enabled") or not host or not safe_name.startswith("sentinelle_"):
            return False
        port = max(1, min(65535, int(cfg.get("port") or 21)))
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        remote_folder = str(cfg.get("remote_folder") or "").strip()
        ftp = ftplib.FTP()
        try:
            ftp.connect(host, port, timeout=15)
            ftp.login(username or "anonymous", password)
            if remote_folder:
                ftp.cwd(remote_folder)
            try:
                ftp.delete(safe_name)
            except ftplib.error_perm as err:
                if "550" not in str(err):
                    raise
            ftp.quit()
            return True
        finally:
            try:
                ftp.close()
            except Exception as close_err:  # noqa: BLE001
                _LOGGER.debug("Fermeture connexion FTP (suppression) échouée : %s", close_err)

    def _delete_samba_file_sync(self, cfg: dict[str, Any], filename: str) -> bool:
        host = self._clean_samba_host(str(cfg.get("host") or ""))
        share = self._clean_samba_share(str(cfg.get("share") or ""))
        safe_name = os.path.basename(filename)
        if not cfg.get("enabled") or not host or not share or not safe_name.startswith("sentinelle_"):
            return False
        try:
            port = max(1, min(65535, int(cfg.get("port") or 445)))
        except (TypeError, ValueError):
            port = 445
        folder_segs = self._clean_remote_segments(str(cfg.get("remote_folder") or ""))
        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        domain = str(cfg.get("domain") or "").strip()
        try:
            from smbprotocol.connection import Connection
            from smbprotocol.open import (
                CreateDisposition,
                CreateOptions,
                FileAttributes,
                FilePipePrinterAccessMask,
                ImpersonationLevel,
                Open,
                ShareAccess,
            )
            from smbprotocol.session import Session
            from smbprotocol.tree import TreeConnect

            conn = Connection(uuid.uuid4(), host, port)
            try:
                conn.connect(timeout=15)
                session = Session(conn, username=self._samba_effective_username(username, domain) or "guest", password=password)
                session.connect()
                tree = TreeConnect(session, f"\\\\{host}\\{share}")
                tree.connect()
                rel_file = "\\".join([*folder_segs, safe_name]) if folder_segs else safe_name
                f_open = Open(tree, rel_file)
                try:
                    f_open.create(
                        ImpersonationLevel.Impersonation,
                        FilePipePrinterAccessMask.DELETE,
                        FileAttributes.FILE_ATTRIBUTE_NORMAL,
                        ShareAccess.FILE_SHARE_READ | ShareAccess.FILE_SHARE_WRITE | ShareAccess.FILE_SHARE_DELETE,
                        CreateDisposition.FILE_OPEN,
                        CreateOptions.FILE_NON_DIRECTORY_FILE | CreateOptions.FILE_DELETE_ON_CLOSE,
                    )
                    f_open.close()
                except Exception as err:
                    if "STATUS_OBJECT_NAME_NOT_FOUND" not in str(err) and "STATUS_OBJECT_PATH_NOT_FOUND" not in str(err):
                        raise
                tree.disconnect()
                session.disconnect()
                return True
            finally:
                try:
                    conn.disconnect(close=True)
                except Exception as close_err:  # noqa: BLE001
                    _LOGGER.debug("Fermeture connexion Samba (suppression) échouée : %s", close_err)
        except ImportError:
            pass

        smb_bin = shutil.which("smbclient")
        if not smb_bin:
            raise RuntimeError("Client Samba indisponible (smbprotocol / smbclient).")
        auth_fd, auth_path = tempfile.mkstemp(prefix="sentinelle_smb_")
        try:
            os.chmod(auth_path, 0o600)
            with os.fdopen(auth_fd, "w", encoding="utf-8") as af:
                af.write(f"username={username or 'guest'}\n")
                af.write(f"password={password}\n")
                if domain:
                    af.write(f"domain={domain}\n")
            remote_target = "/".join([*folder_segs, safe_name]) if folder_segs else safe_name
            proc = subprocess.run(
                [smb_bin, f"//{host}/{share}", "-p", str(port), "-A", auth_path, "-c", f'del "{remote_target}"'],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            if proc.returncode != 0 and "NT_STATUS_NO_SUCH_FILE" not in (proc.stderr or "") + (proc.stdout or ""):
                raise RuntimeError((proc.stderr or proc.stdout or "").strip() or f"code {proc.returncode}")
            return True
        finally:
            try:
                os.remove(auth_path)
            except OSError:
                pass

    async def async_delete_media_file(self, filename: str) -> tuple[bool, str]:
        safe_name = os.path.basename(str(filename or "").strip())
        if not safe_name or not safe_name.startswith("sentinelle_"):
            return False, "Média invalide."
        path, _mime = await self.hass.async_add_executor_job(self.resolve_media_path, safe_name)
        loc_cfg = self.storage_config.get("local", {})
        wd_cfg = self.storage_config.get("webdav", {})
        ftp_cfg = self.storage_config.get("ftp", {})
        smb_cfg = self.storage_config.get("samba", {})

        deleted_from: list[str] = []
        errors: list[str] = []

        if loc_cfg.get("delete_on_media_delete", True) and path:
            try:
                await self.hass.async_add_executor_job(os.remove, path)
                deleted_from.append("Local")
            except OSError as err:
                errors.append(f"Local ({err})")

        remote_targets = [
            ("WebDAV", wd_cfg, self._delete_webdav_file_sync),
            ("FTP", ftp_cfg, self._delete_ftp_file_sync),
            ("Samba", smb_cfg, self._delete_samba_file_sync),
        ]
        for label, cfg, fn in remote_targets:
            if not isinstance(cfg, dict) or not cfg.get("enabled") or not cfg.get("delete_on_media_delete", False):
                continue
            try:
                ok_rem = await self.hass.async_add_executor_job(fn, cfg, safe_name)
                if ok_rem:
                    deleted_from.append(label)
            except Exception as err:  # noqa: BLE001
                _LOGGER.warning("Échec suppression distante %s (%s) : %s", label, safe_name, err)
                errors.append(f"{label} ({err})")

        if not deleted_from and not errors:
            return False, "Média introuvable ou aucune cible de suppression activée."

        detail = f"{safe_name}"
        if deleted_from:
            detail += f" · Supprimé de : {', '.join(deleted_from)}"
        if errors:
            detail += f" · Échecs : {', '.join(errors)}"
        _LOGGER.info("Média supprimé : %s", detail)
        self._notify_entities()
        await self._async_save()
        if errors and not deleted_from:
            return False, detail
        return True, detail

    def _render_announcement_rule(self, rule_key: str, **kwargs: Any) -> str:
        rule = self.tts_rules.get(rule_key)
        if not rule:
            return ""
        template = str(rule.get("template", "")).strip()
        if not template:
            return ""
        room_val = kwargs.get("room")
        if not room_val:
            entity_id = kwargs.get("entity_id")
            if entity_id:
                room_val = self._resolve_area_name(str(entity_id))
            if not room_val:
                room_val = self.trigger_zone_name or "Domicile"
        values: dict[str, Any] = {
            "mode": kwargs.get("mode") if kwargs.get("mode") is not None else "",
            "delay": kwargs.get("delay") if kwargs.get("delay") is not None else 0,
            "actor": kwargs.get("actor") or "utilisateur",
            "sensor": kwargs.get("sensor") or "capteur",
            "room": room_val,
        }
        for key, value in kwargs.items():
            if key not in values and value is not None:
                values[key] = value

        # Remplace les variables {{var}} (interface web) puis {var} (défauts Python)
        # sans risque de KeyError ni d'échappement littéral de {{sensor}}/{{room}}.
        rendered = re.sub(
            r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}",
            lambda m: str(values[m.group(1)]) if m.group(1) in values else m.group(0),
            template,
        )
        rendered = re.sub(
            r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}",
            lambda m: str(values[m.group(1)]) if m.group(1) in values else m.group(0),
            rendered,
        )
        return re.sub(r"\s{2,}", " ", rendered).strip()

    async def async_announce_rule(self, rule_key: str, **kwargs: Any) -> None:
        if not self.tts_enabled:
            return
        rule = self.tts_rules.get(rule_key)
        if not rule or not rule.get("enabled", True):
            return
        message = self._render_announcement_rule(rule_key, **kwargs)
        if message:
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

    async def async_refresh_scripts(self) -> list[dict[str, Any]]:
        """Découvre uniquement les scripts Home Assistant réellement actifs et leurs paramètres d'entrée."""
        ignored_services = {"turn_on", "turn_off", "toggle", "reload"}
        all_services = self.hass.services.async_services()
        script_services_dict = all_services.get("script") if isinstance(all_services, dict) else None
        live_services = (
            {srv for srv in script_services_dict if srv not in ignored_services}
            if isinstance(script_services_dict, dict)
            else set()
        )
        live_states: dict[str, Any] = {}
        for st in self.hass.states.async_all("script"):
            attrs = st.attributes or {}
            srv_slug = st.entity_id.split(".", 1)[1] if "." in st.entity_id else st.entity_id
            # Ignorer les entités fantômes restaurées (scripts supprimés/renommés)
            if attrs.get("restored") is True:
                continue
            if str(st.state).lower() == "unavailable" and srv_slug not in live_services:
                continue
            live_states[st.entity_id] = st

        scripts_map: dict[str, dict[str, Any]] = {}
        try:
            from homeassistant.helpers.service import async_get_all_descriptions

            descriptions = await async_get_all_descriptions(self.hass)
            script_descs = descriptions.get("script", {}) if isinstance(descriptions, dict) else {}
            for srv_name, meta in script_descs.items():
                if srv_name in ignored_services:
                    continue
                eid = f"script.{srv_name}"
                # Exclure les descriptions résiduelles de scripts supprimés ou renommés
                if srv_name not in live_services and eid not in live_states:
                    continue
                st = live_states.get(eid)
                if st is None and (old_st := self.hass.states.get(eid)) is not None and (old_st.attributes or {}).get("restored") is True:
                    continue
                friendly = str(
                    ((st.attributes or {}).get("friendly_name") if st else None)
                    or (meta or {}).get("name")
                    or srv_name.replace("_", " ")
                )
                raw_fields = (meta or {}).get("fields") or {}
                fields_out: list[dict[str, Any]] = []
                if isinstance(raw_fields, dict):
                    for f_key, f_meta in raw_fields.items():
                        if not isinstance(f_meta, dict):
                            continue
                        selector = f_meta.get("selector") if isinstance(f_meta.get("selector"), dict) else {}
                        f_type = "text"
                        options: list[str] = []
                        if "boolean" in selector:
                            f_type = "boolean"
                        elif "number" in selector:
                            f_type = "number"
                        elif "select" in selector and isinstance(selector.get("select"), dict):
                            raw_opts = selector["select"].get("options")
                            if isinstance(raw_opts, list):
                                f_type = "select"
                                for opt in raw_opts:
                                    if isinstance(opt, str):
                                        options.append(opt)
                                    elif isinstance(opt, dict) and "value" in opt:
                                        options.append(str(opt["value"]))
                        default_val = f_meta.get("default")
                        fields_out.append(
                            {
                                "name": str(f_key),
                                "label": str(f_meta.get("name") or f_key),
                                "description": str(f_meta.get("description") or "") or None,
                                "required": bool(f_meta.get("required", False)),
                                "default_value": str(default_val) if default_val is not None else None,
                                "options": options or None,
                                "type": f_type,
                            }
                        )
                scripts_map[eid] = {"entity_id": eid, "name": friendly, "fields": fields_out}
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Impossible de récupérer la description des scripts: %s", err)

        for eid, st in live_states.items():
            if eid not in scripts_map:
                scripts_map[eid] = {
                    "entity_id": eid,
                    "name": str((st.attributes or {}).get("friendly_name") or eid),
                    "fields": [],
                }

        self._available_scripts = sorted(
            scripts_map.values(), key=lambda item: str(item.get("name") or "").lower()
        )
        return self._available_scripts

    def _normalize_field_key(self, text: str) -> str:
        return "".join(
            ch for ch in unicodedata.normalize("NFD", text.lower()) if unicodedata.category(ch) != "Mn"
        )

    def _is_script_message_field(self, field_name: str, field_label: str = "") -> bool:
        n = self._normalize_field_key(field_name)
        l = self._normalize_field_key(field_label)
        return "message" in n or "texte_alerte" in n or n == "msg" or "message" in l

    def _is_script_notif_only_field(self, field_name: str) -> bool:
        n = self._normalize_field_key(field_name)
        return any(
            token in n
            for token in (
                "notification_uniquement",
                "notif_only",
                "notification_seule",
                "notification_only",
                "notif_seule",
                "silencieux",
                "silent",
            )
        )

    def _is_script_speaker_field(self, field_name: str, field_label: str = "") -> bool:
        n = self._normalize_field_key(field_name)
        l = self._normalize_field_key(field_label)
        return (
            "enceinte" in n
            or "speaker" in n
            or "haut_parleur" in n
            or "hautparleur" in n
            or "enceinte" in l
            or "speaker" in l
            or "haut-parleur" in l
            or "haut parleur" in l
        )

    def _resolve_script_speaker_entity(self, raw_value: str) -> str | None:
        raw = str(raw_value or "").strip()
        if not raw:
            return None
        if raw.startswith("media_player."):
            return raw

        raw_lower = raw.lower()
        speakers_pool = (
            self.custom_speakers
            if getattr(self, "custom_speakers", None) is not None
            else self._get_speakers_detail()
        ) or []
        for sp in speakers_pool:
            if not isinstance(sp, dict):
                continue
            sp_name = str(sp.get("name") or "").strip()
            sp_eid = str(sp.get("entity_id") or sp.get("entityId") or "").strip()
            if not sp_eid:
                continue
            if raw == sp_eid or (sp_name and raw_lower == sp_name.lower()):
                return sp_eid

        hass_obj = getattr(self, "hass", None)
        states_obj = getattr(hass_obj, "states", None) if hass_obj is not None else None
        if states_obj is not None and hasattr(states_obj, "async_all"):
            for st in states_obj.async_all("media_player"):
                st_eid = str(getattr(st, "entity_id", "") or "").strip()
                attrs = getattr(st, "attributes", None) or {}
                friendly = str(attrs.get("friendly_name") or "").strip()
                if st_eid and (raw == st_eid or (friendly and raw_lower == friendly.lower())):
                    return st_eid
        return None

    def _build_custom_script_payload(
        self,
        title: str,
        message: str,
        critical: bool = False,
        notification_uniquement: bool | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        for key, val in (self.push_custom_script_params or {}).items():
            if val is None or self._is_script_message_field(str(key)):
                continue
            if isinstance(val, str):
                trimmed = val.strip()
                if not trimmed:
                    low = self._normalize_field_key(str(key))
                    if "titre" in low or "title" in low:
                        payload[key] = title
                    continue
                payload[key] = (
                    trimmed.replace("$TEXTE$", message)
                    .replace("{message}", message)
                    .replace("$TITRE$", title)
                    .replace("{title}", title)
                )
            else:
                payload[key] = val

        # Injecte automatiquement le message, le titre et la priorité dans les champs reconnus du script
        raw_script_id = self.push_custom_script_entity_id.strip()
        canonical_script_id = (
            f"script.{raw_script_id.removeprefix('script.')}" if raw_script_id else ""
        )
        script_meta = next(
            (s for s in self._available_scripts if s.get("entity_id") == canonical_script_id),
            None,
        )
        speaker_keys: set[str] = set()
        if script_meta and script_meta.get("fields"):
            for field in script_meta.get("fields") or []:
                f_name = str(field.get("name") or "")
                f_label = str(field.get("label") or "")
                if not f_name:
                    continue
                norm_fn = self._normalize_field_key(f_name)
                if self._is_script_speaker_field(f_name, f_label):
                    speaker_keys.add(f_name)
                if self._is_script_message_field(f_name, f_label):
                    payload[f_name] = message
                elif norm_fn in ("critical", "critique", "urgent", "urgence"):
                    payload[f_name] = bool(critical)
                elif notification_uniquement is not None and self._is_script_notif_only_field(f_name):
                    payload[f_name] = bool(notification_uniquement)
                elif ("titre" in norm_fn or "title" in norm_fn) and not payload.get(f_name):
                    payload[f_name] = title
        else:
            for key in self.push_custom_script_params or {}:
                key_str = str(key)
                if self._is_script_message_field(key_str):
                    payload[key_str] = message
                elif notification_uniquement is not None and self._is_script_notif_only_field(key_str):
                    payload[key_str] = bool(notification_uniquement)

        for key in list(payload.keys()):
            key_str = str(key)
            if key_str not in speaker_keys and not self._is_script_speaker_field(key_str):
                continue
            raw_speaker = payload.get(key)
            if raw_speaker is None:
                payload.pop(key, None)
                continue
            raw_speaker_str = str(raw_speaker).strip()
            if raw_speaker_str.startswith("media_player."):
                payload[key] = raw_speaker_str
                continue
            resolved_eid = self._resolve_script_speaker_entity(raw_speaker_str)
            if resolved_eid:
                if resolved_eid != raw_speaker_str:
                    _LOGGER.warning(
                        "Champ script '%s' : enceinte '%s' résolue vers '%s' ; réenregistrez la configuration du script.",
                        key_str,
                        raw_speaker_str,
                        resolved_eid,
                    )
                payload[key] = resolved_eid
            else:
                _LOGGER.warning(
                    "Champ script '%s' : enceinte '%s' introuvable dans Sentinelle ; champ omis pour utiliser la valeur par défaut du script.",
                    key_str,
                    raw_speaker_str,
                )
                payload.pop(key, None)
        return payload

    async def _async_send_notify_services(
        self,
        title: str,
        message: str,
        targets: list[str],
        critical: bool = False,
        blocking: bool = False,
        errors_out: list[str] | None = None,
        succeeded_out: list[str] | None = None,
    ) -> int:
        payload: dict[str, Any] = {"title": title, "message": message}
        if critical:
            payload["data"] = {
                "ttl": 0,
                "priority": "high",
                "importance": "high",
                "channel": "alarm_stream",
                "push": {
                    "interruption-level": "critical",
                    "sound": {
                        "name": "default",
                        "critical": 1,
                        "volume": 1.0,
                    },
                },
            }
        sent = 0
        for srv_full in targets:
            clean = str(srv_full or "").strip()
            if not clean:
                continue
            if not clean.startswith("notify."):
                msg = f"Service invalide : {clean}"
                _LOGGER.warning("%s (alerte : %s)", msg, title)
                if errors_out is not None:
                    errors_out.append(msg)
                continue
            srv = clean.removeprefix("notify.")
            if not self.hass.services.has_service("notify", srv):
                msg = f"Service introuvable : {clean}"
                _LOGGER.warning("%s (alerte : %s)", msg, title)
                if errors_out is not None:
                    errors_out.append(msg)
                continue
            try:
                coro = self.hass.services.async_call("notify", srv, payload, blocking=blocking)
                if blocking:
                    await asyncio.wait_for(coro, timeout=15.0)
                else:
                    await coro
                sent += 1
                if succeeded_out is not None:
                    succeeded_out.append(clean)
            except TimeoutError:
                sent += 1
                if succeeded_out is not None:
                    succeeded_out.append(clean)
            except Exception as err:  # noqa: BLE001
                msg = f"{clean} : {err}"
                _LOGGER.warning("Échec d'envoi de notification vers %s (%s) : %s", clean, title, err)
                if errors_out is not None:
                    errors_out.append(msg)
        return sent

    async def _async_call_custom_script(
        self,
        title: str,
        message: str,
        critical: bool = False,
        notification_uniquement: bool | None = None,
        blocking: bool = False,
        error_out: list[str] | None = None,
    ) -> bool:
        script_id = self.push_custom_script_entity_id.strip()
        if not script_id:
            msg = "Aucun script personnalisé sélectionné."
            if error_out is not None:
                error_out.append(msg)
            return False
        srv = script_id.removeprefix("script.")
        if not srv or not self.hass.services.has_service("script", srv):
            msg = f"Script de notification introuvable : {script_id}"
            _LOGGER.warning("%s (alerte : %s)", msg, title)
            if error_out is not None:
                error_out.append(msg)
            return False
        canonical_script_id = f"script.{srv}"
        if not any(
            s.get("entity_id") == canonical_script_id and s.get("fields")
            for s in self._available_scripts
        ):
            try:
                await self.async_refresh_scripts()
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Impossible d'actualiser les scripts HA : %s", err)
        script_data = self._build_custom_script_payload(
            title,
            message,
            critical=critical,
            notification_uniquement=notification_uniquement,
        )
        try:
            coro = self.hass.services.async_call("script", srv, script_data, blocking=blocking)
            if blocking:
                await asyncio.wait_for(coro, timeout=15.0)
            else:
                await coro
            return True
        except TimeoutError:
            return True
        except Exception as err:  # noqa: BLE001
            msg = f"Échec du script {script_id} : {err}"
            _LOGGER.warning("%s (%s)", msg, title)
            if error_out is not None:
                error_out.append(msg)
            return False

    async def async_send_push_to_targets(
        self,
        title: str,
        message: str,
        targets: list[str],
        critical: bool = False,
        force: bool = False,
        enceinte: str | None = None,
        notification_uniquement: bool | None = None,
        tag_alerte: str = "AlarmAlerte",
        prefer_targets: bool = False,
        enqueue_on_fail: bool = True,
    ) -> bool:
        if not self.push_enabled and not force:
            return False

        explicit_targets = [t for t in (targets or []) if t]
        effective_targets = explicit_targets or list(self.notify_services)
        use_script = self.push_notification_mode == "custom_script" and bool(self.push_custom_script_entity_id)

        # Si des destinataires explicites sont demandés (ex: alertes invités hors période),
        # on les notifie directement même lorsque le mode script personnalisé est actif.
        if prefer_targets and explicit_targets:
            sent = await self._async_send_notify_services(title, message, explicit_targets, critical=critical)
            if sent > 0:
                return True
            if use_script and await self._async_call_custom_script(
                title,
                message,
                critical=critical,
                notification_uniquement=notification_uniquement,
            ):
                return True
            _LOGGER.warning("Aucune notification envoyée pour « %s » (destinataires : %s)", title, explicit_targets)
            if enqueue_on_fail:
                self._enqueue_network_push(
                    title,
                    message,
                    explicit_targets,
                    critical=critical,
                    prefer_targets=True,
                    notification_uniquement=notification_uniquement,
                )
            return False

        if use_script and await self._async_call_custom_script(
            title,
            message,
            critical=critical,
            notification_uniquement=notification_uniquement,
        ):
            return True

        if effective_targets:
            sent = await self._async_send_notify_services(title, message, effective_targets, critical=critical)
            if sent > 0:
                return True
            if enqueue_on_fail:
                self._enqueue_network_push(
                    title,
                    message,
                    effective_targets,
                    critical=critical,
                    prefer_targets=prefer_targets,
                    notification_uniquement=notification_uniquement,
                )
            return False

        if use_script and enqueue_on_fail:
            self._enqueue_network_push(
                title,
                message,
                [],
                critical=critical,
                prefer_targets=prefer_targets,
                notification_uniquement=notification_uniquement,
            )
            return False

        _LOGGER.warning("Aucune cible de notification push valide pour « %s ».", title)
        return False

    async def async_send_push(
        self,
        title: str,
        message: str,
        critical: bool = False,
        force: bool = False,
        enceinte: str | None = None,
        notification_uniquement: bool | None = None,
        tag_alerte: str = "AlarmAlerte",
    ) -> None:
        await self.async_send_push_to_targets(
            title,
            message,
            list(self.notify_services),
            critical=critical,
            force=force,
            enceinte=enceinte,
            notification_uniquement=notification_uniquement,
            tag_alerte=tag_alerte,
        )

    def _friendly_name(self, entity_id: str) -> str:
        st = self.hass.states.get(entity_id)
        if st and st.attributes.get("friendly_name"):
            return str(st.attributes["friendly_name"])
        return entity_id

    def _get_speakers_detail(self) -> list[dict[str, Any]]:
        if self.custom_speakers is not None:
            return deepcopy(self.custom_speakers)
        items: list[dict[str, Any]] = []
        for idx, eid in enumerate(self.google_speakers):
            items.append(
                {
                    "id": f"spk_g_{idx}",
                    "name": self._friendly_name(eid),
                    "entity_id": eid,
                    "platform": "google_home",
                    "room": "Maison",
                    "enabled": True,
                    "volume": 70,
                }
            )
        for idx, eid in enumerate(self.alexa_speakers):
            items.append(
                {
                    "id": f"spk_a_{idx}",
                    "name": self._friendly_name(eid),
                    "entity_id": eid,
                    "platform": "alexa",
                    "room": "Maison",
                    "enabled": True,
                    "volume": 70,
                }
            )
        return items

    def _get_cameras_detail(self) -> list[dict[str, Any]]:
        if self.custom_cameras is not None:
            return deepcopy(self.custom_cameras)
        items: list[dict[str, Any]] = []
        for cam in self.cameras:
            items.append(
                {
                    "id": cam,
                    "name": self._friendly_name(cam),
                    "entity_id": cam,
                    "zone": "Domicile",
                }
            )
        return items

    def _get_sirens_detail(self) -> list[dict[str, Any]]:
        if self.custom_sirens is not None:
            items: list[dict[str, Any]] = []
            for s in deepcopy(self.custom_sirens):
                eid = s.get("entity_id", "")
                st = self.hass.states.get(eid)
                s["active"] = self._is_siren_state_active(st)
                s["strobeActive"] = s["active"]
                s["duration_sec"] = int(self.siren_durations.get(eid, s.get("duration_sec", 180)))
                s["durationSec"] = s["duration_sec"]
                s["volume_db"] = int(s.get("volume_db", 95 if s.get("location") == "interior" else 110))
                s["volumeDb"] = s["volume_db"]
                batt, _sig, _sig_unit = self._read_entity_battery_and_signal(eid)
                s["battery"] = batt
                s["tamperOk"] = True
                items.append(s)
            return items
        items: list[dict[str, Any]] = []
        for eid in self.interior_sirens:
            st = self.hass.states.get(eid)
            batt, _sig, _sig_unit = self._read_entity_battery_and_signal(eid)
            active = self._is_siren_state_active(st)
            items.append(
                {
                    "id": eid,
                    "name": self._friendly_name(eid),
                    "entity_id": eid,
                    "location": "interior",
                    "active": active,
                    "strobeActive": active,
                    "duration_sec": int(self.siren_durations.get(eid, 180)),
                    "durationSec": int(self.siren_durations.get(eid, 180)),
                    "volume_db": 95,
                    "volumeDb": 95,
                    "battery": batt,
                    "tamperOk": True,
                }
            )
        for eid in self.exterior_sirens:
            st = self.hass.states.get(eid)
            batt, _sig, _sig_unit = self._read_entity_battery_and_signal(eid)
            active = self._is_siren_state_active(st)
            items.append(
                {
                    "id": eid,
                    "name": self._friendly_name(eid),
                    "entity_id": eid,
                    "location": "exterior",
                    "active": active,
                    "strobeActive": active,
                    "duration_sec": int(self.siren_durations.get(eid, 180)),
                    "durationSec": int(self.siren_durations.get(eid, 180)),
                    "volume_db": 110,
                    "volumeDb": 110,
                    "battery": batt,
                    "tamperOk": True,
                }
            )
        return items

    async def async_handle_ui_action(
        self,
        action: str,
        payload: dict[str, Any],
        user_id: str | None = None,
    ) -> tuple[bool, str]:
        """Point d'entrée unique des actions de l'interface complète React dans Home Assistant."""
        if action == "pin_action":
            act = payload.get("action")
            pin = str(payload.get("pin") or "")
            mode = str(payload.get("mode") or MODE_AWAY)
            if act == "disarm":
                return await self.async_disarm(code=pin, user_id=user_id)
            return await self.async_arm(mode, code=pin, user_id=user_id)

        if action == "rfid_scan":
            uid = str(payload.get("uid") or "")
            raw_mode = str(payload.get("targetMode") or payload.get("target_mode") or "").strip()
            target_mode = raw_mode if raw_mode in ARM_MODES else None
            explicit_action = payload.get("action")
            if explicit_action == "disarm":
                cleaned = uid.strip().upper()
                badge = next(
                    (b for b in self.rfid_badges if b.get("active", True) and str(b.get("uid", "")).strip().upper() == cleaned),
                    None,
                )
                if not badge:
                    return False, f"Badge RFID inconnu : {cleaned}"
                return await self.async_disarm(actor=f"Badge RFID {badge.get('user_name') or badge.get('label') or cleaned}")
            return await self.async_handle_rfid_scan(uid, target_mode)

        if action == "silence_sirens":
            await self.async_silence_sirens(explicit=True)
            await self._async_save()
            return True, "OK"

        if action == "trigger_panic":
            await self.async_trigger("Déclenchement Panic manuel", sensor_name="Bouton Panic", is_24h=True)
            return True, "OK"

        if action == "update_delays":
            exit_d = int(payload.get("exitDelaySec", 15))
            entry_d = int(payload.get("entryDelaySec", 15))
            for m in (MODE_HOME, MODE_AWAY):
                self.mode_configs[m]["exit_delay"] = exit_d
                self.mode_configs[m]["entry_delay"] = entry_d
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_mode_config":
            mode = str(payload.get("mode") or "")
            if mode not in ARM_MODES:
                return False, "Mode invalide"
            cfg = self.mode_configs.setdefault(mode, deepcopy(DEFAULT_MODE_CONFIGS[mode]))
            if "exitDelaySec" in payload:
                cfg["exit_delay"] = int(payload["exitDelaySec"])
            if "entryDelaySec" in payload:
                cfg["entry_delay"] = int(payload["entryDelaySec"])
            if "sirenPolicy" in payload and payload["sirenPolicy"] in (SIREN_ALL, "interior_only", SIREN_SILENT):
                cfg["siren_policy"] = payload["sirenPolicy"]
            if "autoBypassOpen" in payload:
                cfg["auto_bypass_open"] = bool(payload["autoBypassOpen"])
            if isinstance(payload.get("categoryDefaults"), dict):
                merged_defaults = dict(cfg.get("category_defaults", {}))
                for cat, beh in payload["categoryDefaults"].items():
                    if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                        continue
                    if beh in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
                        merged_defaults[cat] = beh
                cfg["category_defaults"] = merged_defaults
                self._prune_redundant_sensor_rules()
            self._append_event("info", "Mode mis à jour", f"Configuration du mode {cfg.get('label', mode)} enregistrée.", "Configuration")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "apply_category_rule":
            mode = str(payload.get("mode") or "")
            category = str(payload.get("category") or "")
            behavior = str(payload.get("behavior") or "")
            if mode not in ARM_MODES or behavior not in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
                return False, "Paramètres invalides"
            if category in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                return False, "Les capteurs techniques et de sabotage sont figés en mode 24h/24 immédiat."
            self.mode_configs.setdefault(mode, deepcopy(DEFAULT_MODE_CONFIGS[mode])).setdefault("category_defaults", {})[category] = behavior
            for eid, cat in self.sensor_categories.items():
                if cat == category:
                    rules = self.sensor_rules.get(eid)
                    if isinstance(rules, dict):
                        rules.pop(mode, None)
                        if not rules:
                            self.sensor_rules.pop(eid, None)
            self._append_event("info", "Règle catégorie appliquée", f"{category} -> {behavior} ({mode}).", "Configuration")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "add_sensor":
            eid = str(payload.get("entityId") or "").strip()
            cat = str(payload.get("category") or CATEGORY_OPENING)
            if not eid:
                return False, "Entité capteur requise."
            self.deleted_sensors.discard(eid)
            raw_room = str(payload.get("room") or "").strip()
            resolved_room = (
                raw_room
                if (raw_room and raw_room.lower() != "home assistant")
                else self._resolve_area_name(eid)
            )
            zid_in = str(payload.get("zoneId") or payload.get("zone_id") or "").strip()
            self.custom_sensors[eid] = {
                "name": str(payload.get("name") or self._friendly_name(eid)),
                "room": resolved_room,
                "category": cat,
                "technical_subtype": payload.get("technicalSubtype") if cat == CATEGORY_TECHNICAL else None,
                "zone_id": zid_in or None,
            }
            if zid_in and any(z["id"] == zid_in for z in self.alarm_zones):
                self.sensor_zones[eid] = zid_in
            elif eid in self.sensor_zones:
                self.sensor_zones.pop(eid, None)
            if cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                self.sensor_rules.pop(eid, None)
            elif isinstance(payload.get("modeRules"), dict):
                overrides = {
                    m: str(beh)
                    for m, beh in payload["modeRules"].items()
                    if m in ARM_MODES
                    and str(beh) in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT)
                    and str(beh) != self._get_category_default_behavior(cat, m)
                }
                if overrides:
                    self.sensor_rules[eid] = overrides
                else:
                    self.sensor_rules.pop(eid, None)
            else:
                self.sensor_rules.pop(eid, None)
            self._build_sensor_catalog()
            self._register_ha_listeners()
            self._append_event("info", "Capteur ajouté", f"{self.custom_sensors[eid]['name']} ({eid})", "Configuration")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_sensor":
            eid = str(payload.get("id") or "")
            self.deleted_sensors.add(eid)
            self.custom_sensors.pop(eid, None)
            self.sensor_categories.pop(eid, None)
            self.sensor_zones.pop(eid, None)
            self._register_ha_listeners()
            self._append_event("info", "Capteur supprimé", eid, "Configuration")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_sensor_zone":
            eid = str(payload.get("id") or "").strip()
            zid = str(payload.get("zoneId") or payload.get("zone_id") or "").strip()
            if not eid:
                return False, "Capteur introuvable."
            if zid and not any(z["id"] == zid for z in self.alarm_zones):
                return False, f"Zone introuvable : {zid}"
            if zid:
                self.sensor_zones[eid] = zid
                if eid in self.custom_sensors:
                    self.custom_sensors[eid]["zone_id"] = zid
            else:
                self.sensor_zones.pop(eid, None)
                if eid in self.custom_sensors:
                    self.custom_sensors[eid]["zone_id"] = None
            z_lbl = self._zone_name(zid) if zid else "Aucune"
            self._append_event("info", "Zone capteur mise à jour", f"{self._friendly_name(eid)} → {z_lbl}.", "Configuration")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "arm_zone":
            zid = str(payload.get("zoneId") or payload.get("zone_id") or payload.get("id") or "").strip()
            mode = str(payload.get("mode") or MODE_AWAY).strip()
            bypass = bool(payload.get("bypass", False))
            code = payload.get("code") if payload.get("code") is not None else payload.get("pin")
            rfid_uid = payload.get("rfidUid") if payload.get("rfidUid") is not None else payload.get("rfid_uid")
            return await self.async_arm_zone(
                zid,
                mode,
                actor=None,
                bypass=bypass,
                code=str(code) if code is not None else None,
                rfid_uid=str(rfid_uid) if rfid_uid is not None else None,
                user_id=user_id,
            )

        if action == "disarm_zone":
            zid = str(payload.get("zoneId") or payload.get("zone_id") or payload.get("id") or "").strip()
            code = payload.get("code") if payload.get("code") is not None else payload.get("pin")
            rfid_uid = payload.get("rfidUid") if payload.get("rfidUid") is not None else payload.get("rfid_uid")
            return await self.async_disarm_zone(
                zid,
                actor=None,
                code=str(code) if code is not None else None,
                rfid_uid=str(rfid_uid) if rfid_uid is not None else None,
                user_id=user_id,
            )

        if action == "update_sensor_mode_rules":
            eid = str(payload.get("id") or "")
            if self.sensor_categories.get(eid) in (CATEGORY_TECHNICAL, CATEGORY_TAMPER):
                return False, "Les capteurs techniques et de sabotage sont figés en mode 24h/24 immédiat."
            rules = payload.get("modeRules") or {}
            if eid and isinstance(rules, dict):
                cat = self.sensor_categories.get(eid, CATEGORY_OPENING)
                for m, beh in rules.items():
                    if m in ARM_MODES and beh in (BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT):
                        if beh == self._get_category_default_behavior(cat, m):
                            existing = self.sensor_rules.get(eid)
                            if isinstance(existing, dict):
                                existing.pop(m, None)
                                if not existing:
                                    self.sensor_rules.pop(eid, None)
                        else:
                            self.sensor_rules.setdefault(eid, {})[m] = beh
                self._notify_entities()
                await self._async_save()
            return True, "OK"

        if action == "bypass_sensor":
            eid = str(payload.get("id") or "")
            if eid in self.bypassed_sensors:
                self.bypassed_sensors.remove(eid)
            else:
                self.bypassed_sensors.add(eid)
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "trigger_sensor":
            eid = str(payload.get("id") or "")
            active = bool(payload.get("active", True))
            if active:
                self.simulated_open_sensors.add(eid)
                await self._async_handle_sensor_triggered(eid)
            else:
                self.simulated_open_sensors.discard(eid)
                self._notify_entities()
            return True, "OK"

        if action == "add_pin":
            name = str(payload.get("name") or "").strip()
            code = str(payload.get("code") or "").strip()
            role = str(payload.get("role") or "resident")
            if role not in ("admin", "resident", "invite"):
                role = "resident"
            if not name or not _is_valid_pin_format(code):
                return False, "Nom et code PIN numérique (4 à 8 chiffres) requis."
            if self._is_pin_in_use(code):
                return False, "Ce code PIN est déjà utilisé."
            self.pin_users.append(
                {
                    "id": f"pin_{int(datetime.now().timestamp() * 1000)}",
                    "name": name,
                    "code": _hash_pin(code),
                    "code_enc": _encrypt_pin_for_admin(code, self._pin_cipher_key),
                    "role": role,
                    "active": True,
                }
            )
            self._append_event("info", "Utilisateur PIN ajouté", name, "Sécurité", "pin_auth")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_pin":
            pid = str(payload.get("id") or "")
            target = next(
                (u for idx, u in enumerate(self.pin_users) if str(u.get("id") or f"pin_{idx}") == pid),
                None,
            )
            if not target:
                return False, "Utilisateur introuvable."
            if "name" in payload:
                new_name = str(payload.get("name") or "").strip()
                if not new_name:
                    return False, "Le nom est requis."
                target["name"] = new_name
            raw_code = str(payload.get("code") or "").strip()
            if raw_code and raw_code != "******":
                if not _is_valid_pin_format(raw_code):
                    return False, "Le code PIN doit contenir entre 4 et 8 chiffres."
                if self._is_pin_in_use(raw_code, exclude_pin_id=pid):
                    return False, "Ce code PIN est déjà utilisé."
                target["code"] = _hash_pin(raw_code)
                target["code_enc"] = _encrypt_pin_for_admin(raw_code, self._pin_cipher_key)
            if "role" in payload:
                new_role = str(payload.get("role") or "").strip()
                if new_role in ("admin", "resident", "invite"):
                    target["role"] = new_role
            self._append_event(
                "info",
                f"Utilisateur PIN modifié : {target.get('name', 'Utilisateur')}",
                "Informations ou code PIN mis à jour par l'administrateur.",
                "Sécurité & Accès",
                "pin_auth",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "toggle_pin":
            pid = str(payload.get("id") or "")
            target = next(
                (u for idx, u in enumerate(self.pin_users) if str(u.get("id") or f"pin_{idx}") == pid),
                None,
            )
            if not target:
                return False, "Utilisateur introuvable."
            currently_active = bool(target.get("active", True))
            if currently_active:
                active_count = sum(1 for u in self.pin_users if bool(u.get("active", True)))
                if active_count <= 1:
                    return False, "Au moins un code PIN actif doit être conservé."
            target["active"] = not currently_active
            self._append_event(
                "info",
                f"Code PIN {'activé' if target['active'] else 'suspendu'} : {target.get('name', 'Utilisateur')}",
                "Statut modifié par l'administrateur.",
                "Sécurité & Accès",
                "pin_auth",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_pin":
            pid = str(payload.get("id") or "")
            target = next(
                (u for idx, u in enumerate(self.pin_users) if str(u.get("id") or f"pin_{idx}") == pid),
                None,
            )
            if not target:
                return False, "Utilisateur introuvable."
            remaining_active = sum(
                1
                for idx, u in enumerate(self.pin_users)
                if str(u.get("id") or f"pin_{idx}") != pid and bool(u.get("active", True))
            )
            if remaining_active < 1:
                return False, "Au moins un code PIN actif doit être conservé."
            self.pin_users = [
                u for idx, u in enumerate(self.pin_users)
                if str(u.get("id") or f"pin_{idx}") != pid
            ]
            self._append_event(
                "info",
                f"Utilisateur PIN supprimé : {target.get('name', 'Utilisateur')}",
                "Code supprimé de la centrale.",
                "Sécurité & Accès",
                "pin_auth",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_guest_recipients":
            raw_list = payload.get("recipients")
            self.guest_alert_recipients = (
                [str(r).strip() for r in raw_list if str(r).strip()]
                if isinstance(raw_list, list)
                else []
            )
            self._append_event(
                "info",
                "Destinataires alertes invités mis à jour",
                f"{len(self.guest_alert_recipients)} destinataire(s) sélectionné(s).",
                "Sécurité & Accès",
                "pin_auth",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "add_guest":
            self._purge_expired_guests()
            name = str(payload.get("name") or "").strip()
            code = str(payload.get("code") or "").strip()
            if not name or not _is_valid_pin_format(code):
                return False, "Nom et code PIN numérique (4 à 8 chiffres) requis."
            if self._is_pin_in_use(code):
                return False, "Ce code PIN est déjà utilisé."
            cat = str(payload.get("category") or "friend")
            if cat not in ("friend", "cleaner", "babysitter", "works", "family"):
                cat = "friend"
            today_str = datetime.now().strftime("%Y-%m-%d")
            valid_from = str(payload.get("validFrom") or payload.get("valid_from") or today_str)
            valid_to = str(payload.get("validTo") or payload.get("valid_to") or valid_from)
            if valid_to < valid_from:
                return False, "La date de fin doit être postérieure ou égale à la date de début."
            raw_days = payload.get("days")
            days = [int(d) for d in raw_days if 0 <= int(d) <= 6] if isinstance(raw_days, list) else [1, 2, 3, 4, 5, 6, 0]
            guest = {
                "id": f"guest_{int(datetime.now().timestamp() * 1000)}",
                "name": name,
                "code": _hash_pin(code),
                "code_enc": _encrypt_pin_for_admin(code, self._pin_cipher_key),
                "category": cat,
                "delete_after_first_disarm": bool(payload.get("deleteAfterFirstDisarm") or payload.get("delete_after_first_disarm")),
                "valid_from": valid_from,
                "valid_to": valid_to,
                "time_from": str(payload.get("timeFrom") or payload.get("time_from") or "").strip(),
                "time_to": str(payload.get("timeTo") or payload.get("time_to") or "").strip(),
                "days": days,
                "active": True,
                "created_at": datetime.now().isoformat(),
            }
            self.guest_users.append(guest)
            self._append_event(
                "info",
                f"Invité ajouté : {name}",
                f"{self._guest_category_label(cat)} · Du {valid_from} au {valid_to}.",
                "Sécurité & Accès",
                "pin_auth",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_guest":
            self._purge_expired_guests()
            gid = str(payload.get("id") or "")
            patch = payload.get("patch") if isinstance(payload.get("patch"), dict) else payload
            target = next((g for g in self.guest_users if g.get("id") == gid), None)
            if not target:
                return False, "Invité introuvable."
            if "name" in patch and str(patch["name"]).strip():
                target["name"] = str(patch["name"]).strip()
            new_code = str(patch.get("code") or "").strip()
            if new_code and new_code != "******":
                if not _is_valid_pin_format(new_code):
                    return False, "Le code PIN doit contenir entre 4 et 8 chiffres."
                if self._is_pin_in_use(new_code, exclude_guest_id=gid):
                    return False, "Ce code PIN est déjà utilisé."
                target["code"] = _hash_pin(new_code)
                target["code_enc"] = _encrypt_pin_for_admin(new_code, self._pin_cipher_key)
            if "category" in patch and str(patch["category"]) in ("friend", "cleaner", "babysitter", "works", "family"):
                target["category"] = str(patch["category"])
            if "deleteAfterFirstDisarm" in patch or "delete_after_first_disarm" in patch:
                target["delete_after_first_disarm"] = bool(
                    patch.get("deleteAfterFirstDisarm") if "deleteAfterFirstDisarm" in patch else patch.get("delete_after_first_disarm")
                )
            if "validFrom" in patch or "valid_from" in patch:
                target["valid_from"] = str(patch.get("validFrom") or patch.get("valid_from") or "")
            if "validTo" in patch or "valid_to" in patch:
                target["valid_to"] = str(patch.get("validTo") or patch.get("valid_to") or "")
            if target.get("valid_to", "") < target.get("valid_from", ""):
                return False, "La date de fin doit être postérieure ou égale à la date de début."
            if "timeFrom" in patch or "time_from" in patch:
                target["time_from"] = str(patch.get("timeFrom") if "timeFrom" in patch else patch.get("time_from") or "").strip()
            if "timeTo" in patch or "time_to" in patch:
                target["time_to"] = str(patch.get("timeTo") if "timeTo" in patch else patch.get("time_to") or "").strip()
            if isinstance(patch.get("days"), list):
                target["days"] = [int(d) for d in patch["days"] if 0 <= int(d) <= 6]
            if "active" in patch:
                target["active"] = bool(patch["active"])
            self._append_event("info", f"Invité modifié : {target.get('name')}", "Configuration invité mise à jour.", "Sécurité & Accès", "pin_auth")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_guest":
            gid = str(payload.get("id") or "")
            self.guest_users = [g for g in self.guest_users if g.get("id") != gid]
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_duress":
            raw_code = str(payload.get("code") or "").strip()
            if "code" in payload and raw_code and raw_code != "******":
                if not _is_valid_pin_format(raw_code):
                    return False, "Le code sous contrainte doit contenir entre 4 et 8 chiffres."
                if self._is_pin_in_use(raw_code, exclude_duress=True):
                    return False, "Ce code PIN est déjà utilisé."
                hashed_duress = _hash_pin(raw_code)
                self.duress_code = hashed_duress
                self.duress_config["code"] = hashed_duress
            if "enabled" in payload:
                self.duress_config["enabled"] = bool(payload["enabled"])
            if isinstance(payload.get("alertChannels"), dict):
                self.duress_config["alert_channels"] = {
                    "push": bool(payload["alertChannels"].get("push", True)),
                    "other": bool(payload["alertChannels"].get("other", False)),
                }
            if "otherNote" in payload:
                self.duress_config["other_note"] = str(payload["otherNote"] or "")
            self._append_event(
                "info",
                "Code de désactivation sous contrainte mis à jour",
                "Configuration de contrainte enregistrée.",
                "Sécurité & Accès",
                "pin_auth",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "add_rfid":
            uid = str(payload.get("uid") or "").strip().upper()
            label = str(payload.get("label") or "").strip()
            user_name = str(payload.get("userName") or "Résident").strip()
            raw_target_mode = str(payload.get("targetMode") or payload.get("target_mode") or MODE_AWAY).strip()
            target_mode = raw_target_mode if raw_target_mode in ARM_MODES else MODE_AWAY
            if not uid:
                return False, "UID RFID requis."
            self.rfid_badges.append(
                {
                    "id": f"rfid_{int(datetime.now().timestamp() * 1000)}",
                    "uid": uid,
                    "label": label or f"Badge {uid[:6]}",
                    "user_name": user_name,
                    "target_mode": target_mode,
                    "active": True,
                    "scan_count": 0,
                }
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_rfid":
            rid = str(payload.get("id") or "")
            raw_target_mode = str(payload.get("targetMode") or payload.get("target_mode") or "").strip()
            for idx, b in enumerate(self.rfid_badges):
                bid = b.get("id") or f"rfid_{idx}"
                if bid == rid:
                    if raw_target_mode in ARM_MODES:
                        b["target_mode"] = raw_target_mode
                    break
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "toggle_rfid":
            rid = str(payload.get("id") or "")
            for idx, b in enumerate(self.rfid_badges):
                bid = b.get("id") or f"rfid_{idx}"
                if bid == rid:
                    b["active"] = not bool(b.get("active", True))
                    break
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_rfid":
            rid = str(payload.get("id") or "")
            self.rfid_badges = [
                b for idx, b in enumerate(self.rfid_badges)
                if (b.get("id") or f"rfid_{idx}") != rid
            ]
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "add_speaker":
            speakers = self._get_speakers_detail()
            speakers.append(
                {
                    "id": f"spk_{int(datetime.now().timestamp() * 1000)}",
                    "name": str(payload.get("name") or payload.get("entityId") or "Enceinte"),
                    "entity_id": str(payload.get("entityId") or ""),
                    "platform": str(payload.get("platform") or "google_home"),
                    "room": str(payload.get("room") or "Maison"),
                    "enabled": True,
                    "volume": int(payload.get("volume", 70)),
                }
            )
            self.custom_speakers = speakers
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_speaker":
            sid = str(payload.get("id") or "")
            patch = payload.get("patch") or {}
            speakers = self._get_speakers_detail()
            for spk in speakers:
                if spk["id"] == sid:
                    for src_k, dst_k in (
                        ("enabled", "enabled"),
                        ("volume", "volume"),
                        ("name", "name"),
                        ("entityId", "entity_id"),
                        ("platform", "platform"),
                        ("room", "room"),
                    ):
                        if src_k in patch:
                            spk[dst_k] = patch[src_k]
            self.custom_speakers = speakers
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_speaker":
            sid = str(payload.get("id") or "")
            self.custom_speakers = [s for s in self._get_speakers_detail() if s["id"] != sid]
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_tts_rule":
            rid = str(payload.get("id") or "")
            patch = payload.get("patch") or {}
            if rid in self.tts_rules:
                if "enabled" in patch:
                    self.tts_rules[rid]["enabled"] = bool(patch["enabled"])
                if "template" in patch:
                    self.tts_rules[rid]["template"] = str(patch["template"])
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "announce_tts":
            msg = str(payload.get("message") or "").strip()
            await self.async_announce_tts(msg)
            self._append_event("info", "Annonce TTS diffusée", msg, "TTS", "tts_announcement")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "toggle_siren":
            eid = str(payload.get("id") or "")
            st = self.hass.states.get(eid)
            is_on = self._is_siren_state_active(st)
            if is_on:
                self._cancel_siren_timer(eid)
                self._active_sirens.discard(eid)
                await self._async_call_siren_service(eid, False)
                self._append_event(
                    "info",
                    f"{self._friendly_name(eid)} arrêtée manuellement",
                    "Sirène désactivée depuis l'interface.",
                    eid,
                    "siren",
                )
            else:
                await self._async_call_siren_service(eid, True)
                self._active_sirens.add(eid)
                self._schedule_siren_auto_stop(eid)
                self._append_event(
                    "info",
                    f"{self._friendly_name(eid)} activée manuellement",
                    f"Sirène activée (arrêt auto dans {int(self.siren_durations.get(eid, 180))}s).",
                    eid,
                    "siren",
                )
            self._notify_entities()
            return True, "OK"

        if action == "update_siren_duration":
            eid = str(payload.get("id") or "")
            dur = max(10, min(1800, int(payload.get("durationSec", 180))))
            self.siren_durations[eid] = dur
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "toggle_camera":
            cid = str(payload.get("id") or "")
            field = str(payload.get("field") or "")
            cur = self.camera_overrides.setdefault(cid, {})
            cur[field] = not bool(cur.get(field, False))
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "add_camera":
            cameras = self._get_cameras_detail()
            cid = str(payload.get("entityId") or payload.get("id") or f"camera_{int(datetime.now().timestamp() * 1000)}")
            rec_modes = payload.get("recordingModes") or payload.get("recording_modes") or {
                "armed_home": False,
                "armed_away": True,
                "armed_night": True,
                "disarmed": False,
            }
            motion_sensor_eid = str(payload.get("motionSensorEntityId") or payload.get("motion_sensor_entity_id") or "").strip()
            capture_mode = self._normalize_capture_mode(payload.get("captureMode") or payload.get("capture_mode"))
            fallback_rec = bool(payload.get("fallbackRecordOnZoneAlarm") or payload.get("fallback_record_on_zone_alarm"))
            cameras.append(
                {
                    "id": cid,
                    "name": str(payload.get("name") or self._friendly_name(cid)),
                    "entity_id": str(payload.get("entityId") or cid),
                    "zone": str(payload.get("zone") or "Domicile"),
                    "motion_sensor_entity_id": motion_sensor_eid,
                    "recording_modes": dict(rec_modes),
                    "capture_mode": capture_mode,
                    "fallback_record_on_zone_alarm": fallback_rec,
                }
            )
            self.custom_cameras = cameras
            ov = self.camera_overrides.setdefault(cid, {})
            ov["recording_modes"] = dict(rec_modes)
            ov["capture_mode"] = capture_mode
            ov["fallback_record_on_zone_alarm"] = fallback_rec
            self._register_ha_listeners()
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_camera":
            cid = str(payload.get("id") or "")
            patch = payload.get("patch") or payload
            cameras = self._get_cameras_detail()
            for cam in cameras:
                if cam.get("id") == cid or cam.get("entity_id") == cid:
                    if "name" in patch:
                        cam["name"] = str(patch["name"])
                    if "entityId" in patch or "entity_id" in patch:
                        cam["entity_id"] = str(patch.get("entityId") or patch.get("entity_id"))
                    if "zone" in patch:
                        cam["zone"] = str(patch["zone"])
                    if "motionSensorEntityId" in patch or "motion_sensor_entity_id" in patch:
                        cam["motion_sensor_entity_id"] = str(
                            patch.get("motionSensorEntityId")
                            if "motionSensorEntityId" in patch
                            else patch.get("motion_sensor_entity_id")
                            or ""
                        ).strip()
                    if "captureMode" in patch or "capture_mode" in patch:
                        raw_cm = patch.get("captureMode") if "captureMode" in patch else patch.get("capture_mode")
                        cm = self._normalize_capture_mode(raw_cm)
                        cam["capture_mode"] = cm
                        self.camera_overrides.setdefault(cam.get("entity_id") or cid, {})["capture_mode"] = cm
                    if "fallbackRecordOnZoneAlarm" in patch or "fallback_record_on_zone_alarm" in patch:
                        fb = bool(
                            patch.get("fallbackRecordOnZoneAlarm")
                            if "fallbackRecordOnZoneAlarm" in patch
                            else patch.get("fallback_record_on_zone_alarm")
                        )
                        cam["fallback_record_on_zone_alarm"] = fb
                        self.camera_overrides.setdefault(cam.get("entity_id") or cid, {})["fallback_record_on_zone_alarm"] = fb
                    if isinstance(patch.get("recordingModes"), dict) or isinstance(patch.get("recording_modes"), dict):
                        incoming_modes = patch.get("recordingModes") or patch.get("recording_modes")
                        cur_modes = dict(cam.get("recording_modes") or self.camera_overrides.get(cam.get("entity_id") or cid, {}).get("recording_modes") or {
                            "armed_home": False,
                            "armed_away": True,
                            "armed_night": True,
                            "disarmed": False,
                        })
                        for mk in ("armed_home", "armed_away", "armed_night", "disarmed"):
                            if mk in incoming_modes:
                                cur_modes[mk] = bool(incoming_modes[mk])
                        cam["recording_modes"] = cur_modes
                        self.camera_overrides.setdefault(cam.get("entity_id") or cid, {})["recording_modes"] = cur_modes
            self.custom_cameras = cameras
            self._register_ha_listeners()
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_camera":
            cid = str(payload.get("id") or "")
            self.custom_cameras = [c for c in self._get_cameras_detail() if c.get("id") != cid and c.get("entity_id") != cid]
            self._register_ha_listeners()
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "add_siren":
            sirens = self._get_sirens_detail()
            sid = str(payload.get("entityId") or payload.get("id") or f"siren_{int(datetime.now().timestamp() * 1000)}")
            dur = max(10, min(1800, int(payload.get("durationSec") or payload.get("duration_sec") or 180)))
            vol = int(payload.get("volumeDb") or payload.get("volume_db") or (95 if payload.get("location") == "interior" else 110))
            sirens.append(
                {
                    "id": sid,
                    "name": str(payload.get("name") or self._friendly_name(sid)),
                    "entity_id": str(payload.get("entityId") or sid),
                    "location": str(payload.get("location") or "interior"),
                    "duration_sec": dur,
                    "durationSec": dur,
                    "volume_db": vol,
                    "volumeDb": vol,
                    "battery": None,
                    "active": False,
                }
            )
            self.custom_sirens = sirens
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_siren":
            sid = str(payload.get("id") or "")
            patch = payload.get("patch") or payload
            sirens = self._get_sirens_detail()
            for s in sirens:
                if s.get("id") == sid or s.get("entity_id") == sid:
                    if "name" in patch:
                        s["name"] = str(patch["name"])
                    if "entityId" in patch or "entity_id" in patch:
                        s["entity_id"] = str(patch.get("entityId") or patch.get("entity_id"))
                    if "location" in patch:
                        s["location"] = str(patch["location"])
                    if "durationSec" in patch or "duration_sec" in patch:
                        dur = max(10, min(1800, int(patch.get("durationSec") or patch.get("duration_sec") or 180)))
                        s["duration_sec"] = dur
                        s["durationSec"] = dur
                        self.siren_durations[s["entity_id"]] = dur
                    if "volumeDb" in patch or "volume_db" in patch:
                        s["volume_db"] = int(patch.get("volumeDb") or patch.get("volume_db"))
                        s["volumeDb"] = s["volume_db"]
            self.custom_sirens = sirens
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "delete_siren":
            sid = str(payload.get("id") or "")
            self.custom_sirens = [s for s in self._get_sirens_detail() if s.get("id") != sid and s.get("entity_id") != sid]
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_zones_persons":
            if "homeZoneId" in payload:
                self.custom_home_zone = str(payload["homeZoneId"])
            zones_changed = False
            if isinstance(payload.get("alarmZones"), list):
                self.alarm_zones = self._normalize_alarm_zones(payload["alarmZones"])
                self._ensure_zone_states()
                zones_changed = True
            if isinstance(payload.get("selectedZones"), list):
                self.custom_zones = [str(z) for z in payload["selectedZones"]]
            if isinstance(payload.get("selectedPersons"), list):
                self.custom_persons = [str(p) for p in payload["selectedPersons"]]
            if zones_changed:
                await self._async_sync_zone_entities()
            self._register_ha_listeners()
            await self._async_evaluate_geolocation()
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "simulate_person":
            eid = str(payload.get("entityId") or payload.get("entity_id") or "").strip()
            if not eid:
                return False, "Personne introuvable."
            away = bool(payload.get("away", False))
            target_state = "not_home" if away else "home"

            # Mémorise l'état réel précédent pour que la notification de sortie fonctionne dès la 1re simulation
            prev_away = not self._is_person_at_home(eid)
            self._person_away_state[eid] = prev_away

            self.simulated_persons[eid] = target_state
            self._sim_person_ignore_until[eid] = time.monotonic() + 5.0

            pname = self._friendly_name(eid)
            self._append_event(
                "info",
                f"Présence simulée : {pname}",
                "Absent (hors domicile)" if away else "Présent à la maison",
                eid,
                "ha_sync",
            )
            tracked = self.persons
            if not tracked:
                self._append_event(
                    "warning",
                    "Géolocalisation : aucune personne suivie",
                    "Cochez au moins une personne dans Paramètres → Zones & Personnes pour activer l'armement automatique.",
                    "Logique Géolocalisation",
                    "state_change",
                )
            elif eid not in tracked:
                self._append_event(
                    "warning",
                    f"Géolocalisation : {pname} non suivie",
                    "Cette personne n'est pas cochée dans Paramètres → Zones & Personnes et n'est pas prise en compte pour l'armement automatique.",
                    "Logique Géolocalisation",
                    "state_change",
                )
            geo_msg = await self._async_evaluate_geolocation()
            self._notify_entities()
            await self._async_save()
            return True, geo_msg

        if action == "clear_person_simulation":
            eid = str(payload.get("entityId") or payload.get("entity_id") or "").strip()
            if not eid:
                return False, "Personne introuvable."
            self.simulated_persons.pop(eid, None)
            self._sim_person_ignore_until.pop(eid, None)
            pname = self._friendly_name(eid)
            self._append_event(
                "info",
                f"Simulation réinitialisée : {pname}",
                "Retour au suivi réel Home Assistant.",
                eid,
                "ha_sync",
            )
            geo_msg = await self._async_evaluate_geolocation()
            self._notify_entities()
            await self._async_save()
            return True, geo_msg

        if action == "update_logics":
            mapped = {}
            keymap = {
                "intrusionConfirmationEnabled": "intrusion_confirmation_enabled",
                "intrusionConfirmationDelaySec": "intrusion_confirmation_delay_sec",
                "bypassOpenSensors": "bypass_open_sensors",
                "disarmAfterTrigger": "disarm_after_trigger",
                "disarm_after_trigger": "disarm_after_trigger",
                "geoAutoArmEnabled": "geo_auto_arm_enabled",
                "geoReminderDistanceMeters": "geo_reminder_distance_meters",
                "geoAutoDisarmEnabled": "geo_auto_disarm_enabled",
                "geoLeaveNotifyEnabled": "geo_leave_notify_enabled",
                "jammingDetectionEnabled": "jamming_detection_enabled",
                "jamming_detection_enabled": "jamming_detection_enabled",
                "jammingThresholdCount": "jamming_threshold_count",
                "jamming_threshold_count": "jamming_threshold_count",
                "jammingThresholdPercent": "jamming_threshold_percent",
                "jamming_threshold_percent": "jamming_threshold_percent",
                "jammingTriggerAlarmWhenArmed": "jamming_trigger_alarm_when_armed",
                "jamming_trigger_alarm_when_armed": "jamming_trigger_alarm_when_armed",
                "powerMonitorEntityId": "power_monitor_entity_id",
                "power_monitor_entity_id": "power_monitor_entity_id",
                "powerMonitorBatteryEntityId": "power_monitor_battery_entity_id",
                "power_monitor_battery_entity_id": "power_monitor_battery_entity_id",
                "heartbeatEnabled": "heartbeat_enabled",
                "heartbeat_enabled": "heartbeat_enabled",
                "heartbeatIntervalHours": "heartbeat_interval_hours",
                "heartbeat_interval_hours": "heartbeat_interval_hours",
                "weeklySelftestEnabled": "weekly_selftest_enabled",
                "weekly_selftest_enabled": "weekly_selftest_enabled",
                "weeklySelftestDay": "weekly_selftest_day",
                "weekly_selftest_day": "weekly_selftest_day",
                "weeklySelftestTime": "weekly_selftest_time",
                "weekly_selftest_time": "weekly_selftest_time",
                "schedules": "schedules",
                "triggerActions": "trigger_actions",
                "trigger_actions": "trigger_actions",
            }
            for k, target_k in keymap.items():
                if k in payload:
                    mapped[target_k] = payload[k]
            await self.async_set_logics(mapped)
            return True, "OK"

        if action == "test_trigger_action":
            eid = str(payload.get("entityId") or payload.get("entity_id") or "").strip().lower()
            ok, msg = await self._async_call_single_trigger_action(eid, blocking=True)
            self._append_event(
                "info" if ok else "warning",
                "Test action sur déclenchement" if ok else "Échec test action sur déclenchement",
                msg,
                "Logiques",
            )
            self._notify_entities()
            await self._async_save()
            return ok, msg

        if action == "update_keypads_config":
            if "physicalKeypadsEnabled" in payload:
                self.physical_keypads_enabled = bool(payload["physicalKeypadsEnabled"])
            if isinstance(payload.get("selectedKeypads"), list):
                self.selected_keypads = [
                    str(k).strip() for k in payload["selectedKeypads"] if str(k).strip()
                ]
            self._append_event(
                "info",
                "Claviers physiques mis à jour",
                f"Activé : {'Oui' if self.physical_keypads_enabled else 'Non'} · {len(self.selected_keypads)} clavier(s).",
                "Capteurs",
                "ha_sync",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "update_push_config":
            if "pushMobileEnabled" in payload:
                self.push_enabled = bool(payload["pushMobileEnabled"])
            if isinstance(payload.get("notifyServices"), list):
                self.custom_notify_services = [
                    str(s).strip() for s in payload["notifyServices"] if str(s).strip()
                ]
            if payload.get("pushNotificationMode") in ("default", "custom_script"):
                self.push_notification_mode = str(payload["pushNotificationMode"])
            if "pushCustomScriptEntityId" in payload:
                self.push_custom_script_entity_id = str(payload.get("pushCustomScriptEntityId") or "").strip()
            if isinstance(payload.get("pushCustomScriptParams"), dict):
                self.push_custom_script_params = deepcopy(payload["pushCustomScriptParams"])
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "test_push":
            if self.push_notification_mode == "custom_script":
                script_id = self.push_custom_script_entity_id.strip()
                if not script_id:
                    return False, "Aucun script de notification personnalisé sélectionné."
                errors: list[str] = []
                ok = await self._async_call_custom_script(
                    "Test Sentinelle",
                    "Test de notification envoyé via le script personnalisé.",
                    critical=False,
                    notification_uniquement=True,
                    blocking=True,
                    error_out=errors,
                )
                if not ok:
                    err_detail = " · ".join(errors) or f"Impossible d'exécuter {script_id}."
                    self._append_event(
                        "warning",
                        "Échec de la notification de test",
                        err_detail,
                        script_id,
                        "push_sent",
                    )
                    self._notify_entities()
                    await self._async_save()
                    return False, err_detail
                msg_ok = f"Notification de test envoyée via {script_id}."
                self._append_event(
                    "info",
                    "Notification de test envoyée",
                    f"Script : {script_id}.",
                    script_id,
                    "push_sent",
                )
                self._notify_entities()
                await self._async_save()
                return True, msg_ok

            targets = list(self.notify_services)
            if not targets:
                return False, "Aucun périphérique notify.mobile_app sélectionné."
            errors = []
            succeeded: list[str] = []
            sent = await self._async_send_notify_services(
                "Test Sentinelle",
                "Notification notify.mobile_app de test envoyée depuis Home Assistant.",
                targets,
                critical=False,
                blocking=True,
                errors_out=errors,
                succeeded_out=succeeded,
            )
            if sent == 0:
                err_detail = " · ".join(errors) or "Aucun service notify.mobile_app valide."
                self._append_event(
                    "warning",
                    "Échec de la notification mobile_app de test",
                    err_detail,
                    "notify.mobile_app",
                    "push_sent",
                )
                self._notify_entities()
                await self._async_save()
                return False, err_detail
            msg_ok = f"Notification de test envoyée vers : {', '.join(succeeded)}."
            if errors:
                msg_ok += f" (Échec : {' · '.join(errors)})"
            self._append_event(
                "info",
                "Notification mobile_app de test envoyée",
                f"Cibles : {', '.join(succeeded)}." + (f" · Échecs : {' · '.join(errors)}" if errors else ""),
                "notify.mobile_app",
                "push_sent",
            )
            self._notify_entities()
            await self._async_save()
            return True, msg_ok

        if action == "set_language":
            self.language = str(payload.get("language") or "fr")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "clear_events":
            self.events = []
            self._append_event("info", "Journal effacé", "Historique sécurité réinitialisé par l’administrateur.", "Sentinelle")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "clear_diagnostic_events":
            self.diagnostic_events = []
            self._append_diagnostic("info", "Diagnostic effacé", "Journal technique réinitialisé par l’administrateur.", "Sentinelle")
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "flush_network_queue":
            res = await self.async_flush_network_queue()
            return True, f"File traitée : {res['sent_pushes']} push, {res['sent_uploads']} upload(s), {res['remaining']} restant(s)."

        if action == "run_selftest":
            res = await self.async_run_selftest(notify=bool(payload.get("notify", True)))
            return res["status"] == "ok", str(res.get("summary") or "Auto-test terminé")

        if action == "export_security_journal":
            ok, msg, _path = await self.async_export_security_journal()
            return ok, msg

        if action == "update_storage_config":
            local_in = payload.get("local") if isinstance(payload.get("local"), dict) else {}
            webdav_in = payload.get("webdav") if isinstance(payload.get("webdav"), dict) else {}
            ftp_in = payload.get("ftp") if isinstance(payload.get("ftp"), dict) else {}
            samba_in = payload.get("samba") if isinstance(payload.get("samba"), dict) else {}

            cur_loc = self.storage_config["local"]
            cur_wd = self.storage_config["webdav"]
            cur_ftp = self.storage_config["ftp"]
            cur_smb = self.storage_config.setdefault(
                "samba",
                {
                    "enabled": False,
                    "host": "",
                    "port": 445,
                    "share": "",
                    "domain": "",
                    "username": "",
                    "password": "",
                    "remote_folder": "/sentinelle",
                },
            )

            def _apply_ret(src_in: dict[str, Any], dst: dict[str, Any]) -> None:
                if "maxFiles" in src_in or "max_files" in src_in:
                    try:
                        val = src_in.get("maxFiles") if "maxFiles" in src_in else src_in.get("max_files")
                        dst["max_files"] = max(20, min(5000, int(val if val is not None else 200)))
                    except (TypeError, ValueError):
                        pass
                if "maxSizeMb" in src_in or "max_size_mb" in src_in:
                    try:
                        val = src_in.get("maxSizeMb") if "maxSizeMb" in src_in else src_in.get("max_size_mb")
                        dst["max_size_mb"] = max(50, min(51200, int(val if val is not None else 1024)))
                    except (TypeError, ValueError):
                        pass
                if "maxTriggerMinutes" in src_in or "max_trigger_minutes" in src_in:
                    try:
                        val = src_in.get("maxTriggerMinutes") if "maxTriggerMinutes" in src_in else src_in.get("max_trigger_minutes")
                        dst["max_trigger_minutes"] = max(1, min(120, int(val if val is not None else 10)))
                    except (TypeError, ValueError):
                        pass
                if "maxRetentionDays" in src_in or "max_retention_days" in src_in:
                    try:
                        val = src_in.get("maxRetentionDays") if "maxRetentionDays" in src_in else src_in.get("max_retention_days")
                        dst["max_retention_days"] = max(0, min(3650, int(val if val is not None else 30)))
                    except (TypeError, ValueError):
                        pass
                if "deleteOnMediaDelete" in src_in or "delete_on_media_delete" in src_in:
                    val = src_in.get("deleteOnMediaDelete") if "deleteOnMediaDelete" in src_in else src_in.get("delete_on_media_delete")
                    dst["delete_on_media_delete"] = bool(val)

            if local_in:
                cur_loc["enabled"] = bool(local_in.get("enabled", cur_loc["enabled"]))
                if "folder" in local_in:
                    raw_folder = str(local_in.get("folder") or "")
                    sanitized = self._sanitize_local_folder(raw_folder)
                    if self._is_forbidden_www_path(raw_folder):
                        self._append_event(
                            "warning",
                            "Dossier local interdit remplacé",
                            f"Le dossier « {raw_folder} » est accessible sans authentification ; remplacé par « {sanitized} ».",
                            "Stockage",
                            "ha_sync",
                        )
                        await self._async_migrate_forbidden_www_files(raw_folder, sanitized)
                    cur_loc["folder"] = sanitized
                _apply_ret(local_in, cur_loc)

            if webdav_in:
                cur_wd["enabled"] = bool(webdav_in.get("enabled", cur_wd["enabled"]))
                if "url" in webdav_in:
                    cur_wd["url"] = str(webdav_in.get("url") or "").strip()
                if "username" in webdav_in:
                    cur_wd["username"] = str(webdav_in.get("username") or "").strip()
                raw_wd_pw = webdav_in.get("password")
                if isinstance(raw_wd_pw, str) and raw_wd_pw and raw_wd_pw != "******":
                    cur_wd["password"] = raw_wd_pw
                if "remoteFolder" in webdav_in or "remote_folder" in webdav_in:
                    cur_wd["remote_folder"] = str(
                        webdav_in.get("remoteFolder") if "remoteFolder" in webdav_in else webdav_in.get("remote_folder") or "/sentinelle"
                    ).strip() or "/sentinelle"
                if "verifySsl" in webdav_in or "verify_ssl" in webdav_in:
                    cur_wd["verify_ssl"] = bool(
                        webdav_in.get("verifySsl") if "verifySsl" in webdav_in else webdav_in.get("verify_ssl")
                    )
                _apply_ret(webdav_in, cur_wd)

            if ftp_in:
                cur_ftp["enabled"] = bool(ftp_in.get("enabled", cur_ftp["enabled"]))
                if "host" in ftp_in:
                    cur_ftp["host"] = str(ftp_in.get("host") or "").strip()
                if "port" in ftp_in:
                    try:
                        cur_ftp["port"] = max(1, min(65535, int(ftp_in.get("port") or 21)))
                    except (TypeError, ValueError):
                        cur_ftp["port"] = 21
                if "username" in ftp_in:
                    cur_ftp["username"] = str(ftp_in.get("username") or "").strip()
                raw_ftp_pw = ftp_in.get("password")
                if isinstance(raw_ftp_pw, str) and raw_ftp_pw and raw_ftp_pw != "******":
                    cur_ftp["password"] = raw_ftp_pw
                if "remoteFolder" in ftp_in or "remote_folder" in ftp_in:
                    cur_ftp["remote_folder"] = str(
                        ftp_in.get("remoteFolder") if "remoteFolder" in ftp_in else ftp_in.get("remote_folder") or "/sentinelle"
                    ).strip() or "/sentinelle"
                _apply_ret(ftp_in, cur_ftp)

            if samba_in:
                cur_smb["enabled"] = bool(samba_in.get("enabled", cur_smb["enabled"]))
                if "host" in samba_in:
                    cur_smb["host"] = self._clean_samba_host(str(samba_in.get("host") or ""))
                if "port" in samba_in:
                    try:
                        cur_smb["port"] = max(1, min(65535, int(samba_in.get("port") or 445)))
                    except (TypeError, ValueError):
                        cur_smb["port"] = 445
                if "share" in samba_in:
                    cur_smb["share"] = self._clean_samba_share(str(samba_in.get("share") or ""))
                if "domain" in samba_in:
                    cur_smb["domain"] = str(samba_in.get("domain") or "").strip()
                if "username" in samba_in:
                    cur_smb["username"] = str(samba_in.get("username") or "").strip()
                raw_smb_pw = samba_in.get("password")
                if isinstance(raw_smb_pw, str) and raw_smb_pw and raw_smb_pw != "******":
                    cur_smb["password"] = raw_smb_pw
                if "remoteFolder" in samba_in or "remote_folder" in samba_in:
                    cur_smb["remote_folder"] = str(
                        samba_in.get("remoteFolder") if "remoteFolder" in samba_in else samba_in.get("remote_folder") or "/sentinelle"
                    ).strip() or "/sentinelle"
                _apply_ret(samba_in, cur_smb)

            self._append_event(
                "info",
                "Paramètres de stockage mis à jour",
                f"Local: {'ON' if cur_loc['enabled'] else 'OFF'} · WebDAV: {'ON' if cur_wd['enabled'] else 'OFF'} · FTP: {'ON' if cur_ftp['enabled'] else 'OFF'} · Samba: {'ON' if cur_smb['enabled'] else 'OFF'}.",
                "Stockage",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "test_storage":
            target = str(payload.get("target") or "").lower()
            cfg_in = payload.get("config") if isinstance(payload.get("config"), dict) else {}
            if target == "webdav":
                cur_wd = self.storage_config["webdav"]
                pw_in = cfg_in.get("password")
                eff_cfg = {
                    "url": str(cfg_in.get("url") or cur_wd.get("url") or ""),
                    "username": str(cfg_in.get("username") if "username" in cfg_in else cur_wd.get("username") or ""),
                    "password": str(pw_in) if isinstance(pw_in, str) and pw_in and pw_in != "******" else str(cur_wd.get("password") or ""),
                    "remote_folder": str(cfg_in.get("remoteFolder") or cfg_in.get("remote_folder") or cur_wd.get("remote_folder") or "/sentinelle"),
                    "verify_ssl": bool(
                        cfg_in.get("verifySsl")
                        if "verifySsl" in cfg_in
                        else cfg_in.get("verify_ssl", cur_wd.get("verify_ssl", True))
                    ),
                }
                return await self.hass.async_add_executor_job(self._test_webdav_sync, eff_cfg)
            if target == "ftp":
                cur_ftp = self.storage_config["ftp"]
                pw_in = cfg_in.get("password")
                eff_cfg = {
                    "host": str(cfg_in.get("host") or cur_ftp.get("host") or ""),
                    "port": int(cfg_in.get("port") or cur_ftp.get("port") or 21),
                    "username": str(cfg_in.get("username") if "username" in cfg_in else cur_ftp.get("username") or ""),
                    "password": str(pw_in) if isinstance(pw_in, str) and pw_in and pw_in != "******" else str(cur_ftp.get("password") or ""),
                    "remote_folder": str(cfg_in.get("remoteFolder") or cfg_in.get("remote_folder") or cur_ftp.get("remote_folder") or "/sentinelle"),
                }
                return await self.hass.async_add_executor_job(self._test_ftp_sync, eff_cfg)
            if target == "samba":
                cur_smb = self.storage_config.get("samba", {})
                pw_in = cfg_in.get("password")
                eff_cfg = {
                    "host": str(cfg_in.get("host") if "host" in cfg_in else cur_smb.get("host") or ""),
                    "port": int(cfg_in.get("port") or cur_smb.get("port") or 445),
                    "share": str(cfg_in.get("share") if "share" in cfg_in else cur_smb.get("share") or ""),
                    "domain": str(cfg_in.get("domain") if "domain" in cfg_in else cur_smb.get("domain") or ""),
                    "username": str(cfg_in.get("username") if "username" in cfg_in else cur_smb.get("username") or ""),
                    "password": str(pw_in) if isinstance(pw_in, str) and pw_in and pw_in != "******" else str(cur_smb.get("password") or ""),
                    "remote_folder": str(cfg_in.get("remoteFolder") or cfg_in.get("remote_folder") or cur_smb.get("remote_folder") or "/sentinelle"),
                }
                return await self.hass.async_add_executor_job(self._test_samba_sync, eff_cfg)
            return False, "Type de stockage inconnu."

        if action == "test_camera_recording":
            cid = str(payload.get("id") or "")
            return await self._async_test_camera_recording(cid)

        if action == "update_mqtt_config":
            cfg_in = payload.get("config") if isinstance(payload.get("config"), dict) else payload
            self.mqtt_config = self._normalize_mqtt_config(cfg_in, self.mqtt_config)
            self._mqtt_last_error = None
            self._stop_mqtt_client()
            if self.mqtt_config.get("enabled") and str(self.mqtt_config.get("host") or "").strip():
                self._start_mqtt_client()
            self._append_event(
                "info",
                "Paramètres MQTT mis à jour",
                (
                    f"Broker {'activé' if self.mqtt_config.get('enabled') else 'désactivé'}"
                    + (f" ({self.mqtt_config.get('host')}:{self.mqtt_config.get('port')})" if self.mqtt_config.get("host") else "")
                    + "."
                ),
                "MQTT",
            )
            self._notify_entities()
            await self._async_save()
            return True, "OK"

        if action == "test_mqtt":
            cfg_in = payload.get("config") if isinstance(payload.get("config"), dict) else {}
            eff_cfg = self._normalize_mqtt_config(cfg_in, self.mqtt_config)
            ok, msg = await self.hass.async_add_executor_job(self._test_mqtt_sync, eff_cfg)
            self._mqtt_last_error = None if ok else msg
            return ok, msg

        if action == "publish_mqtt":
            if not self.mqtt_config.get("enabled") or not str(self.mqtt_config.get("host") or "").strip():
                return False, "Activez et configurez d'abord le broker MQTT."
            if not self._mqtt_connected:
                self._start_mqtt_client()
                return False, "Connexion MQTT en cours… réessayez dans quelques secondes."
            sent = self._publish_mqtt_state(force=True)
            if not sent:
                return False, "Échec de publication sur le broker MQTT."
            state_topic, _, _, _, _ = self._effective_mqtt_topics(self.mqtt_config)
            return True, f"État « {self.alarm_state} » publié sur {state_topic}."

        return False, f"Action inconnue : {action}"

    @staticmethod
    def _default_mqtt_config() -> dict[str, Any]:
        return {
            "enabled": False,
            "host": "",
            "port": 1883,
            "use_tls": False,
            "verify_ssl": True,
            "username": "",
            "password": "",
            "client_id": "sentinelle_alarm",
            "base_topic": "sentinelle/alarm",
            "state_topic": "",
            "command_topic": "",
            "availability_topic": "",
            "retain": True,
            "qos": 1,
            "publish_details": True,
            "require_pin": True,
            "allow_arm": True,
            "allow_disarm": True,
            "allow_panic": True,
            "home_assistant_discovery": False,
            "discovery_prefix": "homeassistant",
        }

    @staticmethod
    def _clean_mqtt_topic(raw: str, fallback: str = "") -> str:
        val = str(raw or "").strip().strip("/")
        if not val:
            return fallback
        if any(ch in val for ch in ("+", "#", "\r", "\n", "\t")):
            return fallback
        return val

    @classmethod
    def _normalize_mqtt_config(cls, incoming: dict[str, Any], base: dict[str, Any]) -> dict[str, Any]:
        cur = deepcopy(base) if isinstance(base, dict) else cls._default_mqtt_config()

        def _pick(camel: str, snake: str) -> tuple[bool, Any]:
            if camel in incoming:
                return True, incoming.get(camel)
            if snake in incoming:
                return True, incoming.get(snake)
            return False, None

        for camel, snake in (
            ("enabled", "enabled"),
            ("useTls", "use_tls"),
            ("verifySsl", "verify_ssl"),
            ("retain", "retain"),
            ("publishDetails", "publish_details"),
            ("requirePin", "require_pin"),
            ("allowArm", "allow_arm"),
            ("allowDisarm", "allow_disarm"),
            ("allowPanic", "allow_panic"),
            ("homeAssistantDiscovery", "home_assistant_discovery"),
        ):
            found, val = _pick(camel, snake)
            if found:
                cur[snake] = bool(val)

        found, val = _pick("host", "host")
        if found:
            cur["host"] = str(val or "").strip()

        found, val = _pick("port", "port")
        if found:
            default_port = 8883 if cur.get("use_tls") else 1883
            try:
                cur["port"] = max(1, min(65535, int(val or default_port)))
            except (TypeError, ValueError):
                cur["port"] = default_port

        found, val = _pick("qos", "qos")
        if found:
            try:
                q = int(val)
                cur["qos"] = q if q in (0, 1, 2) else 1
            except (TypeError, ValueError):
                cur["qos"] = 1

        found, val = _pick("username", "username")
        if found:
            cur["username"] = str(val or "").strip()

        raw_pw = incoming.get("password")
        if isinstance(raw_pw, str) and raw_pw and raw_pw != "******":
            cur["password"] = raw_pw

        found, val = _pick("clientId", "client_id")
        if found:
            cur["client_id"] = str(val or "").strip() or "sentinelle_alarm"

        found, val = _pick("baseTopic", "base_topic")
        if found:
            cur["base_topic"] = cls._clean_mqtt_topic(str(val or ""), "sentinelle/alarm")

        for camel, snake in (
            ("stateTopic", "state_topic"),
            ("commandTopic", "command_topic"),
            ("availabilityTopic", "availability_topic"),
        ):
            found, val = _pick(camel, snake)
            if found:
                s = str(val or "").strip()
                cur[snake] = cls._clean_mqtt_topic(s, "") if s else ""

        found, val = _pick("discoveryPrefix", "discovery_prefix")
        if found:
            cur["discovery_prefix"] = cls._clean_mqtt_topic(str(val or ""), "homeassistant")

        return cur

    @classmethod
    def _effective_mqtt_topics(cls, cfg: dict[str, Any]) -> tuple[str, str, str, str, str]:
        base = cls._clean_mqtt_topic(str(cfg.get("base_topic") or ""), "sentinelle/alarm")
        state_topic = cls._clean_mqtt_topic(str(cfg.get("state_topic") or ""), f"{base}/state")
        cmd_topic = cls._clean_mqtt_topic(str(cfg.get("command_topic") or ""), f"{base}/set")
        avail_topic = cls._clean_mqtt_topic(str(cfg.get("availability_topic") or ""), f"{base}/status")
        details_topic = f"{base}/details"
        result_topic = f"{base}/command_result"
        return state_topic, cmd_topic, avail_topic, details_topic, result_topic

    @staticmethod
    def _create_paho_client(client_id: str) -> Any:
        import paho.mqtt.client as mqtt  # type: ignore[import-not-found]

        if hasattr(mqtt, "CallbackAPIVersion"):
            return mqtt.Client(callback_api_version=mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
        return mqtt.Client(client_id=client_id)

    @staticmethod
    def _configure_paho_tls_and_auth(client: Any, cfg: dict[str, Any]) -> None:
        import ssl

        username = str(cfg.get("username") or "").strip()
        password = str(cfg.get("password") or "")
        if username:
            client.username_pw_set(username, password or None)
        if bool(cfg.get("use_tls")):
            verify = bool(cfg.get("verify_ssl", True))
            client.tls_set(cert_reqs=ssl.CERT_REQUIRED if verify else ssl.CERT_NONE)
            client.tls_insecure_set(not verify)

    def _serialize_mqtt_config_for_frontend(self) -> dict[str, Any]:
        cfg = self.mqtt_config or self._default_mqtt_config()
        state_topic, cmd_topic, avail_topic, _, _ = self._effective_mqtt_topics(cfg)
        return {
            "enabled": bool(cfg.get("enabled", False)),
            "host": str(cfg.get("host") or ""),
            "port": int(cfg.get("port") or 1883),
            "use_tls": bool(cfg.get("use_tls", False)),
            "verify_ssl": bool(cfg.get("verify_ssl", True)),
            "username": str(cfg.get("username") or ""),
            "password": "",
            "has_password": bool(cfg.get("password")),
            "client_id": str(cfg.get("client_id") or "sentinelle_alarm"),
            "base_topic": str(cfg.get("base_topic") or "sentinelle/alarm"),
            "state_topic": str(cfg.get("state_topic") or state_topic),
            "command_topic": str(cfg.get("command_topic") or cmd_topic),
            "availability_topic": str(cfg.get("availability_topic") or avail_topic),
            "retain": bool(cfg.get("retain", True)),
            "qos": int(cfg.get("qos", 1)) if int(cfg.get("qos", 1)) in (0, 1, 2) else 1,
            "publish_details": bool(cfg.get("publish_details", True)),
            "require_pin": bool(cfg.get("require_pin", True)),
            "allow_arm": bool(cfg.get("allow_arm", True)),
            "allow_disarm": bool(cfg.get("allow_disarm", True)),
            "allow_panic": bool(cfg.get("allow_panic", True)),
            "home_assistant_discovery": bool(cfg.get("home_assistant_discovery", False)),
            "discovery_prefix": str(cfg.get("discovery_prefix") or "homeassistant"),
            "connected": bool(self._mqtt_connected),
            "last_error": self._mqtt_last_error,
            "last_published_at": self._mqtt_last_published_at,
        }

    def _stop_mqtt_client(self) -> None:
        client = self._mqtt_client
        self._mqtt_client = None
        self._mqtt_connected = False
        self._mqtt_last_state_sig = None
        if client is None:
            return
        try:
            _, _, avail_topic, _, _ = self._effective_mqtt_topics(self.mqtt_config)
            client.publish(avail_topic, "offline", qos=1, retain=True)
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Publication LWT MQTT offline ignorée : %s", err)
        try:
            client.loop_stop()
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Arrêt boucle MQTT ignoré : %s", err)
        try:
            client.disconnect()
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Déconnexion client MQTT ignorée : %s", err)

    def _start_mqtt_client(self) -> None:
        cfg = self.mqtt_config
        if not cfg.get("enabled"):
            return
        host = str(cfg.get("host") or "").strip()
        if not host:
            return
        port = max(1, min(65535, int(cfg.get("port") or (8883 if cfg.get("use_tls") else 1883))))
        client_id = str(cfg.get("client_id") or "sentinelle_alarm").strip() or "sentinelle_alarm"
        _, cmd_topic, avail_topic, _, _ = self._effective_mqtt_topics(cfg)
        qos = int(cfg.get("qos", 1)) if int(cfg.get("qos", 1)) in (0, 1, 2) else 1

        try:
            client = self._create_paho_client(client_id)
        except ImportError:
            self._mqtt_last_error = "Module Python paho-mqtt introuvable."
            _LOGGER.warning("Sentinelle MQTT : module paho-mqtt introuvable.")
            return
        except Exception as err:  # noqa: BLE001
            self._mqtt_last_error = str(err)
            _LOGGER.warning("Sentinelle MQTT : impossible d'initialiser le client (%s)", err)
            return

        self._configure_paho_tls_and_auth(client, cfg)
        client.will_set(avail_topic, payload="offline", qos=1, retain=True)

        def _on_connect(_client: Any, _userdata: Any, _flags: Any, rc: Any, _props: Any = None) -> None:
            rc_val = int(getattr(rc, "value", rc) or 0)
            if rc_val == 0:
                self._mqtt_connected = True
                self._mqtt_last_error = None
                try:
                    _client.publish(avail_topic, "online", qos=1, retain=True)
                    _client.subscribe(cmd_topic, qos=qos)
                    if cfg.get("home_assistant_discovery"):
                        self._publish_mqtt_discovery(_client, cfg)
                except Exception as err:  # noqa: BLE001
                    _LOGGER.warning("Sentinelle MQTT : erreur après connexion (%s)", err)
                self._publish_mqtt_state(force=True)
                self.hass.loop.call_soon_threadsafe(self._notify_entities)
            else:
                self._mqtt_connected = False
                self._mqtt_last_error = f"Connexion refusée (code {rc_val})."
                self.hass.loop.call_soon_threadsafe(self._notify_entities)

        def _on_disconnect(_client: Any, _userdata: Any, _flags: Any = None, rc: Any = None, _props: Any = None) -> None:
            self._mqtt_connected = False
            self.hass.loop.call_soon_threadsafe(self._notify_entities)

        def _on_message(_client: Any, _userdata: Any, message: Any) -> None:
            try:
                raw_text = (message.payload or b"").decode("utf-8", errors="replace").strip()
            except Exception:  # noqa: BLE001
                return
            if not raw_text:
                return
            self.hass.loop.call_soon_threadsafe(
                lambda: self.hass.async_create_task(self._async_handle_mqtt_command(raw_text))
            )

        client.on_connect = _on_connect
        client.on_disconnect = _on_disconnect
        client.on_message = _on_message

        try:
            client.reconnect_delay_set(min_delay=2, max_delay=30)
            client.connect_async(host, port, keepalive=60)
            client.loop_start()
            self._mqtt_client = client
            self._mqtt_last_error = None
        except Exception as err:  # noqa: BLE001
            self._mqtt_connected = False
            self._mqtt_last_error = str(err)
            _LOGGER.warning("Sentinelle MQTT : échec connexion à %s:%s (%s)", host, port, err)

    def _publish_mqtt_discovery(self, client: Any, cfg: dict[str, Any]) -> None:
        prefix = self._clean_mqtt_topic(str(cfg.get("discovery_prefix") or ""), "homeassistant")
        state_topic, cmd_topic, avail_topic, _, _ = self._effective_mqtt_topics(cfg)
        discovery_topic = f"{prefix}/alarm_control_panel/sentinelle_mqtt/config"
        payload: dict[str, Any] = {
            "name": "Sentinelle (MQTT)",
            "unique_id": "sentinelle_alarm_mqtt",
            "state_topic": state_topic,
            "command_topic": cmd_topic,
            "availability_topic": avail_topic,
            "payload_disarm": "DISARM",
            "payload_arm_home": "ARM_HOME",
            "payload_arm_away": "ARM_AWAY",
            "payload_arm_night": "ARM_NIGHT",
            "payload_trigger": "TRIGGER",
            "device": {
                "identifiers": ["sentinelle_alarm"],
                "name": "Sentinelle",
                "manufacturer": "Sentinelle",
            },
        }
        if cfg.get("require_pin", True):
            payload["code"] = "REMOTE_CODE"
            payload["code_arm_required"] = True
            payload["code_disarm_required"] = True
        client.publish(discovery_topic, json.dumps(payload, ensure_ascii=False), qos=1, retain=True)

    def _publish_mqtt_state(self, force: bool = False) -> bool:
        client = self._mqtt_client
        cfg = self.mqtt_config
        if not client or not self._mqtt_connected or not cfg.get("enabled"):
            return False
        state_topic, _, _, details_topic, _ = self._effective_mqtt_topics(cfg)
        sig = json.dumps(
            {
                "s": self.alarm_state,
                "m": self.target_mode,
                "tz": self.trigger_zone_id,
                "zs": {k: v.get("state") for k, v in (self.zone_states or {}).items()},
            },
            sort_keys=True,
        )
        if not force and sig == self._mqtt_last_state_sig:
            return False
        qos = int(cfg.get("qos", 1)) if int(cfg.get("qos", 1)) in (0, 1, 2) else 1
        retain = bool(cfg.get("retain", True))
        try:
            client.publish(state_topic, self.alarm_state, qos=qos, retain=retain)
            if cfg.get("publish_details", True):
                details = {
                    "state": self.alarm_state,
                    "target_mode": self.target_mode,
                    "countdown_remaining": int(getattr(self, "countdown_remaining", 0) or 0),
                    "trigger_reason": self.trigger_reason,
                    "trigger_zone_id": self.trigger_zone_id,
                    "trigger_zone_name": self.trigger_zone_name,
                    "last_auth_by": self.last_auth_by,
                    "zone_states": {
                        zid: {
                            "name": z.get("name"),
                            "state": z.get("state"),
                            "target_mode": z.get("target_mode"),
                        }
                        for zid, z in (self.zone_states or {}).items()
                    },
                    "timestamp": datetime.now().isoformat(),
                }
                client.publish(details_topic, json.dumps(details, ensure_ascii=False), qos=qos, retain=retain)
            self._mqtt_last_state_sig = sig
            self._mqtt_last_published_at = datetime.now().isoformat()
            return True
        except Exception as err:  # noqa: BLE001
            self._mqtt_last_error = str(err)
            _LOGGER.warning("Sentinelle MQTT : erreur de publication (%s)", err)
            return False

    def _publish_mqtt_result(self, command: str, ok: bool, error: str | None = None) -> None:
        client = self._mqtt_client
        if not client or not self._mqtt_connected:
            return
        _, _, _, _, result_topic = self._effective_mqtt_topics(self.mqtt_config)
        try:
            payload: dict[str, Any] = {
                "ok": ok,
                "command": command,
                "state": self.alarm_state,
                "timestamp": datetime.now().isoformat(),
            }
            if error:
                payload["error"] = error
            client.publish(result_topic, json.dumps(payload, ensure_ascii=False), qos=0, retain=False)
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug("Publication résultat commande MQTT ignorée : %s", err)

    @staticmethod
    def _parse_mqtt_command(raw_text: str) -> tuple[str, str | None]:
        """Extrait (commande_normalisée, code_pin) depuis texte brut ou JSON."""
        text = str(raw_text or "").strip()
        if not text:
            return "", None
        cmd = ""
        code: str | None = None
        if text.startswith("{"):
            try:
                data = json.loads(text)
                if isinstance(data, dict):
                    cmd = str(data.get("command") or data.get("action") or data.get("state") or "").strip()
                    raw_code = data.get("code") if "code" in data else data.get("pin")
                    code = str(raw_code).strip() if raw_code is not None and str(raw_code).strip() else None
            except json.JSONDecodeError:
                return "", None
        elif ":" in text:
            left, right = text.split(":", 1)
            cmd, code = left.strip(), (right.strip() or None)
        elif " " in text:
            left, right = text.split(" ", 1)
            cmd, code = left.strip(), (right.strip() or None)
        else:
            cmd = text

        norm_map = {
            "DISARM": "DISARM",
            "DISARMED": "DISARM",
            "ARM_HOME": "ARM_HOME",
            "ARMED_HOME": "ARM_HOME",
            "HOME": "ARM_HOME",
            "ARM_AWAY": "ARM_AWAY",
            "ARMED_AWAY": "ARM_AWAY",
            "AWAY": "ARM_AWAY",
            "ARM_NIGHT": "ARM_NIGHT",
            "ARMED_NIGHT": "ARM_NIGHT",
            "NIGHT": "ARM_NIGHT",
            "TRIGGER": "PANIC",
            "PANIC": "PANIC",
        }
        return norm_map.get(cmd.upper(), cmd.upper()), code

    async def _async_handle_mqtt_command(self, raw_text: str) -> tuple[bool, str]:
        cfg = self.mqtt_config
        if not cfg.get("enabled"):
            return False, "MQTT désactivé."
        command, code = self._parse_mqtt_command(raw_text)
        if not command:
            self._publish_mqtt_result("UNKNOWN", False, "Payload MQTT vide ou invalide.")
            return False, "Payload MQTT vide ou invalide."

        require_pin = bool(cfg.get("require_pin", True))
        actor: str | None = None if require_pin else "MQTT"

        if command == "DISARM":
            if not cfg.get("allow_disarm", True):
                err = "Désarmement MQTT désactivé."
                self._publish_mqtt_result(command, False, err)
                return False, err
            if require_pin and not code:
                err = "Code PIN requis pour désarmer via MQTT."
                self._publish_mqtt_result(command, False, err)
                return False, err
            ok, msg = await self.async_disarm(code=code, actor=actor, user_id="mqtt")
            self._publish_mqtt_result(command, ok, None if ok else msg)
            if ok:
                self._publish_mqtt_state(force=True)
            return ok, msg

        if command in ("ARM_HOME", "ARM_AWAY", "ARM_NIGHT"):
            if not cfg.get("allow_arm", True):
                err = "Armement MQTT désactivé."
                self._publish_mqtt_result(command, False, err)
                return False, err
            if require_pin and not code:
                err = "Code PIN requis pour armer via MQTT."
                self._publish_mqtt_result(command, False, err)
                return False, err
            mode_map = {
                "ARM_HOME": MODE_HOME,
                "ARM_AWAY": MODE_AWAY,
                "ARM_NIGHT": MODE_NIGHT,
            }
            ok, msg = await self.async_arm(mode_map[command], code=code, actor=actor, user_id="mqtt")
            self._publish_mqtt_result(command, ok, None if ok else msg)
            if ok:
                self._publish_mqtt_state(force=True)
            return ok, msg

        if command == "PANIC":
            if not cfg.get("allow_panic", True):
                err = "Déclenchement Panic MQTT désactivé."
                self._publish_mqtt_result(command, False, err)
                return False, err
            await self.async_trigger("Déclenchement Panic (MQTT)", sensor_name="MQTT Panic", is_24h=True)
            self._publish_mqtt_result(command, True, None)
            self._publish_mqtt_state(force=True)
            return True, "OK"

        err = f"Commande MQTT inconnue : {command}"
        self._publish_mqtt_result(command, False, err)
        return False, err

    def _test_mqtt_sync(self, cfg: dict[str, Any]) -> tuple[bool, str]:
        host = str(cfg.get("host") or "").strip()
        if not host:
            return False, "Renseignez l'adresse du broker MQTT."
        port = max(1, min(65535, int(cfg.get("port") or (8883 if cfg.get("use_tls") else 1883))))
        use_tls = bool(cfg.get("use_tls", False))
        try:
            client = self._create_paho_client(f"sentinelle_test_{int(time.time())}")
        except ImportError:
            import socket
            import ssl
            try:
                sock = socket.create_connection((host, port), timeout=5)
                if use_tls:
                    ctx = ssl.create_default_context()
                    if not bool(cfg.get("verify_ssl", True)):
                        ctx.check_hostname = False
                        ctx.verify_mode = ssl.CERT_NONE
                    sock = ctx.wrap_socket(sock, server_hostname=host)
                sock.close()
                return True, f"Port MQTT accessible sur {host}:{port} (installez paho-mqtt pour l'authentification complète)."
            except Exception as err:  # noqa: BLE001
                return False, f"Impossible de joindre {host}:{port} : {err}"

        done_evt = threading.Event()
        result_box: dict[str, Any] = {"ok": False, "msg": f"Délai dépassé vers {host}:{port}."}

        def _on_connect(_client: Any, _userdata: Any, _flags: Any, rc: Any, _props: Any = None) -> None:
            rc_val = int(getattr(rc, "value", rc) or 0)
            if rc_val == 0:
                result_box["ok"] = True
                result_box["msg"] = f"Connexion MQTT réussie sur {host}:{port}{' (TLS)' if use_tls else ''}."
            else:
                result_box["ok"] = False
                result_box["msg"] = f"Broker MQTT a refusé la connexion (code {rc_val}). Vérifiez identifiants et droits."
            done_evt.set()

        try:
            self._configure_paho_tls_and_auth(client, cfg)
            client.on_connect = _on_connect
            client.connect(host, port, keepalive=15)
            client.loop_start()
            done_evt.wait(timeout=5.0)
            client.loop_stop()
            client.disconnect()
            return bool(result_box["ok"]), str(result_box["msg"])
        except Exception as err:  # noqa: BLE001
            try:
                client.loop_stop()
                client.disconnect()
            except Exception as close_err:  # noqa: BLE001
                _LOGGER.debug("Nettoyage client MQTT de test ignoré : %s", close_err)
            return False, f"Échec de connexion MQTT ({host}:{port}) : {err}"

    def serialize_for_frontend(self, is_admin: bool = True) -> dict[str, Any]:
        sensors_payload = []
        ent_reg = None
        try:
            ent_reg = er.async_get(self.hass)
        except Exception:  # noqa: BLE001
            ent_reg = None
        for eid, cat in self.sensor_categories.items():
            st = self.hass.states.get(eid)
            meta = self.custom_sensors.get(eid, {})
            batt, sig, sig_unit = self._read_entity_battery_and_signal(eid)
            device_id: str | None = None
            if ent_reg is not None:
                try:
                    ent_entry = ent_reg.async_get(eid)
                    if ent_entry and ent_entry.device_id:
                        device_id = str(ent_entry.device_id)
                except Exception:  # noqa: BLE001
                    device_id = None
            valid_tech_subtypes = {"smoke", "no_co", "gas", "flood"}
            raw_tech = str(meta.get("technical_subtype") or "").strip()
            tech_sub = raw_tech if (cat == CATEGORY_TECHNICAL and raw_tech in valid_tech_subtypes) else None
            raw_room = str(meta.get("room") or "").strip()
            room_name = (
                raw_room
                if (raw_room and raw_room.lower() != "home assistant")
                else self._resolve_area_name(eid)
            )
            last_changed = st.last_changed.isoformat() if (st and getattr(st, "last_changed", None)) else self.last_updated_at
            mode_rules_payload = {
                mode: self.get_sensor_behavior(eid, mode) for mode in ARM_MODES
            }
            sensors_payload.append(
                {
                    "id": eid,
                    "entity_id": eid,
                    "device_id": device_id,
                    "name": str(meta.get("name") or self._friendly_name(eid)),
                    "room": room_name,
                    "category": cat,
                    "technical_subtype": tech_sub,
                    "state": str(st.state) if st else "unknown",
                    "open": self.is_sensor_open(eid),
                    "bypassed": eid in self.bypassed_sensors,
                    "always_24h": cat in (CATEGORY_TECHNICAL, CATEGORY_TAMPER),
                    "zone_id": self._sensor_zone_id(eid) or None,
                    "battery": batt,
                    "signal_strength": sig,
                    "signal_unit": sig_unit,
                    "last_changed": last_changed,
                    "online": (st.state not in ("unavailable", "unknown")) if st else True,
                    "mode_rules": mode_rules_payload,
                }
            )
        cameras_payload = []
        for cam_meta in self._get_cameras_detail():
            cam = str(cam_meta.get("entity_id") or cam_meta.get("id") or "")
            st = self.hass.states.get(cam)
            attrs = st.attributes if (st and st.attributes) else {}
            ov = self.camera_overrides.get(cam, {})
            rec_modes = ov.get("recording_modes") or cam_meta.get("recording_modes") or {
                "armed_home": False,
                "armed_away": True,
                "armed_night": True,
                "disarmed": False,
            }
            motion_sensor_eid = str(cam_meta.get("motion_sensor_entity_id") or "").strip()
            ms_state = self.hass.states.get(motion_sensor_eid) if motion_sensor_eid else None
            motion_from_sensor = (
                (ms_state.state.lower() in OPEN_STATES)
                if ms_state is not None
                else None
            )
            last_motion = (
                ms_state.last_changed.isoformat()
                if (ms_state and getattr(ms_state, "last_changed", None))
                else (st.last_changed.isoformat() if (st and getattr(st, "last_changed", None)) else self.last_updated_at)
            )
            cam_task = self._recording_tasks.get(cam)
            is_sentinelle_recording = bool(
                cam_task
                and not cam_task.done()
                and self.alarm_state == STATE_TRIGGERED
                and cam in self._recording_cameras
            )
            cameras_payload.append(
                {
                    "id": str(cam_meta.get("id") or cam),
                    "entity_id": cam,
                    "name": str(cam_meta.get("name") or self._friendly_name(cam)),
                    "zone": str(cam_meta.get("zone") or self._resolve_area_name(cam) or "Domicile"),
                    "motion_sensor_entity_id": motion_sensor_eid or None,
                    "state": str(st.state) if st else "idle",
                    "entity_picture": str(attrs.get("entity_picture") or ""),
                    "access_token": str(attrs.get("access_token") or ""),
                    "online": (st.state != "unavailable") if st else True,
                    "motion_detected": (
                        motion_from_sensor
                        if motion_from_sensor is not None
                        else bool(ov.get("motionDetected", False))
                    ),
                    "recording": is_sentinelle_recording,
                    "night_vision": bool(ov.get("nightVision", True)),
                    "last_motion_at": last_motion,
                    "recording_modes": rec_modes,
                    "capture_mode": self._get_camera_capture_mode(cam),
                    "fallback_record_on_zone_alarm": bool(
                        ov.get("fallback_record_on_zone_alarm")
                        or cam_meta.get("fallback_record_on_zone_alarm")
                        or cam_meta.get("fallbackRecordOnZoneAlarm")
                    ),
                }
            )

        self._purge_expired_guests()

        if not is_admin:
            return {
                "name": self.name,
                "is_admin": False,
                "alarm_state": self.alarm_state,
                "target_mode": self.target_mode,
                "countdown_remaining": self.countdown_remaining,
                "trigger_reason": self.trigger_reason,
                "trigger_zone_id": self.trigger_zone_id,
                "trigger_zone_name": self.trigger_zone_name,
                "alarm_zones": self.alarm_zones,
                "zone_states": self.zone_states,
                "last_auth_by": self.last_auth_by,
                "last_updated_at": self.last_updated_at,
                "ha_version": str(getattr(self.hass.config, "version", HA_VERSION) or HA_VERSION),
                "language": self.language,
                "tts_enabled": self.tts_enabled,
                "push_enabled": self.push_enabled,
                "has_sirens": self.has_sirens,
                "mode_configs": self.mode_configs,
                "sensors": sensors_payload,
                "cameras": self.cameras,
                "cameras_states": cameras_payload,
                "sirens_detail": self._get_sirens_detail(),
                "rfid_badges": [],
                "pin_users": [],
                "guest_users": [],
                "events": [],
            }

        masked_pins = [
            {
                "id": str(u.get("id") or f"pin_{idx}"),
                "name": str(u.get("name", f"Utilisateur {idx + 1}")),
                "code": "******",
                "revealed_code": _decrypt_pin_for_admin(u.get("code_enc"), self._pin_cipher_key),
                "role": str(u.get("role", "resident")),
                "active": bool(u.get("active", True)),
                "last_used_at": u.get("last_used_at"),
            }
            for idx, u in enumerate(self.pin_users)
        ]

        masked_guests = [
            {
                "id": str(g.get("id") or f"guest_{idx}"),
                "name": str(g.get("name", f"Invité {idx + 1}")),
                "code": "******",
                "revealed_code": _decrypt_pin_for_admin(g.get("code_enc"), self._pin_cipher_key),
                "category": str(g.get("category", "friend")),
                "delete_after_first_disarm": bool(g.get("delete_after_first_disarm") or g.get("deleteAfterFirstDisarm")),
                "valid_from": str(g.get("valid_from") or g.get("validFrom") or ""),
                "valid_to": str(g.get("valid_to") or g.get("validTo") or ""),
                "time_from": str(g.get("time_from") or g.get("timeFrom") or ""),
                "time_to": str(g.get("time_to") or g.get("timeTo") or ""),
                "days": list(g.get("days") if isinstance(g.get("days"), list) else [1, 2, 3, 4, 5, 6, 0]),
                "active": bool(g.get("active", True)),
                "created_at": g.get("created_at"),
                "last_used_at": g.get("last_used_at"),
            }
            for idx, g in enumerate(self.guest_users)
        ]

        return {
            "name": self.name,
            "is_admin": True,
            "alarm_state": self.alarm_state,
            "target_mode": self.target_mode,
            "countdown_remaining": self.countdown_remaining,
            "trigger_reason": self.trigger_reason,
            "trigger_zone_id": self.trigger_zone_id,
            "trigger_zone_name": self.trigger_zone_name,
            "alarm_zones": self.alarm_zones,
            "zone_states": self.zone_states,
            "last_auth_by": self.last_auth_by,
            "last_updated_at": self.last_updated_at,
            "ha_version": str(getattr(self.hass.config, "version", HA_VERSION) or HA_VERSION),
            "language": self.language,
            "tts_enabled": self.tts_enabled,
            "push_enabled": self.push_enabled,
            "push_notification_mode": self.push_notification_mode,
            "push_custom_script_entity_id": self.push_custom_script_entity_id,
            "push_custom_script_params": self.push_custom_script_params,
            "available_scripts": self._available_scripts,
            "available_automations": self._get_available_automations(),
            "sidebar_enabled": self.sidebar_enabled,
            "notify_services": self.notify_services,
            "available_notify_services": self._get_available_notify_services(),
            "physical_keypads_enabled": self.physical_keypads_enabled,
            "selected_keypads": self.selected_keypads,
            "available_keypads": self._get_available_keypads(),
            "storage_config": {
                "local": {
                    "enabled": bool(self.storage_config["local"].get("enabled", False)),
                    "folder": str(self.storage_config["local"].get("folder") or "/media/sentinelle"),
                    "delete_on_media_delete": bool(self.storage_config["local"].get("delete_on_media_delete", True)),
                    **dict(zip(("max_files", "max_size_mb", "max_trigger_minutes", "max_retention_days"), self._retention_limits(self.storage_config["local"]))),
                },
                "webdav": {
                    "enabled": bool(self.storage_config["webdav"].get("enabled", False)),
                    "url": str(self.storage_config["webdav"].get("url") or ""),
                    "username": str(self.storage_config["webdav"].get("username") or ""),
                    "password": "",
                    "has_password": bool(self.storage_config["webdav"].get("password")),
                    "remote_folder": str(self.storage_config["webdav"].get("remote_folder") or "/sentinelle"),
                    "verify_ssl": bool(self.storage_config["webdav"].get("verify_ssl", True)),
                    "delete_on_media_delete": bool(self.storage_config["webdav"].get("delete_on_media_delete", False)),
                    **dict(zip(("max_files", "max_size_mb", "max_trigger_minutes", "max_retention_days"), self._retention_limits(self.storage_config["webdav"]))),
                },
                "ftp": {
                    "enabled": bool(self.storage_config["ftp"].get("enabled", False)),
                    "host": str(self.storage_config["ftp"].get("host") or ""),
                    "port": int(self.storage_config["ftp"].get("port") or 21),
                    "username": str(self.storage_config["ftp"].get("username") or ""),
                    "password": "",
                    "has_password": bool(self.storage_config["ftp"].get("password")),
                    "remote_folder": str(self.storage_config["ftp"].get("remote_folder") or "/sentinelle"),
                    "delete_on_media_delete": bool(self.storage_config["ftp"].get("delete_on_media_delete", False)),
                    **dict(zip(("max_files", "max_size_mb", "max_trigger_minutes", "max_retention_days"), self._retention_limits(self.storage_config["ftp"]))),
                },
                "samba": {
                    "enabled": bool(self.storage_config.get("samba", {}).get("enabled", False)),
                    "host": str(self.storage_config.get("samba", {}).get("host") or ""),
                    "port": int(self.storage_config.get("samba", {}).get("port") or 445),
                    "share": str(self.storage_config.get("samba", {}).get("share") or ""),
                    "domain": str(self.storage_config.get("samba", {}).get("domain") or ""),
                    "username": str(self.storage_config.get("samba", {}).get("username") or ""),
                    "password": "",
                    "has_password": bool(self.storage_config.get("samba", {}).get("password")),
                    "remote_folder": str(self.storage_config.get("samba", {}).get("remote_folder") or "/sentinelle"),
                    "delete_on_media_delete": bool(self.storage_config.get("samba", {}).get("delete_on_media_delete", False)),
                    **dict(zip(("max_files", "max_size_mb", "max_trigger_minutes", "max_retention_days"), self._retention_limits(self.storage_config.get("samba", {})))),
                },
            },
            "available_storage_folders": list(self._available_storage_folders),
            "mqtt_config": self._serialize_mqtt_config_for_frontend(),
            "has_sirens": self.has_sirens,
            "mode_configs": self.mode_configs,
            "logics": self.logics,
            "zone_entities": self.get_zone_entities_payload(),
            "sensors": sensors_payload,
            "interior_sirens": self.interior_sirens,
            "exterior_sirens": self.exterior_sirens,
            "sirens_detail": self._get_sirens_detail(),
            "google_speakers": self.google_speakers,
            "alexa_speakers": self.alexa_speakers,
            "speakers_detail": self._get_speakers_detail(),
            "tts_rules": self.tts_rules,
            "pin_users": masked_pins,
            "guest_users": masked_guests,
            "guest_alert_recipients": self.guest_alert_recipients,
            "duress_config": {
                "enabled": bool(self.duress_config.get("enabled", False)),
                "code": "******",
                "alert_channels": self.duress_config.get("alert_channels") or {"push": True, "other": False},
                "other_note": self.duress_config.get("other_note", ""),
            },
            "rfid_badges": [
                {
                    "id": b.get("id") or f"rfid_{idx}",
                    "uid": b.get("uid", ""),
                    "label": b.get("label", ""),
                    "user_name": b.get("user_name", ""),
                    "target_mode": str(b.get("target_mode") or b.get("targetMode") or MODE_AWAY),
                    "active": bool(b.get("active", True)),
                    "scan_count": int(b.get("scan_count", 0)),
                    "last_scanned_at": b.get("last_scanned_at"),
                }
                for idx, b in enumerate(self.rfid_badges)
            ],
            "cameras": self.cameras,
            "cameras_states": cameras_payload,
            "home_zone": self.home_zone,
            "zones": self.zones,
            "persons": self.persons,
            "simulated_persons": dict(self.simulated_persons),
            "persons_detail": [
                {
                    "entity_id": st.entity_id,
                    "name": str((st.attributes or {}).get("friendly_name") or st.entity_id),
                    "state": self.simulated_persons.get(st.entity_id, st.state),
                    "simulated": st.entity_id in self.simulated_persons,
                    "at_home": self._is_person_at_home(st.entity_id),
                    "distance_meters": self._person_distance_meters(st),
                }
                for st in self.hass.states.async_all("person")
            ],
            "events": self.events[:200],
            "diagnostic_events": self.diagnostic_events[:200],
            "pending_queue_count": self._pending_queue_count(),
            "last_selftest": self.last_selftest,
            "power_status": self.power_status,
        }
