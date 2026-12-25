"""Constantes et configuration par défaut de l'intégration Sentinelle."""
from __future__ import annotations

import json
from typing import Any, Final

DOMAIN: Final = "sentinelle"
PLATFORMS: Final = ["alarm_control_panel", "button", "sensor", "switch"]

STORAGE_KEY: Final = "sentinelle.state"
STORAGE_VERSION: Final = 1

FRONTEND_SCRIPT_URL: Final = "/sentinelle_static/sentinelle-card-1.4.27.1.js"
PANEL_URL_PATH: Final = "sentinelle"
PANEL_TITLE: Final = "Sentinelle"
PANEL_ICON: Final = "mdi:shield-home"

# Sécurité des codes PIN
PIN_PBKDF2_ITERATIONS: Final = 20_000
PIN_MAX_FAILED_ATTEMPTS: Final = 5
PIN_GLOBAL_MAX_FAILED_ATTEMPTS: Final = 20
PIN_FAILURE_WINDOW_SEC: Final = 300
PIN_LOCKOUT_DURATION_SEC: Final = 300

# Modes d'armement
MODE_HOME: Final = "armed_home"
MODE_AWAY: Final = "armed_away"
MODE_NIGHT: Final = "armed_night"
ARM_MODES: Final = [MODE_HOME, MODE_AWAY, MODE_NIGHT]

# États système
STATE_DISARMED: Final = "disarmed"
STATE_ARMING: Final = "arming"
STATE_ARMED_HOME: Final = "armed_home"
STATE_ARMED_AWAY: Final = "armed_away"
STATE_ARMED_NIGHT: Final = "armed_night"
STATE_PARTIALLY_ARMED: Final = "partially_armed"
STATE_PENDING: Final = "pending"
STATE_TRIGGERED: Final = "triggered"

# Comportements capteur par mode
BEHAVIOR_OFF: Final = "off"
BEHAVIOR_DELAYED: Final = "delayed"
BEHAVIOR_INSTANT: Final = "instant"
VALID_BEHAVIORS: Final = [BEHAVIOR_OFF, BEHAVIOR_DELAYED, BEHAVIOR_INSTANT]

# Politiques sirènes par mode
SIREN_ALL: Final = "all"
SIREN_INTERIOR_ONLY: Final = "interior_only"
SIREN_SILENT: Final = "silent"
VALID_SIREN_POLICIES: Final = [SIREN_ALL, SIREN_INTERIOR_ONLY, SIREN_SILENT]

# Catégories de capteurs
CATEGORY_OPENING: Final = "opening"
CATEGORY_MOTION: Final = "motion"
CATEGORY_TAMPER: Final = "tamper"
CATEGORY_TECHNICAL: Final = "technical"

# Clés de configuration
CONF_NAME: Final = "name"
CONF_PIN_CODE: Final = "pin_code"
CONF_DURESS_CODE: Final = "duress_code"
CONF_PIN_USERS: Final = "pin_users"
CONF_RFID_BADGES: Final = "rfid_badges"
CONF_OPENING_SENSORS: Final = "opening_sensors"
CONF_MOTION_SENSORS: Final = "motion_sensors"
CONF_TAMPER_SENSORS: Final = "tamper_sensors"
CONF_TECHNICAL_SENSORS: Final = "technical_sensors"
CONF_INTERIOR_SIRENS: Final = "interior_sirens"
CONF_EXTERIOR_SIRENS: Final = "exterior_sirens"
CONF_GOOGLE_SPEAKERS: Final = "google_speakers"
CONF_ALEXA_SPEAKERS: Final = "alexa_speakers"
CONF_NOTIFY_SERVICES: Final = "notify_services"
CONF_PUSH_ENABLED: Final = "push_enabled"
CONF_CAMERAS: Final = "cameras"
CONF_ZONES: Final = "zones"
CONF_HOME_ZONE: Final = "home_zone"
CONF_PERSONS: Final = "persons"
CONF_INTRUSION_CONFIRMATION: Final = "intrusion_confirmation_enabled"
CONF_INTRUSION_DELAY: Final = "intrusion_confirmation_delay_sec"
CONF_BYPASS_OPEN: Final = "bypass_open_sensors"
CONF_GEO_AUTO_ARM: Final = "geo_auto_arm_enabled"
CONF_GEO_DISTANCE: Final = "geo_reminder_distance_meters"
CONF_GEO_AUTO_DISARM: Final = "geo_auto_disarm_enabled"
CONF_MODE_CONFIGS: Final = "mode_configs"
CONF_SENSOR_RULES: Final = "sensor_rules"
CONF_TTS_ENABLED: Final = "tts_enabled"
CONF_TTS_RULES: Final = "tts_rules"

DEFAULT_MODE_CONFIGS: Final[dict[str, dict]] = {
    MODE_HOME: {
        "label": "Présent",
        "exit_delay": 5,
        "entry_delay": 15,
        "siren_policy": SIREN_INTERIOR_ONLY,
        "auto_bypass_open": False,
        "category_defaults": {
            CATEGORY_OPENING: BEHAVIOR_DELAYED,
            CATEGORY_MOTION: BEHAVIOR_OFF,
            CATEGORY_TAMPER: BEHAVIOR_INSTANT,
            CATEGORY_TECHNICAL: BEHAVIOR_INSTANT,
        },
    },
    MODE_AWAY: {
        "label": "Absent",
        "exit_delay": 15,
        "entry_delay": 20,
        "siren_policy": SIREN_ALL,
        "auto_bypass_open": False,
        "category_defaults": {
            CATEGORY_OPENING: BEHAVIOR_DELAYED,
            CATEGORY_MOTION: BEHAVIOR_INSTANT,
            CATEGORY_TAMPER: BEHAVIOR_INSTANT,
            CATEGORY_TECHNICAL: BEHAVIOR_INSTANT,
        },
    },
    MODE_NIGHT: {
        "label": "Nuit",
        "exit_delay": 0,
        "entry_delay": 0,
        "siren_policy": SIREN_INTERIOR_ONLY,
        "auto_bypass_open": True,
        "category_defaults": {
            CATEGORY_OPENING: BEHAVIOR_INSTANT,
            CATEGORY_MOTION: BEHAVIOR_OFF,
            CATEGORY_TAMPER: BEHAVIOR_INSTANT,
            CATEGORY_TECHNICAL: BEHAVIOR_INSTANT,
        },
    },
}

DEFAULT_ALARM_ZONES: Final[list[dict[str, str]]] = [
    {"id": "zone_maison", "name": "Maison"},
    {"id": "zone_garage", "name": "Garage"},
    {"id": "zone_jardin", "name": "Jardin"},
]

DEFAULT_LOGICS: Final[dict[str, Any]] = {
    "intrusion_confirmation_enabled": False,
    "intrusion_confirmation_delay_sec": 30,
    "bypass_open_sensors": False,
    "disarm_after_trigger": False,
    "geo_auto_arm_enabled": False,
    "geo_reminder_distance_meters": 250,
    "geo_auto_disarm_enabled": False,
    "geo_leave_notify_enabled": False,
    "jamming_detection_enabled": True,
    "jamming_threshold_count": 8,
    "jamming_threshold_percent": 0,
    "jamming_trigger_alarm_when_armed": False,
    "power_monitor_entity_id": "",
    "power_monitor_battery_entity_id": "",
    "heartbeat_enabled": False,
    "heartbeat_interval_hours": 24,
    "weekly_selftest_enabled": False,
    "weekly_selftest_day": 0,
    "weekly_selftest_time": "10:00",
    "schedules": {
        "armed_home": [{"id": "sched_home_1", "enabled": False, "armTime": "22:00", "disarmTime": "07:00", "days": [1, 2, 3, 4, 5, 6, 0]}],
        "armed_away": [{"id": "sched_away_1", "enabled": False, "armTime": "08:30", "disarmTime": "18:00", "days": [1, 2, 3, 4, 5]}],
        "armed_night": [{"id": "sched_night_1", "enabled": False, "armTime": "23:00", "disarmTime": "06:30", "days": [1, 2, 3, 4, 5, 6, 0]}],
    },
    "trigger_actions": [],
}

DEFAULT_TTS_RULES: Final[dict[str, dict]] = {
    "arming": {
        "enabled": True,
        "template": "Activation du mode {mode} dans {delay} secondes.",
    },
    "armed": {
        "enabled": True,
        "template": "Système d'alarme armé en mode {mode}.",
    },
    "disarmed": {
        "enabled": True,
        "template": "Alarme désarmée par {actor}.",
    },
    "entry_delay": {
        "enabled": True,
        "template": "Délai d'entrée déclenché sur {sensor}. Veuillez composer votre code ou présenter votre badge.",
    },
    "intrusion": {
        "enabled": True,
        "template": "Alerte intrusion ! Déclenchement détecté sur {sensor}.",
    },
    "tamper": {
        "enabled": True,
        "template": "Alerte sabotage détectée sur {sensor}.",
    },
    "technical": {
        "enabled": True,
        "template": "Alerte technique critique sur {sensor}. Intervention immédiate requise.",
    },
}

# Services
SERVICE_SET_SENSOR_RULE: Final = "set_sensor_mode_rule"
SERVICE_SET_MODE_CONFIG: Final = "set_mode_config"
SERVICE_SCAN_RFID: Final = "scan_rfid"
SERVICE_ANNOUNCE_TTS: Final = "announce_tts"
SERVICE_SILENCE_SIRENS: Final = "silence_sirens"
SERVICE_PANIC: Final = "trigger_panic"

# Preset injecté lors de l'export depuis l'application web Sentinelle
PRESET_EXPORT_CONFIG: Final[dict] = {
    "sensors": [],
    "pin_users": [],
    "rfid_badges": [],
    "interior_sirens": [],
    "exterior_sirens": [],
    "google_speakers": [],
    "alexa_speakers": [],
    "cameras": [],
    "zones": ["zone.home"],
    "persons": [],
    "logics": DEFAULT_LOGICS,
    "mode_configs": DEFAULT_MODE_CONFIGS,
}
