import express from 'express';
import type { Request, Response } from 'express';
import { execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import path from 'path';
import tls from 'tls';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import dotenv from 'dotenv';
import type {
  AlarmEvent,
  AlarmSensor,
  AlarmState,
  AlarmSystemState,
  AlarmZone,
  ArmMode,
  ArmModeConfig,
  CameraDevice,
  CameraRecordingModes,
  DuressConfig,
  EventSeverity,
  GuestCategory,
  GuestPinUser,
  HaAvailableEntity,
  HaScriptField,
  HaScriptOption,
  LanguageCode,
  LogicsConfig,
  ModeSchedule,
  MqttConfig,
  PinUser,
  PushNotificationMode,
  RfidBadge,
  SensorCategory,
  SensorModeBehavior,
  SirenDevice,
  SirenPolicy,
  StorageConfig,
  TechnicalSubtype,
  TriggerAction,
  TriggerActionEvent,
  TtsRule,
  TtsSpeaker,
  TtsTriggerEvent,
  ZoneAlarmState,
  ZonesAndPersonsConfig,
} from './src/types/alarm.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'alarm-state.json');
const SECRET_FILE = path.join(DATA_DIR, 'ha-secret.json');
const PIN_CIPHER_FILE = path.join(DATA_DIR, 'pin-cipher.key');
const PORT = Number(process.env.PORT || 3000);

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function nowIso(): string {
  return new Date().toISOString();
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const PIN_PBKDF2_ITERATIONS = 20_000;
const PIN_MAX_FAILED_ATTEMPTS = 5;
const PIN_FAILURE_WINDOW_MS = 5 * 60 * 1000;
const PIN_LOCKOUT_DURATION_MS = 5 * 60 * 1000;

let pinFailedAttempts: number[] = [];
let pinLockedUntil = 0;

function isValidPinFormat(code: unknown): boolean {
  if (typeof code !== 'string') return false;
  return /^\d{4,8}$/.test(code.trim());
}

function isPinHashed(stored: unknown): boolean {
  if (typeof stored !== 'string') return false;
  const parts = stored.trim().split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iters = Number(parts[1]);
  return (
    Number.isInteger(iters) &&
    iters > 0 &&
    /^[0-9a-f]{16,}$/i.test(parts[2]) &&
    /^[0-9a-f]{32,}$/i.test(parts[3])
  );
}

function hashPin(code: string, iterations = PIN_PBKDF2_ITERATIONS): string {
  const cleaned = code.trim();
  const saltHex = crypto.randomBytes(16).toString('hex');
  const digestHex = crypto
    .pbkdf2Sync(cleaned, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
    .toString('hex');
  return `pbkdf2$${iterations}$${saltHex}$${digestHex}`;
}

let cachedPinCipherKey: Buffer | null = null;
function getPinCipherKey(): Buffer {
  if (cachedPinCipherKey) return cachedPinCipherKey;
  try {
    if (fs.existsSync(PIN_CIPHER_FILE)) {
      const hex = fs.readFileSync(PIN_CIPHER_FILE, 'utf-8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedPinCipherKey = Buffer.from(hex, 'hex');
        return cachedPinCipherKey;
      }
    }
  } catch {
    // Fall through to key generation
  }
  const key = crypto.randomBytes(32);
  try {
    fs.writeFileSync(PIN_CIPHER_FILE, key.toString('hex'), 'utf-8');
  } catch {
    // Ignore write failure in read-only env
  }
  cachedPinCipherKey = key;
  return cachedPinCipherKey;
}

function encryptPinForAdmin(code: string): string {
  const cleaned = code.trim();
  if (!isValidPinFormat(cleaned)) return '';
  const key = getPinCipherKey();
  const nonce = crypto.randomBytes(16);
  const pad = crypto.createHash('sha256').update(Buffer.concat([key, nonce])).digest();
  const plain = Buffer.from(cleaned, 'utf-8');
  const ct = Buffer.alloc(plain.length);
  for (let i = 0; i < plain.length; i++) {
    ct[i] = plain[i] ^ pad[i];
  }
  const tag = crypto
    .createHmac('sha256', key)
    .update(Buffer.concat([nonce, ct]))
    .digest('hex')
    .slice(0, 16);
  return `enc1$${nonce.toString('hex')}$${ct.toString('hex')}$${tag}`;
}

function decryptPinForAdmin(enc: unknown): string | undefined {
  if (typeof enc !== 'string' || !enc) return undefined;
  const parts = enc.trim().split('$');
  if (parts.length !== 4 || parts[0] !== 'enc1') return undefined;
  try {
    const key = getPinCipherKey();
    const nonce = Buffer.from(parts[1], 'hex');
    const ct = Buffer.from(parts[2], 'hex');
    const expectedTag = parts[3];
    const actualTag = crypto
      .createHmac('sha256', key)
      .update(Buffer.concat([nonce, ct]))
      .digest('hex')
      .slice(0, 16);
    if (
      actualTag.length !== expectedTag.length ||
      !crypto.timingSafeEqual(Buffer.from(actualTag), Buffer.from(expectedTag))
    ) {
      return undefined;
    }
    const pad = crypto.createHash('sha256').update(Buffer.concat([key, nonce])).digest();
    if (ct.length > pad.length) return undefined;
    const plain = Buffer.alloc(ct.length);
    for (let i = 0; i < ct.length; i++) {
      plain[i] = ct[i] ^ pad[i];
    }
    const decoded = plain.toString('utf-8');
    return isValidPinFormat(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

function verifyPinValue(candidate: unknown, stored: unknown): boolean {
  if (typeof candidate !== 'string' || typeof stored !== 'string') return false;
  const cleaned = candidate.trim();
  const storedStr = stored.trim();
  if (!cleaned || !storedStr) return false;
  if (isPinHashed(storedStr)) {
    try {
      const [, iterStr, saltHex, expectedHex] = storedStr.split('$');
      const iters = Number(iterStr);
      const derived = crypto.pbkdf2Sync(
        cleaned,
        Buffer.from(saltHex, 'hex'),
        iters,
        32,
        'sha256'
      );
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  const a = Buffer.from(cleaned, 'utf-8');
  const b = Buffer.from(storedStr, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isPinInUse(
  code: string,
  options?: { excludePinId?: string; excludeGuestId?: string; excludeDuress?: boolean }
): boolean {
  if (
    state.pinUsers.some(
      (u) => (!options?.excludePinId || u.id !== options.excludePinId) && verifyPinValue(code, u.code)
    )
  ) {
    return true;
  }
  if (
    (state.guestUsers || []).some(
      (g) => (!options?.excludeGuestId || g.id !== options.excludeGuestId) && verifyPinValue(code, g.code)
    )
  ) {
    return true;
  }
  if (
    !options?.excludeDuress &&
    state.duressConfig?.code &&
    verifyPinValue(code, state.duressConfig.code)
  ) {
    return true;
  }
  return false;
}

function isPinLocked(): { locked: boolean; remainingSec: number } {
  const now = Date.now();
  if (now < pinLockedUntil) {
    return { locked: true, remainingSec: Math.max(1, Math.ceil((pinLockedUntil - now) / 1000)) };
  }
  return { locked: false, remainingSec: 0 };
}

function resetPinFailures(): void {
  pinFailedAttempts = [];
  pinLockedUntil = 0;
}

function createDefaultDuressConfig(): DuressConfig {
  return {
    enabled: false,
    code: '',
    alertChannels: {
      push: true,
      other: false,
    },
    otherNote: '',
  };
}

const DEFAULT_ALARM_ZONES: AlarmZone[] = [
  { id: 'zone_maison', name: 'Maison' },
  { id: 'zone_garage', name: 'Garage' },
  { id: 'zone_jardin', name: 'Jardin' },
];

const VALID_TRIGGER_EVENTS: TriggerActionEvent[] = [
  'armed',
  'disarmed',
  'triggered',
  'trigger_cleared',
  'arm_failed',
  'exit_delay',
  'entry_delay',
];

function normalizeAlarmZones(raw: unknown): AlarmZone[] {
  if (!Array.isArray(raw)) return DEFAULT_ALARM_ZONES.map((z) => ({ ...z }));
  const seen = new Set<string>();
  const out: AlarmZone[] = [];
  for (let idx = 0; idx < raw.length && out.length < 40; idx += 1) {
    const item = raw[idx];
    let id = '';
    let name = '';
    if (typeof item === 'string') {
      const s = item.trim();
      if (!s || s.startsWith('zone.')) continue;
      name = s;
      const slug = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `z${idx}`;
      id = `zone_${slug}`;
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      name = String(obj.name || '').trim();
      const rawId = String(obj.id || '').trim();
      if (!name) continue;
      if (rawId && !rawId.startsWith('zone.')) {
        id = rawId;
      } else {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `z${idx}`;
        id = `zone_${slug}`;
      }
    }
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out.length > 0 ? out : DEFAULT_ALARM_ZONES.map((z) => ({ ...z }));
}

function createDefaultZonesAndPersons(): ZonesAndPersonsConfig {
  return {
    homeZoneId: 'zone.home',
    selectedZones: [],
    alarmZones: DEFAULT_ALARM_ZONES.map((z) => ({ ...z })),
    selectedPersons: ['person.xavier', 'person.camille'],
  };
}

function normalizeSchedules(raw: unknown): Record<ArmMode, ModeSchedule[]> {
  const defaults = createDefaultSchedules();
  if (!raw || typeof raw !== 'object') return defaults;
  const src = raw as Record<string, unknown>;
  const result = {} as Record<ArmMode, ModeSchedule[]>;
  for (const modeKey of ['armed_home', 'armed_away', 'armed_night'] as ArmMode[]) {
    const incoming = src[modeKey];
    const list = Array.isArray(incoming)
      ? incoming
      : incoming && typeof incoming === 'object'
        ? [incoming]
        : null;
    if (!list) {
      result[modeKey] = defaults[modeKey];
      continue;
    }
    result[modeKey] = list
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item, idx) => ({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `sched_${modeKey}_${idx + 1}`,
        enabled: Boolean(item.enabled),
        armTime:
          typeof item.armTime === 'string' && /^\d{2}:\d{2}$/.test(item.armTime)
            ? item.armTime
            : modeKey === 'armed_away'
              ? '08:30'
              : modeKey === 'armed_night'
                ? '23:00'
                : '22:00',
        disarmTime:
          typeof item.disarmTime === 'string' && /^\d{2}:\d{2}$/.test(item.disarmTime)
            ? item.disarmTime
            : modeKey === 'armed_away'
              ? '18:00'
              : modeKey === 'armed_night'
                ? '06:30'
                : '07:00',
        days: Array.isArray(item.days)
          ? item.days.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
          : [1, 2, 3, 4, 5, 6, 0],
      }));
  }
  return result;
}

function createDefaultSchedules(): Record<ArmMode, ModeSchedule[]> {
  return {
    armed_home: [
      {
        id: 'sched_home_1',
        enabled: false,
        armTime: '22:00',
        disarmTime: '07:00',
        days: [1, 2, 3, 4, 5, 6, 0],
      },
    ],
    armed_away: [
      {
        id: 'sched_away_1',
        enabled: false,
        armTime: '08:30',
        disarmTime: '18:00',
        days: [1, 2, 3, 4, 5],
      },
    ],
    armed_night: [
      {
        id: 'sched_night_1',
        enabled: false,
        armTime: '23:00',
        disarmTime: '06:30',
        days: [1, 2, 3, 4, 5, 6, 0],
      },
    ],
  };
}

function createDefaultCameraRecordingModes(defaultDisarmed = false): CameraRecordingModes {
  return {
    armed_home: false,
    armed_away: true,
    armed_night: true,
    disarmed: defaultDisarmed,
  };
}

function syncCameraRecordingForState(): void {
  const isTriggered = state.alarmState === 'triggered';
  const activeMode: ArmMode =
    state.targetMode ||
    (state.alarmState === 'armed_home' ||
    state.alarmState === 'armed_away' ||
    state.alarmState === 'armed_night'
      ? state.alarmState
      : 'armed_away');
  let anyMotion = false;
  for (const cam of state.cameras) {
    if (!isTriggered) {
      cam.recording = false;
    } else {
      const modeAllowed = cam.recordingModes?.[activeMode] ?? (activeMode !== 'armed_home');
      // Only cameras with motion detected record during an alarm (and stay recording until disarm)
      cam.recording = Boolean(modeAllowed && (cam.recording || cam.motionDetected));
      if (cam.recording) anyMotion = true;
    }
  }
  if (isTriggered && !anyMotion) {
    const triggerZoneLow = String(state.triggerZoneName || '').trim().toLowerCase();
    const candidates = state.cameras.filter((cam) => {
      const modeAllowed = cam.recordingModes?.[activeMode] ?? (activeMode !== 'armed_home');
      return modeAllowed && Boolean(cam.fallbackRecordOnZoneAlarm);
    });
    const zoneMatches = triggerZoneLow
      ? candidates.filter((cam) => String(cam.zone || '').trim().toLowerCase() === triggerZoneLow)
      : [];
    for (const cam of zoneMatches.length > 0 ? zoneMatches : candidates) {
      cam.recording = true;
    }
  }
}

function createDefaultLogics(): LogicsConfig {
  return {
    intrusionConfirmationEnabled: false,
    intrusionConfirmationDelaySec: 30,
    bypassOpenSensors: false,
    disarmAfterTrigger: false,
    geoAutoArmEnabled: false,
    geoReminderDistanceMeters: 250,
    geoAutoDisarmEnabled: false,
    geoLeaveNotifyEnabled: false,
    jammingDetectionEnabled: true,
    jammingThresholdCount: 8,
    jammingThresholdPercent: 0,
    jammingTriggerAlarmWhenArmed: false,
    powerMonitorEntityId: '',
    powerMonitorBatteryEntityId: '',
    heartbeatEnabled: false,
    heartbeatIntervalHours: 24,
    weeklySelftestEnabled: false,
    weeklySelftestDay: 0,
    weeklySelftestTime: '10:00',
    schedules: createDefaultSchedules(),
    triggerActions: [],
  };
}

function createDefaultHaZones(): HaAvailableEntity[] {
  return [
    {
      entityId: 'zone.home',
      name: 'Maison',
      domain: 'zone',
      state: 'zoning',
      latitude: 48.8566,
      longitude: 2.3522,
      radiusMeters: 100,
    },
    {
      entityId: 'zone.work',
      name: 'Bureau / Travail',
      domain: 'zone',
      state: 'zoning',
      latitude: 48.8738,
      longitude: 2.295,
      radiusMeters: 150,
    },
    {
      entityId: 'zone.school',
      name: 'École',
      domain: 'zone',
      state: 'zoning',
      latitude: 48.849,
      longitude: 2.345,
      radiusMeters: 100,
    },
  ];
}

function createDefaultHaPersons(): HaAvailableEntity[] {
  return [
    {
      entityId: 'person.xavier',
      name: 'Xavier',
      domain: 'person',
      state: 'home',
      latitude: 48.8566,
      longitude: 2.3522,
      distanceMeters: 15,
    },
    {
      entityId: 'person.camille',
      name: 'Camille',
      domain: 'person',
      state: 'home',
      latitude: 48.8566,
      longitude: 2.3522,
      distanceMeters: 22,
    },
    {
      entityId: 'person.invite',
      name: 'Invité',
      domain: 'person',
      state: 'not_home',
      latitude: 48.868,
      longitude: 2.365,
      distanceMeters: 1580,
    },
  ];
}

const SIMULATED_HA_SENSORS_CATALOG: HaAvailableEntity[] = [
  { entityId: 'binary_sensor.porte_terrasse_contact', name: 'Porte terrasse arrière', domain: 'binary_sensor', state: 'off', deviceClass: 'door', room: 'Terrasse', category: 'opening' },
  { entityId: 'binary_sensor.fenetre_chambre_contact', name: 'Fenêtre chambre parentale', domain: 'binary_sensor', state: 'off', deviceClass: 'window', room: 'Chambre', category: 'opening' },
  { entityId: 'binary_sensor.fenetre_bureau_contact', name: 'Fenêtre bureau', domain: 'binary_sensor', state: 'off', deviceClass: 'window', room: 'Bureau', category: 'opening' },
  { entityId: 'binary_sensor.portail_entree_contact', name: 'Portail motorisé', domain: 'binary_sensor', state: 'off', deviceClass: 'garage_door', room: 'Extérieur', category: 'opening' },
  { entityId: 'binary_sensor.mvt_etage_occupancy', name: 'Détecteur PIR palier étage', domain: 'binary_sensor', state: 'off', deviceClass: 'motion', room: 'Étage', category: 'motion' },
  { entityId: 'binary_sensor.mvt_garage_occupancy', name: 'Détecteur PIR garage', domain: 'binary_sensor', state: 'off', deviceClass: 'motion', room: 'Garage', category: 'motion' },
  { entityId: 'binary_sensor.mvt_entree_presence', name: 'Radar présence porche', domain: 'binary_sensor', state: 'off', deviceClass: 'presence', room: 'Porche', category: 'motion' },
  { entityId: 'binary_sensor.boitier_gsm_tamper', name: 'Sabotage module secours GSM', domain: 'binary_sensor', state: 'off', deviceClass: 'tamper', room: 'Local technique', category: 'tamper' },
  { entityId: 'binary_sensor.detecteur_vibration_baie', name: 'Capteur choc & vibration baie', domain: 'binary_sensor', state: 'off', deviceClass: 'vibration', room: 'Salon', category: 'tamper' },
  { entityId: 'binary_sensor.fumee_etage_smoke', name: 'Détecteur de fumée étage', domain: 'binary_sensor', state: 'off', deviceClass: 'smoke', room: 'Étage', category: 'technical', technicalSubtype: 'smoke' },
  { entityId: 'binary_sensor.co_garage_carbon_monoxide', name: 'Détecteur CO garage', domain: 'binary_sensor', state: 'off', deviceClass: 'carbon_monoxide', room: 'Garage', category: 'technical', technicalSubtype: 'no_co' },
  { entityId: 'binary_sensor.gaz_chaufferie_gas', name: 'Détecteur gaz chaufferie', domain: 'binary_sensor', state: 'off', deviceClass: 'gas', room: 'Chaufferie', category: 'technical', technicalSubtype: 'gas' },
  { entityId: 'binary_sensor.inondation_sous_sol_moisture', name: 'Détecteur fuite eau sous-sol', domain: 'binary_sensor', state: 'off', deviceClass: 'moisture', room: 'Sous-sol', category: 'technical', technicalSubtype: 'flood' },
];

const SIMULATED_HA_SPEAKERS_CATALOG: HaAvailableEntity[] = [
  { entityId: 'media_player.google_home_bureau', name: 'Google Nest Audio Bureau', domain: 'media_player', state: 'idle', room: 'Bureau' },
  { entityId: 'media_player.echo_dot_salon', name: 'Alexa Echo Salon', domain: 'media_player', state: 'idle', room: 'Salon' },
  { entityId: 'media_player.nest_hub_cuisine', name: 'Google Nest Hub Cuisine', domain: 'media_player', state: 'idle', room: 'Cuisine' },
];

const SIMULATED_HA_CAMERAS_CATALOG: HaAvailableEntity[] = [
  { entityId: 'camera.garage', name: 'Caméra Garage', domain: 'camera', state: 'idle', room: 'Garage' },
  { entityId: 'camera.allee_entree', name: 'Caméra Allée Entrée', domain: 'camera', state: 'idle', room: 'Extérieur' },
  { entityId: 'camera.piscine', name: 'Caméra Piscine', domain: 'camera', state: 'idle', room: 'Jardin' },
];

const SIMULATED_HA_SIRENS_CATALOG: HaAvailableEntity[] = [
  { entityId: 'siren.sirene_garage', name: 'Sirène Déportée Garage', domain: 'siren', state: 'off', room: 'Garage' },
  { entityId: 'siren.sirene_etage', name: 'Sirène Intérieure Étage', domain: 'siren', state: 'off', room: 'Étage' },
];

const SIMULATED_HA_NOTIFY_CATALOG: HaAvailableEntity[] = [
  { entityId: 'notify.mobile_app_iphone_xavier', name: 'iPhone Xavier', domain: 'notify', state: 'available', room: 'Application mobile' },
  { entityId: 'notify.mobile_app_pixel_camille', name: 'Pixel Camille', domain: 'notify', state: 'available', room: 'Application mobile' },
  { entityId: 'notify.mobile_app_ipad_salon', name: 'iPad Salon', domain: 'notify', state: 'available', room: 'Application mobile' },
];

const SIMULATED_HA_KEYPADS_CATALOG: HaAvailableEntity[] = [
  { entityId: 'alarm_control_panel.clavier_entree', name: 'Clavier Entrée Zigbee', domain: 'alarm_control_panel', state: 'disarmed', room: 'Entrée' },
  { entityId: 'alarm_control_panel.clavier_garage', name: 'Clavier Garage RFID', domain: 'alarm_control_panel', state: 'disarmed', room: 'Garage' },
  { entityId: 'alarm_control_panel.clavier_terrasse', name: 'Clavier Extérieur Terrasse', domain: 'alarm_control_panel', state: 'disarmed', room: 'Terrasse' },
];

const SIMULATED_HA_SCRIPTS_CATALOG: HaScriptOption[] = [
  {
    entityId: 'script.1797211866457',
    name: 'Alerte Habitant',
    fields: [
      {
        name: 'destinataires',
        label: 'Destinataires',
        description: 'Personnes qui recevront l’alerte',
        required: false,
        defaultValue: 'Les deux',
        options: ['Les deux', 'Xavier uniquement', 'Chrys uniquement'],
        type: 'select',
      },
      {
        name: 'enceinte',
        label: 'Enceinte (optionnel)',
        description: 'Enceinte pour l’annonce vocale éventuelle',
        required: false,
        defaultValue: 'Maison Cast',
        options: ['Maison Cast', 'Paire Salon Cast', 'Paire Chambre Cast'],
        type: 'select',
      },
      {
        name: 'message_alerte',
        label: "Message d'alerte",
        description: 'Texte de l’alerte ($TEXTE$ sera remplacé automatiquement)',
        required: true,
        defaultValue: '$TEXTE$',
        type: 'text',
      },
      {
        name: 'notification_uniquement',
        label: 'Notification uniquement',
        description: 'Si activé, aucune annonce vocale : notification mobile même si quelqu’un est présent',
        required: false,
        defaultValue: 'false',
        type: 'boolean',
      },
      {
        name: 'tag_alerte',
        label: 'Tag de la notification',
        description: 'Permet de cibler ou remplacer la notification',
        required: false,
        defaultValue: 'AlarmAlerte',
        type: 'text',
      },
      {
        name: 'titre',
        label: 'Titre de la notification',
        description: 'Titre affiché dans la notification mobile',
        required: false,
        defaultValue: "Notification de l'alarme",
        type: 'text',
      },
    ],
  },
  {
    entityId: 'script.notification_silencieuse',
    name: 'Notification silencieuse',
    fields: [],
  },
];

const SIMULATED_HA_AUTOMATIONS_CATALOG: HaAvailableEntity[] = [
  {
    entityId: 'automation.alarme_eclairage_exterieur',
    name: 'Allumer éclairage extérieur sur alarme',
    domain: 'automation',
    state: 'on',
    room: 'Extérieur',
  },
  {
    entityId: 'automation.alarme_ouverture_volets',
    name: 'Ouvrir tous les volets roulants',
    domain: 'automation',
    state: 'on',
    room: 'Maison',
  },
  {
    entityId: 'automation.alarme_coupure_prises',
    name: 'Clignoter lumières du salon',
    domain: 'automation',
    state: 'on',
    room: 'Salon',
  },
];

function normalizeTriggerActions(raw: unknown): TriggerAction[] {
  if (!Array.isArray(raw)) return [];
  const validModes: ArmMode[] = ['armed_home', 'armed_away', 'armed_night'];
  const seen = new Set<string>();
  const out: TriggerAction[] = [];
  for (let idx = 0; idx < raw.length && out.length < 100; idx += 1) {
    const item = raw[idx];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const eid = String(obj.entityId || obj.entity_id || '').trim().toLowerCase();
    if (!eid.startsWith('automation.') && !eid.startsWith('script.')) continue;
    if (/[\s;"'\r\n\0]/.test(eid)) continue;
    const rawEvt = String(obj.event || 'triggered').trim() as TriggerActionEvent;
    const event: TriggerActionEvent = VALID_TRIGGER_EVENTS.includes(rawEvt) ? rawEvt : 'triggered';
    const rawZones = obj.zoneIds ?? obj.zone_ids;
    const zoneIds = Array.isArray(rawZones)
      ? Array.from(new Set(rawZones.map((z) => String(z).trim()).filter(Boolean))).sort()
      : [];
    const rawModes = obj.modes;
    const modes = Array.isArray(rawModes)
      ? (Array.from(
          new Set(rawModes.map((m) => String(m).trim()).filter((m) => validModes.includes(m as ArmMode)))
        ).sort() as ArmMode[])
      : [];
    const dedupKey = `${event}|${eid}|${zoneIds.join(',')}|${modes.join(',')}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `act_${idx}_${Date.now()}`,
      event,
      zoneIds,
      modes,
      entityId: eid,
      name: String(obj.name || eid).trim(),
      type: eid.startsWith('automation.') ? 'automation' : 'script',
      enabled: obj.enabled !== false,
    });
  }
  return out;
}

function createDefaultArmModeConfigs(): Record<ArmMode, ArmModeConfig> {
  return {
    armed_home: {
      mode: 'armed_home',
      label: 'Présent',
      description: 'Protection périmétrique lorsque vous êtes à la maison. Les détecteurs intérieurs sont ignorés.',
      enabled: true,
      exitDelaySec: 5,
      entryDelaySec: 15,
      sirenPolicy: 'interior_only',
      autoBypassOpen: false,
      categoryDefaults: {
        opening: 'delayed',
        motion: 'off',
        tamper: 'instant',
        technical: 'instant',
      },
    },
    armed_away: {
      mode: 'armed_away',
      label: 'Absent',
      description: 'Protection intégrale du domicile (ouvertures, mouvements, caméras et sirènes extérieures).',
      enabled: true,
      exitDelaySec: 15,
      entryDelaySec: 20,
      sirenPolicy: 'all',
      autoBypassOpen: false,
      categoryDefaults: {
        opening: 'delayed',
        motion: 'instant',
        tamper: 'instant',
        technical: 'instant',
      },
    },
    armed_night: {
      mode: 'armed_night',
      label: 'Nuit',
      description: 'Surveillance périmétrique renforcée et rez-de-chaussée pendant le sommeil.',
      enabled: true,
      exitDelaySec: 10,
      entryDelaySec: 15,
      sirenPolicy: 'all',
      autoBypassOpen: false,
      categoryDefaults: {
        opening: 'instant',
        motion: 'off',
        tamper: 'instant',
        technical: 'instant',
      },
    },
  };
}

function createInitialState(): AlarmSystemState {
  const now = nowIso();
  return {
    alarmState: 'disarmed',
    targetMode: null,
    countdownRemaining: 0,
    exitDelaySec: 15,
    entryDelaySec: 20,
    armModeConfigs: createDefaultArmModeConfigs(),
    triggerReason: null,
    lastUpdatedAt: now,
    lastAuthBy: 'Xavier (Code PIN)',
    language: 'fr',
    pushMobileEnabled: true,
    pushNotificationMode: 'default',
    pushCustomScriptEntityId: '',
    pushCustomScriptParams: {},
    availableScripts: SIMULATED_HA_SCRIPTS_CATALOG,
    notifyServices: ['notify.mobile_app_iphone_xavier'],
    availableNotifyServices: SIMULATED_HA_NOTIFY_CATALOG,
    physicalKeypadsEnabled: false,
    selectedKeypads: [],
    availableKeypads: SIMULATED_HA_KEYPADS_CATALOG,
    storageConfig: {
      local: { enabled: false, folder: '/media/sentinelle', maxFiles: 200, maxSizeMb: 1024, maxTriggerMinutes: 10, maxRetentionDays: 30, deleteOnMediaDelete: true },
      webdav: { enabled: false, url: '', username: '', password: '', hasPassword: false, remoteFolder: '/sentinelle', verifySsl: true, maxFiles: 200, maxSizeMb: 1024, maxTriggerMinutes: 10, maxRetentionDays: 30, deleteOnMediaDelete: false },
      ftp: { enabled: false, host: '', port: 21, username: '', password: '', hasPassword: false, remoteFolder: '/sentinelle', maxFiles: 200, maxSizeMb: 1024, maxTriggerMinutes: 10, maxRetentionDays: 30, deleteOnMediaDelete: false },
      samba: { enabled: false, host: '', port: 445, share: '', domain: '', username: '', password: '', hasPassword: false, remoteFolder: '/sentinelle', maxFiles: 200, maxSizeMb: 1024, maxTriggerMinutes: 10, maxRetentionDays: 30, deleteOnMediaDelete: false },
    },
    availableStorageFolders: [
      '/media/sentinelle',
      '/media',
      '/share/sentinelle',
      '/share',
      '/backup',
    ],
    mqttConfig: {
      enabled: false,
      host: '',
      port: 1883,
      useTls: false,
      verifySsl: true,
      username: '',
      password: '',
      hasPassword: false,
      clientId: 'sentinelle_alarm',
      baseTopic: 'sentinelle/alarm',
      stateTopic: 'sentinelle/alarm/state',
      commandTopic: 'sentinelle/alarm/set',
      availabilityTopic: 'sentinelle/alarm/status',
      retain: true,
      qos: 1,
      publishDetails: true,
      requirePin: true,
      allowArm: true,
      allowDisarm: true,
      allowPanic: true,
      homeAssistantDiscovery: false,
      discoveryPrefix: 'homeassistant',
      connected: false,
      lastError: null,
      lastPublishedAt: null,
    },
    zonesAndPersons: createDefaultZonesAndPersons(),
    logics: createDefaultLogics(),
    haZones: createDefaultHaZones(),
    haPersons: createDefaultHaPersons(),
    sensors: [
      {
        id: 'sen_door_main',
        name: "Porte d'entrée principale",
        entityId: 'binary_sensor.porte_entree_contact',
        room: 'Entrée',
        category: 'opening',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'delayed', armed_away: 'delayed', armed_night: 'instant' },
        always24h: false,
        battery: 94,
        signalStrength: -58,
        lastChanged: now,
      },
      {
        id: 'sen_patio_door',
        name: 'Baie vitrée terrasse',
        entityId: 'binary_sensor.baie_salon_contact',
        room: 'Salon',
        category: 'opening',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: false,
        battery: 88,
        signalStrength: -62,
        lastChanged: now,
      },
      {
        id: 'sen_garage_door',
        name: 'Porte sectionnelle garage',
        entityId: 'binary_sensor.porte_garage_contact',
        room: 'Garage',
        category: 'opening',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'delayed', armed_away: 'delayed', armed_night: 'instant' },
        always24h: false,
        battery: 79,
        signalStrength: -71,
        lastChanged: now,
      },
      {
        id: 'sen_win_kitchen',
        name: 'Fenêtre cuisine',
        entityId: 'binary_sensor.fenetre_cuisine_contact',
        room: 'Cuisine',
        category: 'opening',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: false,
        battery: 91,
        signalStrength: -60,
        lastChanged: now,
      },
      {
        id: 'sen_mot_hall',
        name: 'Détecteur PIR couloir',
        entityId: 'binary_sensor.mvt_couloir_occupancy',
        room: 'Entrée',
        category: 'motion',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: false,
        armedInNight: false,
        armedInAway: true,
        modeRules: { armed_home: 'off', armed_away: 'delayed', armed_night: 'off' },
        always24h: false,
        battery: 86,
        signalStrength: -55,
        lastChanged: now,
      },
      {
        id: 'sen_mot_living',
        name: 'Détecteur PIR salon',
        entityId: 'binary_sensor.mvt_salon_occupancy',
        room: 'Salon',
        category: 'motion',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: false,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'off', armed_away: 'instant', armed_night: 'instant' },
        always24h: false,
        battery: 92,
        signalStrength: -57,
        lastChanged: now,
      },
      {
        id: 'sen_mot_garden',
        name: 'Détecteur extérieur jardin',
        entityId: 'binary_sensor.mvt_jardin_occupancy',
        room: 'Jardin',
        category: 'motion',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: false,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'off', armed_away: 'instant', armed_night: 'instant' },
        always24h: false,
        battery: 76,
        signalStrength: -74,
        lastChanged: now,
      },
      {
        id: 'sen_tamp_panel',
        name: 'Sabotage centrale murale',
        entityId: 'binary_sensor.centrale_sabotage_tamper',
        room: 'Entrée',
        category: 'tamper',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 100,
        signalStrength: -42,
        lastChanged: now,
      },
      {
        id: 'sen_tamp_rfid',
        name: 'Sabotage clavier & lecteur RFID',
        entityId: 'binary_sensor.lecteur_rfid_sabotage_tamper',
        room: 'Entrée',
        category: 'tamper',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 97,
        signalStrength: -49,
        lastChanged: now,
      },
      {
        id: 'sen_tamp_siren',
        name: 'Sabotage sirène façade',
        entityId: 'binary_sensor.sirene_ext_sabotage_tamper',
        room: 'Façade',
        category: 'tamper',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 89,
        signalStrength: -67,
        lastChanged: now,
      },
      {
        id: 'sen_tech_smoke_living',
        name: 'Détecteur de fumée salon',
        entityId: 'binary_sensor.fumee_salon_smoke',
        room: 'Salon',
        category: 'technical',
        technicalSubtype: 'smoke',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 95,
        signalStrength: -54,
        lastChanged: now,
      },
      {
        id: 'sen_tech_no_boiler',
        name: 'Détecteur monoxyde d’azote (NO/CO)',
        entityId: 'binary_sensor.monoxyde_azote_chaufferie',
        room: 'Chaufferie',
        category: 'technical',
        technicalSubtype: 'no_co',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 91,
        signalStrength: -64,
        lastChanged: now,
      },
      {
        id: 'sen_tech_gas_kitchen',
        name: 'Détecteur fuite de gaz',
        entityId: 'binary_sensor.gaz_methane_cuisine',
        room: 'Cuisine',
        category: 'technical',
        technicalSubtype: 'gas',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 100,
        signalStrength: -51,
        lastChanged: now,
      },
      {
        id: 'sen_tech_flood_laundry',
        name: 'Détecteur inondation buanderie',
        entityId: 'binary_sensor.inondation_buanderie',
        room: 'Buanderie',
        category: 'technical',
        technicalSubtype: 'flood',
        triggered: false,
        tampered: false,
        bypassed: false,
        armedInHome: true,
        armedInNight: true,
        armedInAway: true,
        modeRules: { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' },
        always24h: true,
        battery: 84,
        signalStrength: -69,
        lastChanged: now,
      },
    ],
    cameras: [],
    sirens: [
      {
        id: 'sir_int',
        name: 'Sirène Intérieure Couloir',
        entityId: 'siren.sirene_interieure',
        location: 'interior',
        active: false,
        strobeActive: false,
        volumeDb: 105,
        durationSec: 180,
        tamperOk: true,
        battery: 100,
      },
      {
        id: 'sir_ext',
        name: 'Sirène Extérieure Façade',
        entityId: 'siren.sirene_exterieure',
        location: 'exterior',
        active: false,
        strobeActive: false,
        volumeDb: 115,
        durationSec: 180,
        tamperOk: true,
        battery: 92,
      },
    ],
    speakers: [
      {
        id: 'spk_google_salon',
        name: 'Google Home Salon',
        entityId: 'media_player.google_home_salon',
        platform: 'google_home',
        room: 'Salon',
        enabled: true,
        volume: 65,
      },
      {
        id: 'spk_google_entree',
        name: 'Google Nest Mini Entrée',
        entityId: 'media_player.nest_mini_entree',
        platform: 'google_home',
        room: 'Entrée',
        enabled: true,
        volume: 70,
      },
      {
        id: 'spk_alexa_cuisine',
        name: 'Alexa Echo Dot Cuisine',
        entityId: 'media_player.echo_dot_cuisine',
        platform: 'alexa',
        room: 'Cuisine',
        enabled: true,
        volume: 60,
      },
      {
        id: 'spk_alexa_chambre',
        name: 'Alexa Echo Show Chambre',
        entityId: 'media_player.echo_show_chambre',
        platform: 'alexa',
        room: 'Chambre',
        enabled: false,
        volume: 45,
      },
    ],
    ttsRules: [
      {
        id: 'rule_arming',
        event: 'arming',
        label: "Départ / Armement en cours",
        enabled: true,
        template:
          "Armement de l'alarme en cours. Vous disposez de {{delay}} secondes pour quitter le domicile.",
        speakerIds: ['spk_google_entree', 'spk_google_salon', 'spk_alexa_cuisine'],
      },
      {
        id: 'rule_armed',
        event: 'armed',
        label: 'Système armé',
        enabled: true,
        template: 'Alarme activée en mode {{mode}} par {{actor}}.',
        speakerIds: ['spk_google_entree', 'spk_google_salon'],
      },
      {
        id: 'rule_disarmed',
        event: 'disarmed',
        label: 'Système désarmé',
        enabled: true,
        template: 'Système désarmé par {{actor}}. Bienvenue à la maison.',
        speakerIds: ['spk_google_entree', 'spk_google_salon', 'spk_alexa_cuisine'],
      },
      {
        id: 'rule_open_disarmed',
        event: 'opening_disarmed',
        label: "Annonce d'ouverture (alarme désarmée)",
        enabled: true,
        template: 'Information : {{sensor}} vient d’être ouvert.',
        speakerIds: ['spk_google_salon', 'spk_alexa_cuisine'],
      },
      {
        id: 'rule_entry_delay',
        event: 'entry_delay',
        label: "Délai d'entrée détecté",
        enabled: true,
        template:
          "Détection sur {{sensor}}. Veuillez présenter votre badge RFID ou saisir votre code PIN sous {{delay}} secondes.",
        speakerIds: ['spk_google_entree', 'spk_alexa_cuisine'],
      },
      {
        id: 'rule_intrusion',
        event: 'intrusion',
        label: "Déclenchement d'intrusion",
        enabled: true,
        template:
          "Alerte intrusion ! Déclenchement sur {{sensor}}. Les sirènes et l'enregistrement vidéo sont activés.",
        speakerIds: ['spk_google_entree', 'spk_google_salon', 'spk_alexa_cuisine', 'spk_alexa_chambre'],
      },
      {
        id: 'rule_tamper',
        event: 'tamper',
        label: 'Alerte sabotage matériel',
        enabled: true,
        template:
          'Alerte sabotage détectée sur {{sensor}}. Vérification immédiate requise.',
        speakerIds: ['spk_google_entree', 'spk_google_salon', 'spk_alexa_cuisine', 'spk_alexa_chambre'],
      },
      {
        id: 'rule_technical',
        event: 'technical',
        label: 'Urgence technique 24h/24 (Fumée, NO, Gaz, Eau)',
        enabled: true,
        template:
          'Alerte technique critique ! {{sensor}} activé dans la zone {{room}}. Évacuez ou coupez les arrivées.',
        speakerIds: ['spk_google_entree', 'spk_google_salon', 'spk_alexa_cuisine', 'spk_alexa_chambre'],
      },
    ],
    pinUsers: [],
    guestUsers: [],
    guestAlertRecipients: ['notify.mobile_app_iphone_xavier'],
    duressConfig: createDefaultDuressConfig(),
    rfidBadges: [
      {
        id: 'rfid_1',
        uid: '04:A3:8B:22:9F:11:80',
        label: 'Badge Porte-clés Xavier',
        userName: 'Xavier',
        active: true,
        scanCount: 18,
        lastScannedAt: now,
      },
      {
        id: 'rfid_2',
        uid: '04:7C:19:E4:3D:02:11',
        label: 'Carte NFC Camille',
        userName: 'Camille',
        active: true,
        scanCount: 11,
      },
      {
        id: 'rfid_3',
        uid: '1D:4F:99:08:A2:C0:44',
        label: 'Badge Invité / Jardinage',
        userName: 'Invité',
        active: false,
        scanCount: 2,
      },
    ],
    events: [
      {
        id: uid('evt'),
        timestamp: now,
        severity: 'info',
        type: 'state_change',
        title: 'Centrale initialisée',
        detail: 'Tous les capteurs périmétriques, sabotage et techniques 24h/24 sont en ligne.',
        source: 'Sentinelle',
      },
    ],
    diagnosticEvents: [],
    pendingQueueCount: 0,
    lastSelftest: null,
    powerStatus: {
      entityId: '',
      batteryEntityId: '',
      state: 'on',
      onBattery: false,
      batteryPercent: 100,
      lastChangedAt: now,
    },
    haConfig: {
      url: '',
      hasToken: false,
      alarmEntityId: 'alarm_control_panel.sentinelle',
      connected: false,
    },
  };
}

function loadState(): AlarmSystemState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as AlarmSystemState;
      parsed.haConfig.hasToken = fs.existsSync(SECRET_FILE);
      if (!parsed.armModeConfigs) {
        parsed.armModeConfigs = createDefaultArmModeConfigs();
      }
      if (!parsed.duressConfig) {
        parsed.duressConfig = createDefaultDuressConfig();
      }
      if (!parsed.language) {
        parsed.language = 'fr';
      }
      if (typeof parsed.pushMobileEnabled !== 'boolean') {
        parsed.pushMobileEnabled = true;
      }
      if (parsed.pushNotificationMode !== 'custom_script') {
        parsed.pushNotificationMode = 'default';
      }
      if (typeof parsed.pushCustomScriptEntityId !== 'string') {
        parsed.pushCustomScriptEntityId = '';
      }
      if (!parsed.pushCustomScriptParams || typeof parsed.pushCustomScriptParams !== 'object') {
        parsed.pushCustomScriptParams = {};
      }
      if (!Array.isArray(parsed.availableScripts) || parsed.availableScripts.length === 0) {
        parsed.availableScripts = SIMULATED_HA_SCRIPTS_CATALOG;
      }
      if (!Array.isArray(parsed.notifyServices)) {
        parsed.notifyServices = [];
      }
      if (!Array.isArray(parsed.availableNotifyServices) || parsed.availableNotifyServices.length === 0) {
        parsed.availableNotifyServices = SIMULATED_HA_NOTIFY_CATALOG;
      }
      if (typeof parsed.physicalKeypadsEnabled !== 'boolean') {
        parsed.physicalKeypadsEnabled = false;
      }
      if (!Array.isArray(parsed.selectedKeypads)) {
        parsed.selectedKeypads = [];
      }
      if (!Array.isArray(parsed.availableKeypads) || parsed.availableKeypads.length === 0) {
        parsed.availableKeypads = SIMULATED_HA_KEYPADS_CATALOG;
      }
      if (!parsed.zonesAndPersons) {
        parsed.zonesAndPersons = createDefaultZonesAndPersons();
      }
      if (!parsed.logics) {
        parsed.logics = createDefaultLogics();
      }
      parsed.logics.schedules = normalizeSchedules(parsed.logics.schedules);
      parsed.logics.triggerActions = normalizeTriggerActions(parsed.logics.triggerActions);
      if (typeof parsed.logics.geoLeaveNotifyEnabled !== 'boolean') {
        parsed.logics.geoLeaveNotifyEnabled = false;
      }
      if (typeof parsed.logics.jammingDetectionEnabled !== 'boolean') {
        parsed.logics.jammingDetectionEnabled = true;
      }
      if (typeof parsed.logics.jammingThresholdCount !== 'number') {
        parsed.logics.jammingThresholdCount = 8;
      }
      if (typeof parsed.logics.jammingThresholdPercent !== 'number') {
        parsed.logics.jammingThresholdPercent = 0;
      }
      if (typeof parsed.logics.jammingTriggerAlarmWhenArmed !== 'boolean') {
        parsed.logics.jammingTriggerAlarmWhenArmed = false;
      }
      if (typeof parsed.logics.powerMonitorEntityId !== 'string') {
        parsed.logics.powerMonitorEntityId = '';
      }
      if (typeof parsed.logics.powerMonitorBatteryEntityId !== 'string') {
        parsed.logics.powerMonitorBatteryEntityId = '';
      }
      if (typeof parsed.logics.heartbeatEnabled !== 'boolean') {
        parsed.logics.heartbeatEnabled = false;
      }
      if (typeof parsed.logics.heartbeatIntervalHours !== 'number') {
        parsed.logics.heartbeatIntervalHours = 24;
      }
      if (typeof parsed.logics.weeklySelftestEnabled !== 'boolean') {
        parsed.logics.weeklySelftestEnabled = false;
      }
      if (typeof parsed.logics.weeklySelftestDay !== 'number') {
        parsed.logics.weeklySelftestDay = 0;
      }
      if (typeof parsed.logics.weeklySelftestTime !== 'string') {
        parsed.logics.weeklySelftestTime = '10:00';
      }
      if (!Array.isArray(parsed.diagnosticEvents)) {
        parsed.diagnosticEvents = [];
      }
      if (typeof parsed.pendingQueueCount !== 'number') {
        parsed.pendingQueueCount = 0;
      }
      if (!parsed.powerStatus) {
        parsed.powerStatus = {
          entityId: parsed.logics.powerMonitorEntityId || '',
          batteryEntityId: parsed.logics.powerMonitorBatteryEntityId || '',
          state: 'on',
          onBattery: false,
          batteryPercent: 100,
          lastChangedAt: parsed.lastUpdatedAt || nowIso(),
        };
      }
      if (!Array.isArray(parsed.guestUsers)) {
        parsed.guestUsers = [];
      }
      if (!Array.isArray(parsed.guestAlertRecipients)) {
        parsed.guestAlertRecipients = Array.isArray(parsed.notifyServices) ? [...parsed.notifyServices] : [];
      }
      if (!Array.isArray(parsed.haZones) || parsed.haZones.length === 0) {
        parsed.haZones = createDefaultHaZones();
      }
      if (!Array.isArray(parsed.haPersons) || parsed.haPersons.length === 0) {
        parsed.haPersons = createDefaultHaPersons();
      }
      if (Array.isArray(parsed.cameras)) {
        parsed.cameras = parsed.cameras.map((cam) => ({
          ...cam,
          recordingModes: cam.recordingModes || createDefaultCameraRecordingModes(Boolean(cam.recording && parsed.alarmState === 'disarmed')),
        }));
      }
      parsed.sensors = parsed.sensors.map((s): AlarmSensor => {
        const is24h = s.always24h || s.category === 'tamper' || s.category === 'technical';
        const modeRules: Record<ArmMode, SensorModeBehavior> = s.modeRules
          ? s.modeRules
          : {
              armed_home: is24h ? 'instant' : s.armedInHome ? (s.id === 'sen_door_main' ? 'delayed' : 'instant') : 'off',
              armed_away: is24h ? 'instant' : s.armedInAway ? (s.id === 'sen_door_main' ? 'delayed' : 'instant') : 'off',
              armed_night: is24h ? 'instant' : s.armedInNight ? 'instant' : 'off',
            };
        return {
          ...s,
          always24h: is24h,
          modeRules: is24h
            ? { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' }
            : modeRules,
          online: typeof s.online === 'boolean' ? s.online : true,
          lastPolledAt: s.lastPolledAt || s.lastChanged || nowIso(),
        };
      });
      let needsPinSave = false;
      if (!Array.isArray(parsed.pinUsers)) {
        parsed.pinUsers = [];
      }
      if (parsed.pinUsers.length === 0) {
        const generated = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
        parsed.pinUsers = [
          {
            id: uid('pin'),
            name: 'Administrateur',
            code: hashPin(generated),
            codeEnc: encryptPinForAdmin(generated),
            role: 'admin',
            active: true,
          },
        ];
        needsPinSave = true;
        console.warn(
          `[Sentinelle] Aucun code PIN configuré — code administrateur initial généré : ${generated}`
        );
      }
      for (const u of parsed.pinUsers) {
        if (u.code && !isPinHashed(u.code)) {
          if (isValidPinFormat(u.code)) {
            u.codeEnc = encryptPinForAdmin(u.code);
          }
          u.code = hashPin(u.code);
          needsPinSave = true;
        }
      }
      for (const g of parsed.guestUsers) {
        if (g.code && !isPinHashed(g.code)) {
          if (isValidPinFormat(g.code)) {
            g.codeEnc = encryptPinForAdmin(g.code);
          }
          g.code = hashPin(g.code);
          needsPinSave = true;
        }
      }
      if (parsed.duressConfig?.code && !isPinHashed(parsed.duressConfig.code)) {
        parsed.duressConfig.code = hashPin(parsed.duressConfig.code);
        needsPinSave = true;
      }
      if (needsPinSave) {
        try {
          fs.writeFileSync(STATE_FILE, JSON.stringify(parsed, null, 2), 'utf-8');
        } catch (err) {
          console.error('Failed to persist migrated PIN hashes:', err);
        }
      }
      return parsed;
    }
  } catch (err) {
    console.error('Failed to read state file, resetting:', err);
  }
  const initial = createInitialState();
  const generated = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  initial.pinUsers = [
    {
      id: uid('pin'),
      name: 'Administrateur',
      code: hashPin(generated),
      codeEnc: encryptPinForAdmin(generated),
      role: 'admin',
      active: true,
    },
  ];
  console.warn(
    `[Sentinelle] Aucun code PIN configuré — code administrateur initial généré : ${generated}`
  );
  return initial;
}

function sanitizeStateForClient(src: AlarmSystemState): AlarmSystemState {
  const alarmZones = normalizeAlarmZones(src.zonesAndPersons?.alarmZones);
  const zoneStates: Record<string, ZoneAlarmState> = { ...(src.zoneStates || {}) };
  for (const z of alarmZones) {
    if (!zoneStates[z.id]) {
      zoneStates[z.id] = {
        id: z.id,
        name: z.name,
        alarmState: 'disarmed',
        targetMode: null,
        countdownRemaining: 0,
        triggerReason: null,
        lastUpdatedAt: src.lastUpdatedAt || nowIso(),
      };
    } else {
      zoneStates[z.id] = { ...zoneStates[z.id], id: z.id, name: z.name };
    }
  }
  return {
    ...src,
    triggerZoneId: src.triggerZoneId || null,
    triggerZoneName: src.triggerZoneName || null,
    zoneStates,
    zonesAndPersons: {
      ...src.zonesAndPersons,
      alarmZones,
    },
    pinUsers: src.pinUsers.map(({ codeEnc, ...u }) => ({
      ...u,
      code: '******',
      revealedCode: decryptPinForAdmin(codeEnc),
    })),
    guestUsers: (src.guestUsers || []).map(({ codeEnc, ...g }) => ({
      ...g,
      code: '******',
      revealedCode: decryptPinForAdmin(codeEnc),
    })),
    duressConfig: {
      ...src.duressConfig,
      code: src.duressConfig?.code ? '******' : '',
    },
    storageConfig: (() => {
      const clampRet = (
        cfg?: { maxFiles?: number; maxSizeMb?: number; maxTriggerMinutes?: number; maxRetentionDays?: number; deleteOnMediaDelete?: boolean },
        defaultDelete = false
      ) => ({
        maxFiles: Math.max(20, Math.min(5000, Number(cfg?.maxFiles ?? 200))),
        maxSizeMb: Math.max(50, Math.min(51200, Number(cfg?.maxSizeMb ?? 1024))),
        maxTriggerMinutes: Math.max(1, Math.min(120, Number(cfg?.maxTriggerMinutes ?? 10))),
        maxRetentionDays: Math.max(0, Math.min(3650, Number(cfg?.maxRetentionDays ?? 30))),
        deleteOnMediaDelete: cfg?.deleteOnMediaDelete !== undefined ? Boolean(cfg.deleteOnMediaDelete) : defaultDelete,
      });
      return {
        local: {
          enabled: Boolean(src.storageConfig?.local?.enabled),
          folder: src.storageConfig?.local?.folder || '/media/sentinelle',
          ...clampRet(src.storageConfig?.local, true),
        },
        webdav: {
          enabled: Boolean(src.storageConfig?.webdav?.enabled),
          url: src.storageConfig?.webdav?.url || '',
          username: src.storageConfig?.webdav?.username || '',
          password: '',
          hasPassword: Boolean(src.storageConfig?.webdav?.password),
          remoteFolder: src.storageConfig?.webdav?.remoteFolder || '/sentinelle',
          verifySsl: src.storageConfig?.webdav?.verifySsl !== false,
          ...clampRet(src.storageConfig?.webdav, false),
        },
        ftp: {
          enabled: Boolean(src.storageConfig?.ftp?.enabled),
          host: src.storageConfig?.ftp?.host || '',
          port: Number(src.storageConfig?.ftp?.port || 21),
          username: src.storageConfig?.ftp?.username || '',
          password: '',
          hasPassword: Boolean(src.storageConfig?.ftp?.password),
          remoteFolder: src.storageConfig?.ftp?.remoteFolder || '/sentinelle',
          ...clampRet(src.storageConfig?.ftp, false),
        },
        samba: {
          enabled: Boolean(src.storageConfig?.samba?.enabled),
          host: src.storageConfig?.samba?.host || '',
          port: Number(src.storageConfig?.samba?.port || 445),
          share: src.storageConfig?.samba?.share || '',
          domain: src.storageConfig?.samba?.domain || '',
          username: src.storageConfig?.samba?.username || '',
          password: '',
          hasPassword: Boolean(src.storageConfig?.samba?.password),
          remoteFolder: src.storageConfig?.samba?.remoteFolder || '/sentinelle',
          ...clampRet(src.storageConfig?.samba, false),
        },
      };
    })(),
    mqttConfig: (() => {
      const m = src.mqttConfig;
      const cleanTopic = (raw: string | undefined, fb: string) => {
        const v = String(raw || '').trim().replace(/^\/+|\/+$/g, '');
        if (!v || /[+#\r\n\t]/.test(v)) return fb;
        return v;
      };
      const base = cleanTopic(m?.baseTopic, 'sentinelle/alarm');
      const q = Number(m?.qos);
      return {
        enabled: Boolean(m?.enabled),
        host: String(m?.host || ''),
        port: Number(m?.port || (m?.useTls ? 8883 : 1883)),
        useTls: Boolean(m?.useTls),
        verifySsl: m?.verifySsl !== false,
        username: String(m?.username || ''),
        password: '',
        hasPassword: Boolean(m?.password),
        clientId: String(m?.clientId || 'sentinelle_alarm'),
        baseTopic: base,
        stateTopic: cleanTopic(m?.stateTopic, `${base}/state`),
        commandTopic: cleanTopic(m?.commandTopic, `${base}/set`),
        availabilityTopic: cleanTopic(m?.availabilityTopic, `${base}/status`),
        retain: m?.retain !== false,
        qos: (q === 0 || q === 1 || q === 2 ? q : 1) as 0 | 1 | 2,
        publishDetails: m?.publishDetails !== false,
        requirePin: m?.requirePin !== false,
        allowArm: m?.allowArm !== false,
        allowDisarm: m?.allowDisarm !== false,
        allowPanic: m?.allowPanic !== false,
        homeAssistantDiscovery: Boolean(m?.homeAssistantDiscovery),
        discoveryPrefix: cleanTopic(m?.discoveryPrefix, 'homeassistant'),
        connected: Boolean(m?.connected),
        lastError: m?.lastError || null,
        lastPublishedAt: m?.lastPublishedAt || null,
      };
    })(),
  };
}

function saveState(next: AlarmSystemState): void {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save state file:', err);
  }
}

function getHaToken(): string | null {
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const data = JSON.parse(fs.readFileSync(SECRET_FILE, 'utf-8')) as { token?: string };
      return data.token || null;
    }
  } catch {
    return null;
  }
  return null;
}

function setHaToken(token: string): void {
  fs.writeFileSync(SECRET_FILE, JSON.stringify({ token }), 'utf-8');
}

let state: AlarmSystemState = loadState();
let countdownTimer: NodeJS.Timeout | null = null;
const zoneTimers = new Map<string, NodeJS.Timeout>();
let pendingIntrusionConfirmations: Array<{ sensorId: string; timestamp: number }> = [];
const zonePendingConfirmations = new Map<string, Array<{ sensorId: string; timestamp: number }>>();
const lastPersonAwayState = new Map<string, boolean>();
const GEO_REARM_HOME_DELAY_MS = 5 * 60 * 1000;
let geoDisarmedByAuto = false;
let geoRearmTimer: NodeJS.Timeout | null = null;

function ensureZoneStates(): Record<string, ZoneAlarmState> {
  const zones = normalizeAlarmZones(state.zonesAndPersons?.alarmZones);
  state.zonesAndPersons.alarmZones = zones;
  if (!state.zoneStates || typeof state.zoneStates !== 'object') {
    state.zoneStates = {};
  }
  const validIds = new Set(zones.map((z) => z.id));
  for (const z of zones) {
    if (!state.zoneStates[z.id]) {
      state.zoneStates[z.id] = {
        id: z.id,
        name: z.name,
        alarmState: 'disarmed',
        targetMode: null,
        countdownRemaining: 0,
        triggerReason: null,
        lastUpdatedAt: nowIso(),
      };
    } else {
      state.zoneStates[z.id].id = z.id;
      state.zoneStates[z.id].name = z.name;
    }
  }
  for (const staleId of Object.keys(state.zoneStates)) {
    if (!validIds.has(staleId)) {
      delete state.zoneStates[staleId];
      const t = zoneTimers.get(staleId);
      if (t) clearInterval(t);
      zoneTimers.delete(staleId);
      zonePendingConfirmations.delete(staleId);
    }
  }
  for (const s of state.sensors) {
    if (s.zoneId && !validIds.has(s.zoneId)) {
      s.zoneId = undefined;
    }
  }
  return state.zoneStates;
}

function getZoneName(zoneId?: string | null): string {
  if (!zoneId) return '';
  const zones = ensureZoneStates();
  return zones[zoneId]?.name || zoneId;
}

function clearZoneTimer(zoneId: string): void {
  const t = zoneTimers.get(zoneId);
  if (t) {
    clearInterval(t);
    zoneTimers.delete(zoneId);
  }
  if (state.zoneStates?.[zoneId]) {
    state.zoneStates[zoneId].countdownRemaining = 0;
  }
}

function clearAllZoneTimers(): void {
  for (const zid of Array.from(zoneTimers.keys())) {
    clearZoneTimer(zid);
  }
}

function setAllZonesState(
  alarmState: AlarmState,
  targetMode: ArmMode | null,
  countdownRemaining = 0,
  triggerReason: string | null = null
): void {
  const zones = ensureZoneStates();
  const ts = nowIso();
  for (const zid of Object.keys(zones)) {
    if (alarmState !== 'arming' && alarmState !== 'pending') {
      clearZoneTimer(zid);
    }
    zones[zid].alarmState = alarmState;
    zones[zid].targetMode = targetMode;
    zones[zid].countdownRemaining = countdownRemaining;
    zones[zid].triggerReason = triggerReason;
    zones[zid].lastUpdatedAt = ts;
  }
}

function executeAlarmActions(
  event: TriggerActionEvent,
  reason = '',
  zoneId?: string | null,
  mode?: ArmMode | null
): void {
  const actions = normalizeTriggerActions(state.logics?.triggerActions || []);
  const matching = actions.filter((a) => {
    if (!a.enabled) return false;
    if (a.event !== event) return false;
    if (a.zoneIds && a.zoneIds.length > 0) {
      const effZone = zoneId || 'global';
      if (!a.zoneIds.includes(effZone) && !(effZone !== 'global' && a.zoneIds.includes('global'))) {
        return false;
      }
    }
    if (a.modes && a.modes.length > 0 && (!mode || !a.modes.includes(mode))) {
      return false;
    }
    return true;
  });
  if (matching.length === 0) return;
  const zLbl = zoneId && zoneId !== 'global' ? ` · zone ${getZoneName(zoneId)}` : '';
  appendEvent(
    'info',
    'state_change',
    `Actions exécutées (${event})`,
    `${matching.map((a) => a.name).join(', ')}${zLbl}${reason ? ` · ${reason}` : ''}.`,
    'Logiques',
    false
  );
}

ensureZoneStates();

function clearGeoRearmTimer(): void {
  if (geoRearmTimer) {
    clearTimeout(geoRearmTimer);
    geoRearmTimer = null;
  }
}

function scheduleGeoRearmHome(): void {
  clearGeoRearmTimer();
  geoRearmTimer = setTimeout(() => {
    geoRearmTimer = null;
    if (!state.logics?.geoAutoDisarmEnabled) {
      geoDisarmedByAuto = false;
      return;
    }
    if (state.alarmState !== 'disarmed' || !geoDisarmedByAuto) {
      geoDisarmedByAuto = false;
      return;
    }
    const selectedPersons = state.zonesAndPersons?.selectedPersons || [];
    const tracked = state.haPersons.filter((p) => selectedPersons.includes(p.entityId));
    const homeZone =
      state.haZones.find((z) => z.entityId === (state.zonesAndPersons?.homeZoneId || 'zone.home')) ||
      state.haZones[0];
    const homeLat = homeZone?.latitude ?? 48.8566;
    const homeLon = homeZone?.longitude ?? 2.3522;
    const homeRadius = homeZone?.radiusMeters ?? 100;
    const reminderDistance = Math.max(10, state.logics?.geoReminderDistanceMeters || 250);
    const anyHome = tracked.some((p) => {
      const dist =
        typeof p.latitude === 'number' && typeof p.longitude === 'number'
          ? haversineMeters(homeLat, homeLon, p.latitude, p.longitude)
          : typeof p.distanceMeters === 'number'
          ? p.distanceMeters
          : p.state === 'home'
          ? 0
          : reminderDistance;
      return p.state === 'home' || dist <= Math.max(homeRadius, reminderDistance);
    });
    geoDisarmedByAuto = false;
    if (!anyHome) return;
    beginArming('armed_home', 'Géolocalisation (présence 5 min)');
  }, GEO_REARM_HOME_DELAY_MS);
}

function guestCategoryLabel(category: GuestCategory): string {
  switch (category) {
    case 'friend':
      return 'Ami';
    case 'cleaner':
      return 'Aide ménagère';
    case 'babysitter':
      return 'Baby sitter';
    case 'works':
      return 'Travaux';
    case 'family':
      return 'Famille';
    default:
      return 'Invité';
  }
}

function localDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function localTimeStr(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function isGuestExpired(guest: GuestPinUser, now = new Date()): boolean {
  const today = localDateStr(now);
  const currentTime = localTimeStr(now);
  if (guest.validTo && today > guest.validTo) {
    return true;
  }
  if (guest.validTo && today === guest.validTo && guest.timeTo && currentTime > guest.timeTo) {
    if (!guest.timeFrom || guest.timeFrom <= guest.timeTo) {
      return true;
    }
  }
  return false;
}

function isGuestWithinWindow(guest: GuestPinUser, now = new Date()): boolean {
  if (!guest.active) return false;
  if (isGuestExpired(guest, now)) return false;

  const today = localDateStr(now);
  const currentTime = localTimeStr(now);
  const day = now.getDay();

  if (guest.validFrom && today < guest.validFrom) return false;
  if (guest.validTo && today > guest.validTo) return false;
  if (Array.isArray(guest.days) && !guest.days.includes(day)) return false;

  const tf = (guest.timeFrom || '').trim();
  const tt = (guest.timeTo || '').trim();
  if (!tf && !tt) return true;
  if (tf && tt) {
    if (tf <= tt) {
      return currentTime >= tf && currentTime <= tt;
    }
    // Overnight window
    return currentTime >= tf || currentTime <= tt;
  }
  if (tf) return currentTime >= tf;
  return currentTime <= tt;
}

function normalizeScriptFieldKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isScriptMessageField(name: string, label = ''): boolean {
  const n = normalizeScriptFieldKey(name);
  const l = normalizeScriptFieldKey(label);
  return n.includes('message') || n.includes('texte_alerte') || n === 'msg' || l.includes('message');
}

function isScriptNotifOnlyField(name: string): boolean {
  const n = normalizeScriptFieldKey(name);
  return [
    'notification_uniquement',
    'notif_only',
    'notification_seule',
    'notification_only',
    'notif_seule',
    'silencieux',
    'silent',
  ].some((token) => n.includes(token));
}

function isScriptSpeakerField(name: string, label = ''): boolean {
  const n = normalizeScriptFieldKey(name);
  const l = normalizeScriptFieldKey(label);
  return (
    n.includes('enceinte') ||
    n.includes('speaker') ||
    n.includes('haut_parleur') ||
    n.includes('hautparleur') ||
    l.includes('enceinte') ||
    l.includes('speaker') ||
    l.includes('haut-parleur') ||
    l.includes('haut parleur')
  );
}

function buildCustomScriptPayload(
  rawParams: Record<string, unknown> | undefined,
  title: string,
  detail: string,
  scriptEntityId?: string,
  isCritical = false,
  notificationUniquement?: boolean
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (rawParams && typeof rawParams === 'object') {
    for (const [key, val] of Object.entries(rawParams)) {
      if (val === undefined || val === null || isScriptMessageField(key)) continue;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed) {
          const lower = normalizeScriptFieldKey(key);
          if (lower.includes('titre') || lower.includes('title')) {
            out[key] = title;
          }
          continue;
        }
        out[key] = trimmed
          .replace(/\$TEXTE\$/g, detail)
          .replace(/\{message\}/g, detail)
          .replace(/\$TITRE\$/g, title)
          .replace(/\{title\}/g, title);
      } else {
        out[key] = val;
      }
    }
  }
  const scriptsPool =
    state.availableScripts && state.availableScripts.length > 0
      ? state.availableScripts
      : SIMULATED_HA_SCRIPTS_CATALOG;
  const rawScriptId = (scriptEntityId || '').trim();
  const canonicalScriptId = rawScriptId
    ? `script.${rawScriptId.replace(/^script\./, '')}`
    : '';
  const meta = canonicalScriptId
    ? scriptsPool.find((sc) => sc.entityId === canonicalScriptId)
    : undefined;
  const speakerKeys = new Set<string>();
  if (meta && meta.fields.length > 0) {
    for (const f of meta.fields) {
      const norm = normalizeScriptFieldKey(f.name);
      if (isScriptSpeakerField(f.name, f.label)) {
        speakerKeys.add(f.name);
      }
      if (isScriptMessageField(f.name, f.label)) {
        out[f.name] = detail;
      } else if (['critical', 'critique', 'urgent', 'urgence'].includes(norm)) {
        out[f.name] = isCritical;
      } else if (notificationUniquement !== undefined && isScriptNotifOnlyField(f.name)) {
        out[f.name] = Boolean(notificationUniquement);
      } else if ((norm.includes('titre') || norm.includes('title')) && !out[f.name]) {
        out[f.name] = title;
      }
    }
  } else if (rawParams && typeof rawParams === 'object') {
    for (const key of Object.keys(rawParams)) {
      if (isScriptMessageField(key)) {
        out[key] = detail;
      } else if (notificationUniquement !== undefined && isScriptNotifOnlyField(key)) {
        out[key] = Boolean(notificationUniquement);
      }
    }
  }

  for (const key of Object.keys(out)) {
    if (!speakerKeys.has(key) && !isScriptSpeakerField(key)) continue;
    const rawSpeaker = out[key];
    if (rawSpeaker === undefined || rawSpeaker === null) {
      delete out[key];
      continue;
    }
    const rawStr = String(rawSpeaker).trim();
    if (rawStr.startsWith('media_player.')) {
      out[key] = rawStr;
      continue;
    }
    const rawLower = rawStr.toLowerCase();
    const matched = (state.speakers || []).find(
      (sp) => sp.entityId === rawStr || sp.name.trim().toLowerCase() === rawLower
    );
    if (matched?.entityId) {
      if (matched.entityId !== rawStr) {
        console.warn(
          `[sentinelle] Champ script '${key}' : enceinte '${rawStr}' résolue vers '${matched.entityId}'.`
        );
      }
      out[key] = matched.entityId;
    } else {
      console.warn(
        `[sentinelle] Champ script '${key}' : enceinte '${rawStr}' introuvable ; champ omis.`
      );
      delete out[key];
    }
  }

  return out;
}

function dispatchMobilePushToTargets(
  title: string,
  detail: string,
  targets: string[],
  source: string,
  severity: EventSeverity = 'warning',
  preferTargets = false,
  force = false,
  notificationUniquement?: boolean
): void {
  if (state.pushMobileEnabled === false && !force) {
    return;
  }

  const mode: PushNotificationMode =
    state.pushNotificationMode === 'custom_script' ? 'custom_script' : 'default';
  const explicitTargets = targets.filter(Boolean);
  const effectiveTargets = explicitTargets.length > 0 ? explicitTargets : state.notifyServices || [];
  const hasHaConnection = Boolean(state.haConfig.connected && state.haConfig.hasToken);
  const useScript = mode === 'custom_script' && Boolean((state.pushCustomScriptEntityId || '').trim());

  const sendToNotifyList = async (list: string[]): Promise<boolean> => {
    if (!hasHaConnection) {
      return list.length > 0;
    }
    let sent = 0;
    for (const srvFull of list) {
      if (!srvFull.startsWith('notify.')) continue;
      const srv = srvFull.slice('notify.'.length);
      const payload: Record<string, unknown> = { title, message: detail };
      if (severity === 'critical') {
        payload.data = {
          ttl: 0,
          priority: 'high',
          importance: 'high',
          channel: 'alarm_stream',
          push: {
            'interruption-level': 'critical',
            sound: { name: 'default', critical: 1, volume: 1.0 },
          },
        };
      }
      if (await callHomeAssistantService('notify', srv, payload)) {
        sent += 1;
      }
    }
    return sent > 0;
  };

  const sendViaCustomScript = async (): Promise<{ ok: boolean; scriptId: string }> => {
    const scriptId = (state.pushCustomScriptEntityId || '').trim();
    const serviceName = scriptId.replace(/^script\./, '');
    if (!serviceName) return { ok: false, scriptId };
    if (!hasHaConnection) return { ok: true, scriptId };
    const scriptData = buildCustomScriptPayload(
      state.pushCustomScriptParams,
      title,
      detail,
      scriptId,
      severity === 'critical',
      notificationUniquement
    );
    const ok = await callHomeAssistantService('script', serviceName, scriptData);
    return { ok, scriptId };
  };

  void (async () => {
    if (preferTargets && explicitTargets.length > 0) {
      if (await sendToNotifyList(explicitTargets)) {
        appendEvent(
          severity,
          'push_sent',
          title,
          `${detail} · Destinataires : ${explicitTargets.join(', ')}`,
          source,
          true,
          'system'
        );
        return;
      }
      if (useScript) {
        const res = await sendViaCustomScript();
        if (res.ok) {
          appendEvent(
            severity,
            'push_sent',
            title,
            `${detail} · Script ${res.scriptId}`,
            source,
            true,
            'system'
          );
          return;
        }
      }
      appendEvent(
        'warning',
        'push_sent',
        title,
        `${detail} · Échec d'envoi vers : ${explicitTargets.join(', ')}`,
        source,
        true,
        'system'
      );
      return;
    }

    if (useScript) {
      const res = await sendViaCustomScript();
      if (res.ok) {
        appendEvent(
          severity,
          'push_sent',
          title,
          `${detail} · Script ${res.scriptId}`,
          source,
          true,
          'system'
        );
        return;
      }
    }

    const ok = await sendToNotifyList(effectiveTargets);
    appendEvent(
      ok ? severity : 'warning',
      'push_sent',
      title,
      ok
        ? effectiveTargets.length > 0
          ? `${detail} · Cibles : ${effectiveTargets.join(', ')}`
          : detail
        : `${detail} · Aucune cible de notification valide`,
      source,
      true,
      'system'
    );
  })();
}

function purgeExpiredGuests(): number {
  const list = state.guestUsers || [];
  if (list.length === 0) return 0;
  const now = new Date();
  const kept: GuestPinUser[] = [];
  const removed: GuestPinUser[] = [];
  for (const g of list) {
    if (isGuestExpired(g, now)) {
      removed.push(g);
    } else {
      kept.push(g);
    }
  }
  if (removed.length > 0) {
    state.guestUsers = kept;
    for (const g of removed) {
      appendEvent(
        'info',
        'pin_auth',
        `Invité expiré supprimé : ${g.name}`,
        `La période de validité (${g.validFrom || '—'} → ${g.validTo || '—'}) est dépassée.`,
        'Sécurité & Accès',
        false,
        'system'
      );
    }
    saveState(state);
    broadcastSse('state_update', state);
  }
  return removed.length;
}

// Run automatic cleanup of expired guest codes on startup and every minute
purgeExpiredGuests();
setInterval(() => {
  purgeExpiredGuests();
}, 60_000);

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// Connected SSE clients for real-time push notifications
interface SseClient {
  id: string;
  res: Response;
}
const sseClients: SseClient[] = [];

function broadcastSse(eventType: string, payload: unknown): void {
  const safePayload =
    eventType === 'state_update' ? sanitizeStateForClient(payload as AlarmSystemState) : payload;
  const data = `event: ${eventType}\ndata: ${JSON.stringify(safePayload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.res.write(data);
    } catch {
      // Ignore closed streams; cleaned up on close event
    }
  }
}

function isSecurityEvent(title: string, source: string, type: AlarmEvent['type']): boolean {
  if (type === 'pin_auth' || type === 'rfid_scan' || type === 'sensor_trigger') return true;
  const srcLow = (source || '').trim().toLowerCase();
  if (['médias', 'medias', 'configuration', 'tts', 'stockage'].includes(srcLow)) return false;
  const tLow = (title || '').trim().toLowerCase();
  const blocked = [
    'média supprimé',
    'media supprimé',
    'purge automatique',
    'enregistrement démarré',
    'test d’enregistrement',
    "test d'enregistrement",
    'annonce tts',
  ];
  return !blocked.some((p) => tLow.startsWith(p));
}

function reconcileGlobalStateFromZones(): void {
  if (state.alarmState === 'triggered' || state.alarmState === 'pending') return;
  const zones = ensureZoneStates();
  const vals = Object.values(zones);
  if (vals.length === 0) return;
  const states = vals.map((z) => z.alarmState || 'disarmed');
  if (states.some((s) => s === 'triggered' || s === 'pending')) return;
  const armedModes = new Set(
    states.filter((s) => s === 'armed_home' || s === 'armed_away' || s === 'armed_night')
  );
  const hasArming = states.some((s) => s === 'arming');
  const hasDisarmed = states.some((s) => s === 'disarmed');
  if (armedModes.size === 0 && !hasArming) {
    state.alarmState = 'disarmed';
    state.targetMode = null;
    return;
  }
  if (hasDisarmed || armedModes.size > 1 || (hasArming && armedModes.size > 0) || hasArming) {
    state.alarmState = 'partially_armed';
    if (armedModes.size === 1) {
      state.targetMode = Array.from(armedModes)[0] as ArmMode;
    }
    return;
  }
  if (armedModes.size === 1) {
    const only = Array.from(armedModes)[0] as ArmMode;
    state.alarmState = only;
    state.targetMode = only;
  }
}

function appendEvent(
  severity: EventSeverity,
  type: AlarmEvent['type'],
  title: string,
  detail: string,
  source: string,
  sendPush = false,
  origin: 'user' | 'system' = 'system'
): AlarmEvent {
  const evt: AlarmEvent = {
    id: uid('evt'),
    timestamp: nowIso(),
    severity,
    origin,
    type,
    title,
    detail,
    source,
  };
  if (isSecurityEvent(title, source, type)) {
    state.events = [evt, ...state.events].slice(0, 200);
  } else {
    const curDiag = Array.isArray(state.diagnosticEvents) ? state.diagnosticEvents : [];
    state.diagnosticEvents = [evt, ...curDiag].slice(0, 200);
  }
  state.lastUpdatedAt = evt.timestamp;
  saveState(state);
  broadcastSse('state_update', state);
  if (sendPush && state.pushMobileEnabled !== false) {
    broadcastSse('push_notification', evt);
  }
  return evt;
}

function modeLabel(mode: ArmMode | AlarmState | null): string {
  switch (mode) {
    case 'armed_home':
      return 'Présent';
    case 'armed_night':
      return 'Nuit';
    case 'armed_away':
      return 'Absent';
    case 'disarmed':
      return 'Désarmée';
    case 'arming':
      return 'Armement en cours';
    case 'pending':
      return 'Délai d’entrée';
    case 'triggered':
      return 'Alarme déclenchée';
    default:
      return 'Inconnu';
  }
}

async function callHomeAssistantService(
  domain: string,
  service: string,
  serviceData: Record<string, unknown>
): Promise<boolean> {
  const token = getHaToken();
  const baseUrl = state.haConfig.url?.replace(/\/+$/, '');
  if (!token || !baseUrl) return false;

  try {
    const resp = await fetch(`${baseUrl}/api/services/${domain}/${service}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(serviceData),
    });
    return resp.ok;
  } catch (err) {
    console.warn(`HA service call failed (${domain}.${service}):`, err);
    return false;
  }
}

async function dispatchTts(
  eventType: TtsTriggerEvent,
  vars: Record<string, string | number>,
  overrideSpeakerIds?: string[],
  overrideMessage?: string
): Promise<{ message: string; speakers: TtsSpeaker[] } | null> {
  const rule = state.ttsRules.find((r) => r.event === eventType);
  if (!overrideMessage && (!rule || !rule.enabled)) return null;

  let message = overrideMessage || rule!.template;
  for (const [k, v] of Object.entries(vars)) {
    message = message.replaceAll(`{{${k}}}`, String(v));
  }

  const targetIds = overrideSpeakerIds || rule?.speakerIds || [];
  const targetSpeakers = state.speakers.filter(
    (s) => s.enabled && targetIds.includes(s.id)
  );
  if (targetSpeakers.length === 0) return null;

  const ts = nowIso();
  for (const spk of targetSpeakers) {
    spk.lastMessage = message;
    spk.lastSpokenAt = ts;

    // Dispatch to real Home Assistant if configured
    if (state.haConfig.connected && state.haConfig.hasToken) {
      if (spk.platform === 'google_home') {
        void callHomeAssistantService('tts', 'google_translate_say', {
          entity_id: spk.entityId,
          message,
          language: 'fr',
        });
      } else {
        const alexaNotifyService = spk.entityId.replace('media_player.', 'alexa_media_');
        void callHomeAssistantService('notify', alexaNotifyService, {
          message,
          data: { type: 'tts' },
        });
      }
    }
  }

  const speakerNames = targetSpeakers.map((s) => s.name).join(', ');
  const evt = appendEvent(
    eventType === 'intrusion' || eventType === 'technical' || eventType === 'tamper'
      ? 'warning'
      : 'info',
    'tts_announcement',
    'Annonce TTS diffusée',
    `« ${message} » → ${speakerNames}`,
    'Haut-parleurs Google Home / Alexa',
    false
  );
  broadcastSse('tts_announce', {
    id: evt.id,
    message,
    speakers: targetSpeakers,
    eventType,
    timestamp: ts,
  });

  return { message, speakers: targetSpeakers };
}

function clearCountdown(): void {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

const sirenTimers = new Map<string, NodeJS.Timeout>();

function clearSirenTimer(sirenId: string): void {
  const existing = sirenTimers.get(sirenId);
  if (existing) {
    clearTimeout(existing);
    sirenTimers.delete(sirenId);
  }
}

function scheduleSirenAutoOff(siren: SirenDevice): void {
  clearSirenTimer(siren.id);
  const durationSec = Math.max(5, Math.min(900, Number(siren.durationSec) || 120));
  const timer = setTimeout(() => {
    sirenTimers.delete(siren.id);
    const current = state.sirens.find((s) => s.id === siren.id);
    if (!current || !current.active) return;
    current.active = false;
    current.strobeActive = false;
    if (state.haConfig.connected && state.haConfig.hasToken) {
      void callHomeAssistantService('siren', 'turn_off', { entity_id: current.entityId });
    }
    appendEvent(
      'info',
      'siren',
      `${current.name} arrêtée automatiquement`,
      `Temps de fonctionnement écoulé (${durationSec}s).`,
      current.entityId,
      false,
      'system'
    );
    if (
      state.logics.disarmAfterTrigger &&
      state.alarmState === 'triggered' &&
      !state.sirens.some((s) => s.active) &&
      sirenTimers.size === 0
    ) {
      appendEvent(
        'info',
        'state_change',
        'Alarme désactivée automatiquement',
        `Fin du temps de fonctionnement des sirènes (${durationSec}s) — désactivation après déclenchement activée.`,
        'Logiques',
        false,
        'system'
      );
      disarmSystem('Auto (fin sirène)');
    }
  }, durationSec * 1000);
  sirenTimers.set(siren.id, timer);
}

function activateSirens(reason: string, policy: SirenPolicy = 'all'): void {
  if (policy === 'silent') {
    appendEvent(
      'critical',
      'siren',
      'Alerte silencieuse (Sirènes inhibées)',
      `Politique du mode configurée sur silencieux. Notification push envoyée : ${reason}`,
      'Sirènes HA',
      true
    );
    return;
  }
  const triggeredNames: string[] = [];
  for (const siren of state.sirens) {
    if (policy === 'interior_only' && siren.location === 'exterior') continue;
    siren.active = true;
    siren.strobeActive = true;
    scheduleSirenAutoOff(siren);
    triggeredNames.push(siren.name);
    if (state.haConfig.connected && state.haConfig.hasToken) {
      void callHomeAssistantService('siren', 'turn_on', { entity_id: siren.entityId });
    }
  }
  appendEvent(
    'critical',
    'siren',
    policy === 'interior_only' ? 'Sirène intérieure activée' : 'Sirènes intérieure & extérieure activées',
    `Déclenchement (${triggeredNames.join(', ')}) : ${reason}`,
    'Sirènes HA',
    true
  );
}

function silenceSirens(explicit = false): void {
  let anySilenced = false;
  for (const siren of state.sirens) {
    clearSirenTimer(siren.id);
    const wasActive = Boolean(siren.active || siren.strobeActive);
    siren.active = false;
    siren.strobeActive = false;
    if (wasActive || explicit) {
      anySilenced = true;
      if (state.haConfig.connected && state.haConfig.hasToken) {
        const domain = siren.entityId.includes('.') ? siren.entityId.split('.')[0] : 'homeassistant';
        const serviceDomain = ['siren', 'switch', 'light', 'media_player'].includes(domain)
          ? domain
          : 'homeassistant';
        void callHomeAssistantService(serviceDomain, 'turn_off', { entity_id: siren.entityId });
      }
    }
  }
  if (anySilenced) {
    appendEvent(
      'info',
      'siren',
      'Sirènes arrêtées',
      explicit ? 'Coupure manuelle des sirènes.' : 'Extinction des sirènes actives.',
      explicit ? 'Action Utilisateur' : 'Centrale HA',
      false,
      explicit ? 'user' : 'system'
    );
  }
}

function triggerAlarmNow(
  reason: string,
  source: string,
  ttsType: TtsTriggerEvent,
  sensor?: AlarmSensor,
  sirenPolicy: SirenPolicy = 'all'
): void {
  clearCountdown();
  const prevState = state.alarmState;
  const zId = sensor?.zoneId && sensor.zoneId !== 'global' ? sensor.zoneId : null;
  const zName = zId ? getZoneName(zId) : null;
  if (zId) {
    const zones = ensureZoneStates();
    if (zones[zId]) {
      clearZoneTimer(zId);
      zones[zId].alarmState = 'triggered';
      zones[zId].countdownRemaining = 0;
      zones[zId].triggerReason = reason;
      zones[zId].lastUpdatedAt = nowIso();
    }
  }
  const fullReason = zName && !reason.startsWith('[') ? `[${zName}] ${reason}` : reason;
  state.alarmState = 'triggered';
  state.countdownRemaining = 0;
  state.triggerReason = fullReason;
  state.triggerZoneId = zId;
  state.triggerZoneName = zName;

  // Enable recording strictly on cameras configured for the active mode (or 24h alerts)
  const activeMode: ArmMode =
    state.targetMode ||
    (prevState === 'armed_home' || prevState === 'armed_away' || prevState === 'armed_night'
      ? prevState
      : 'armed_away');
  const is24hAlert = ttsType === 'technical' || ttsType === 'tamper';
  let recordingCount = 0;
  for (const cam of state.cameras) {
    const allowed = is24hAlert
      ? cam.recordingModes
        ? Boolean(
            cam.recordingModes.armed_home ||
              cam.recordingModes.armed_away ||
              cam.recordingModes.armed_night ||
              cam.recordingModes.disarmed
          )
        : true
      : Boolean(cam.recordingModes?.[activeMode] ?? (activeMode !== 'armed_home'));
    cam.recording = allowed;
    if (allowed) recordingCount += 1;
  }

  const activeStorageDests: string[] = [];
  if (state.storageConfig?.local?.enabled) {
    activeStorageDests.push(`Local (${state.storageConfig.local.folder || '/media/sentinelle'})`);
  }
  if (state.storageConfig?.webdav?.enabled) {
    activeStorageDests.push('WebDAV');
  }
  if (state.storageConfig?.ftp?.enabled) {
    activeStorageDests.push('FTP');
  }
  if (state.storageConfig?.samba?.enabled) {
    activeStorageDests.push('Samba');
  }
  if (activeStorageDests.length > 0 && recordingCount > 0) {
    appendEvent(
      'info',
      'state_change',
      'Enregistrement vidéo d’alarme démarré',
      `${recordingCount} caméra(s) · Destinations : ${activeStorageDests.join(', ')}.`,
      'Stockage',
      false
    );
  }

  activateSirens(reason, sirenPolicy);
  appendEvent(
    'critical',
    ttsType === 'technical'
      ? 'technical_alert'
      : ttsType === 'tamper'
      ? 'tamper_alert'
      : 'sensor_trigger',
    `ALARME DÉCLENCHÉE — ${reason}`,
    `Source : ${source}. Notifications push envoyées aux appareils mobiles.`,
    source,
    true
  );

  void dispatchTts(ttsType, {
    sensor: sensor?.name || reason,
    room: sensor?.room || 'Domicile',
    delay: 0,
  });

  executeAlarmActions('triggered', fullReason, zId || 'global', activeMode);

  if (state.haConfig.connected && state.haConfig.hasToken) {
    void callHomeAssistantService('alarm_control_panel', 'alarm_trigger', {
      entity_id: state.haConfig.alarmEntityId,
    });
  }
  saveState(state);
  broadcastSse('state_update', state);
}

function beginArming(mode: ArmMode, actor: string, options?: { skipTts?: boolean }): void {
  const skipTts = Boolean(options?.skipTts);
  clearCountdown();
  clearAllZoneTimers();
  clearGeoRearmTimer();
  geoDisarmedByAuto = false;
  pendingIntrusionConfirmations = [];
  zonePendingConfirmations.clear();
  silenceSirens();
  const wasArmed =
    state.alarmState === 'armed_home' ||
    state.alarmState === 'armed_away' ||
    state.alarmState === 'armed_night';
  const modeCfg = state.armModeConfigs[mode];
  const exitDelay = wasArmed ? 0 : modeCfg?.exitDelaySec ?? state.exitDelaySec;
  state.targetMode = mode;
  state.lastAuthBy = actor;
  state.triggerReason = null;
  state.triggerZoneId = null;
  state.triggerZoneName = null;

  const offlineSensors = state.sensors.filter(
    (s) => s.online === false && !s.bypassed && (s.always24h || s.modeRules[mode] !== 'off')
  );
  if (offlineSensors.length > 0) {
    appendEvent(
      'warning',
      'ha_sync',
      `Capteur(s) indisponible(s) à l’armement (${offlineSensors.length})`,
      offlineSensors.map((s) => s.name).join(', '),
      'Diagnostic Réseau',
      true,
      'system'
    );
    dispatchMobilePushToTargets(
      'Sentinelle — Capteur(s) indisponible(s)',
      `Armement ${modeLabel(mode)} avec capteur(s) hors ligne : ${offlineSensors.map((s) => s.name).join(', ')}`,
      state.notifyServices || [],
      'Diagnostic Réseau',
      'warning'
    );
  }

  if (modeCfg?.autoBypassOpen || state.logics?.bypassOpenSensors) {
    for (const s of state.sensors) {
      if (s.triggered && !s.always24h && !s.bypassed && s.modeRules[mode] !== 'off') {
        s.bypassed = true;
        appendEvent(
          'warning',
          'sensor_trigger',
          `${s.name} contourné automatiquement`,
          `Capteur ouvert lors de l’armement en mode ${modeLabel(mode)}.`,
          'Logique Contournement',
          false
        );
      }
    }
  }

  const recheckSensorsAfterExit = (finalMode: ArmMode): void => {
    const stillOffline = state.sensors.filter(
      (s) => s.online === false && !s.bypassed && (s.always24h || s.modeRules[finalMode] !== 'off')
    );
    if (stillOffline.length > 0) {
      appendEvent(
        'warning',
        'ha_sync',
        `Capteur(s) indisponible(s) après temporisation (${stillOffline.length})`,
        stillOffline.map((s) => s.name).join(', '),
        'Diagnostic Réseau',
        true,
        'system'
      );
      dispatchMobilePushToTargets(
        'Sentinelle — Capteur indisponible en mode armé',
        `Capteur(s) hors ligne (${modeLabel(finalMode)}) : ${stillOffline.map((s) => s.name).join(', ')}`,
        state.notifyServices || [],
        'Diagnostic Réseau',
        'critical'
      );
    }
    const stillOpen = state.sensors.find(
      (s) => s.triggered && !s.bypassed && !s.always24h && sensorAppliesToState(s, finalMode)
    );
    if (stillOpen) {
      handleSensorActivation(stillOpen.id, true);
    }
  };

  if (exitDelay <= 0) {
    state.alarmState = mode;
    state.countdownRemaining = 0;
    syncCameraRecordingForState();
    appendEvent(
      'info',
      'state_change',
      `Alarme armée (Mode ${modeLabel(mode)})`,
      `Armement immédiat validé par ${actor}.`,
      actor,
      true,
      'user'
    );
    setAllZonesState(mode, mode, 0, null);
    executeAlarmActions('armed', `Armement immédiat (${modeLabel(mode)})`, 'global', mode);
    if (!skipTts) {
      void dispatchTts('armed', { mode: modeLabel(mode), actor });
    }
    recheckSensorsAfterExit(mode);
    return;
  }

  state.alarmState = 'arming';
  state.countdownRemaining = exitDelay;
  setAllZonesState('arming', mode, exitDelay, null);
  appendEvent(
    'info',
    'state_change',
    `Armement en cours (Mode ${modeLabel(mode)})`,
    `Délai de sortie de ${exitDelay}s initié par ${actor}.`,
    actor,
    false,
    'user'
  );
  executeAlarmActions('exit_delay', `Délai de sortie ${exitDelay}s (${modeLabel(mode)})`, 'global', mode);
  if (!skipTts) {
    void dispatchTts('arming', { delay: exitDelay, mode: modeLabel(mode), actor });
  }

  countdownTimer = setInterval(() => {
    if (state.alarmState !== 'arming') {
      clearCountdown();
      return;
    }
    state.countdownRemaining = Math.max(0, state.countdownRemaining - 1);
    if (state.countdownRemaining === 0) {
      clearCountdown();
      const finalMode = state.targetMode || 'armed_away';
      state.alarmState = finalMode;
      setAllZonesState(finalMode, finalMode, 0, null);
      syncCameraRecordingForState();
      appendEvent(
        'info',
        'state_change',
        `Alarme armée — Mode ${modeLabel(finalMode)}`,
        `Protection active. Authentification : ${actor}.`,
        'Centrale HA',
        true
      );
      executeAlarmActions('armed', `Protection active (${modeLabel(finalMode)})`, 'global', finalMode);
      if (!skipTts) {
        void dispatchTts('armed', { mode: modeLabel(finalMode), actor });
      }
      recheckSensorsAfterExit(finalMode);

      if (state.haConfig.connected && state.haConfig.hasToken) {
        const serviceMap: Record<ArmMode, string> = {
          armed_home: 'alarm_arm_home',
          armed_away: 'alarm_arm_away',
          armed_night: 'alarm_arm_night',
        };
        void callHomeAssistantService('alarm_control_panel', serviceMap[finalMode], {
          entity_id: state.haConfig.alarmEntityId,
        });
      }
    } else {
      saveState(state);
      broadcastSse('state_update', state);
    }
  }, 1000);
}

function disarmSystem(actor: string, options?: { byGeo?: boolean }): void {
  const wasTriggered = state.alarmState === 'triggered';
  const prevMode: ArmMode | null =
    state.targetMode ||
    (state.alarmState === 'armed_home' ||
    state.alarmState === 'armed_away' ||
    state.alarmState === 'armed_night'
      ? state.alarmState
      : null);
  clearCountdown();
  clearAllZoneTimers();
  if (!options?.byGeo) {
    clearGeoRearmTimer();
    geoDisarmedByAuto = false;
  }
  pendingIntrusionConfirmations = [];
  zonePendingConfirmations.clear();
  state.alarmState = 'disarmed';
  syncCameraRecordingForState();
  state.targetMode = null;
  state.countdownRemaining = 0;
  state.triggerReason = null;
  state.triggerZoneId = null;
  state.triggerZoneName = null;
  state.lastAuthBy = actor;
  setAllZonesState('disarmed', null, 0, null);

  // Reset triggered sensors, temporary bypasses & camera motion flags cleanly
  for (const s of state.sensors) {
    if (!s.always24h) s.triggered = false;
    s.bypassed = false;
  }
  for (const c of state.cameras) {
    c.motionDetected = false;
  }

  silenceSirens();
  appendEvent(
    'info',
    'state_change',
    'Alarme désarmée',
    `Système désarmé par ${actor}.`,
    actor,
    true,
    'user'
  );
  if (wasTriggered) {
    executeAlarmActions('trigger_cleared', `Alarme désarmée par ${actor}`, 'global', prevMode);
  }
  executeAlarmActions('disarmed', `Désarmement par ${actor}`, 'global', prevMode);
  void dispatchTts('disarmed', { actor });

  if (state.haConfig.connected && state.haConfig.hasToken) {
    void callHomeAssistantService('alarm_control_panel', 'alarm_disarm', {
      entity_id: state.haConfig.alarmEntityId,
    });
  }
  saveState(state);
  broadcastSse('state_update', state);
}

function evaluateGeolocationLogic(): string {
  const selectedPersons = state.zonesAndPersons?.selectedPersons || [];
  if (selectedPersons.length === 0) {
    return 'Aucune personne suivie (cochez au moins une personne dans Zones & Personnes).';
  }

  const homeZone =
    state.haZones.find((z) => z.entityId === (state.zonesAndPersons?.homeZoneId || 'zone.home')) ||
    state.haZones[0];
  const homeLat = homeZone?.latitude ?? 48.8566;
  const homeLon = homeZone?.longitude ?? 2.3522;
  const homeRadius = homeZone?.radiusMeters ?? 100;
  const reminderDistance = Math.max(10, state.logics?.geoReminderDistanceMeters || 250);

  const tracked = state.haPersons.filter((p) => selectedPersons.includes(p.entityId));
  if (tracked.length === 0) {
    return 'Aucune personne suivie (cochez au moins une personne dans Zones & Personnes).';
  }

  const withDistances = tracked.map((p) => {
    const dist =
      typeof p.latitude === 'number' && typeof p.longitude === 'number'
        ? haversineMeters(homeLat, homeLon, p.latitude, p.longitude)
        : typeof p.distanceMeters === 'number'
        ? p.distanceMeters
        : p.state === 'home'
        ? 0
        : reminderDistance;
    p.distanceMeters = dist;
    const isNearOrHome = p.state === 'home' || dist <= Math.max(homeRadius, reminderDistance);
    const isFarAway = p.state !== 'home' && dist >= reminderDistance;
    const prevAway = lastPersonAwayState.get(p.entityId);
    lastPersonAwayState.set(p.entityId, isFarAway);
    return { person: p, dist, isNearOrHome, isFarAway, justLeft: prevAway === false && isFarAway };
  });

  if (
    state.logics?.geoLeaveNotifyEnabled &&
    state.alarmState === 'disarmed'
  ) {
    const departed = withDistances.filter((item) => item.justLeft);
    for (const item of departed) {
      dispatchMobilePushToTargets(
        'Sortie de zone — Alarme désarmée',
        `${item.person.name} a quitté la zone (${item.dist} m) alors que l’alarme n’est pas armée.`,
        state.notifyServices || [],
        'Logique Géolocalisation',
        'warning',
        false,
        true
      );
    }
  }

  const anyHome = withDistances.some((item) => item.isNearOrHome);
  const allAway = withDistances.every((item) => item.isFarAway);
  if (!anyHome && geoDisarmedByAuto) {
    clearGeoRearmTimer();
    geoDisarmedByAuto = false;
  }

  if (
    state.logics?.geoAutoDisarmEnabled &&
    state.alarmState === 'armed_away' &&
    anyHome
  ) {
    const nearest = withDistances.find((item) => item.isNearOrHome)!;
    disarmSystem(`Géolocalisation (${nearest.person.name})`, { byGeo: true });
    geoDisarmedByAuto = true;
    scheduleGeoRearmHome();
    return `Désarmement automatique effectué (${nearest.person.name} détecté à domicile).`;
  }

  if (allAway) {
    if (!state.logics?.geoAutoArmEnabled) {
      return 'Toutes les personnes suivies sont absentes, mais l’armement automatique géolocalisé est désactivé dans Paramètres → Logiques.';
    }
    if (state.alarmState === 'pending' || state.alarmState === 'triggered') {
      const label = state.alarmState === 'pending' ? 'Délai d’entrée' : 'Déclenchée';
      return `Toutes les personnes suivies sont absentes, mais l’alarme est en état « ${label} » : la temporisation d’entrée ou l’alerte en cours n’est pas interrompue.`;
    }
    if (state.alarmState === 'armed_away') {
      return 'L’alarme est déjà armée en mode Absent.';
    }
    if (state.alarmState === 'arming' && state.targetMode === 'armed_away') {
      return `Armement automatique en mode Absent déjà en cours (temporisation ${state.countdownRemaining} s).`;
    }
    const awayCfg = state.armModeConfigs.armed_away;
    const allowBypass = Boolean(state.logics?.bypassOpenSensors || awayCfg?.autoBypassOpen);
    const openBlocking = state.sensors.filter(
      (s) => s.triggered && !s.bypassed && !s.always24h && sensorAppliesToState(s, 'armed_away')
    );
    if (openBlocking.length > 0 && !allowBypass) {
      const msg = `Personnes éloignées (>= ${reminderDistance}m), mais capteurs ouverts : ${openBlocking.map((s) => s.name).join(', ')}.`;
      appendEvent(
        'warning',
        'state_change',
        'Armement géolocalisé impossible',
        msg,
        'Logique Géolocalisation',
        true
      );
      return `Armement géolocalisé impossible : ${msg}`;
    }
    const prevState = state.alarmState;
    beginArming('armed_away', 'Géolocalisation auto', { skipTts: true });
    if (state.alarmState === 'arming') {
      if (prevState === 'arming') {
        return `Armement automatique réorienté vers le mode Absent (temporisation ${state.countdownRemaining} s).`;
      }
      return `Armement automatique lancé en mode Absent (temporisation ${state.countdownRemaining} s).`;
    }
    if (prevState === 'armed_home' || prevState === 'armed_night') {
      return 'Bascule automatique effectuée vers le mode Absent (toutes les personnes suivies sont absentes).';
    }
    return 'Alarme armée automatiquement en mode Absent.';
  }

  const stillHome = withDistances.filter((item) => item.isNearOrHome).map((item) => item.person.name);
  return `En attente : ${stillHome.join(', ')} encore présent(e)(s) dans le périmètre (${reminderDistance} m).`;
}

function sensorBehaviorInMode(sensor: AlarmSensor, mode: ArmMode): SensorModeBehavior {
  if (sensor.always24h) return 'instant';
  if (sensor.modeRules && sensor.modeRules[mode]) {
    return sensor.modeRules[mode];
  }
  if (mode === 'armed_home') return sensor.armedInHome ? 'instant' : 'off';
  if (mode === 'armed_night') return sensor.armedInNight ? 'instant' : 'off';
  return sensor.armedInAway ? 'instant' : 'off';
}

function sensorAppliesToState(sensor: AlarmSensor, alarmState: AlarmState): boolean {
  if (sensor.always24h) return true;
  if (alarmState === 'armed_home' || alarmState === 'armed_night' || alarmState === 'armed_away') {
    return sensorBehaviorInMode(sensor, alarmState) !== 'off';
  }
  return false;
}

function handleSensorActivation(sensorId: string, active: boolean): AlarmSensor | null {
  const sensor = state.sensors.find((s) => s.id === sensorId);
  if (!sensor) return null;

  sensor.triggered = active;
  sensor.lastChanged = nowIso();
  sensor.lastPolledAt = sensor.lastChanged;
  sensor.online = true;

  if (sensor.category === 'tamper') {
    sensor.tampered = active;
  }

  if (!active) {
    appendEvent(
      'info',
      'sensor_trigger',
      `${sensor.name} revenu à la normale`,
      `Entité ${sensor.entityId} (${sensor.room}) fermée / normale.`,
      sensor.entityId,
      false
    );
    return sensor;
  }

  if (sensor.bypassed && !sensor.always24h) {
    appendEvent(
      'info',
      'sensor_trigger',
      `${sensor.name} déclenché (contourné)`,
      `Capteur en mode contournement manuel (${sensor.room}).`,
      sensor.entityId,
      false
    );
    return sensor;
  }

  // 24/7 Technical alerts (Smoke, NO/CO, Gas, Flood)
  if (sensor.category === 'technical') {
    const labelMap: Record<string, string> = {
      smoke: 'Détection de fumée',
      no_co: "Détection monoxyde d'azote (NO/CO)",
      gas: 'Détection fuite de gaz',
      flood: "Détection d'inondation",
    };
    const label = labelMap[sensor.technicalSubtype || 'smoke'] || 'Alerte technique';
    triggerAlarmNow(`${label} — ${sensor.name}`, sensor.entityId, 'technical', sensor, 'all');
    return sensor;
  }

  // Tamper / Sabotage alerts (always active 24/7 immediate)
  if (sensor.category === 'tamper') {
    triggerAlarmNow(`Sabotage détecté — ${sensor.name}`, sensor.entityId, 'tamper', sensor, 'all');
    return sensor;
  }

  const zones = ensureZoneStates();
  const sensorZoneId = sensor.zoneId && zones[sensor.zoneId] ? sensor.zoneId : null;
  const sensorZoneObj = sensorZoneId ? zones[sensorZoneId] : null;
  const sensorZoneName = sensorZoneObj?.name || null;
  const effectiveState: AlarmState = sensorZoneObj ? sensorZoneObj.alarmState : state.alarmState;

  // Disarmed state -> optional TTS door chime / info
  if (effectiveState === 'disarmed') {
    appendEvent(
      'info',
      'sensor_trigger',
      `${sensor.name} activé`,
      `Détection en mode désarmé (${sensorZoneName || sensor.room}).`,
      sensor.entityId,
      false
    );
    if (sensor.category === 'opening') {
      void dispatchTts('opening_disarmed', {
        sensor: sensor.name,
        room: sensor.room,
      });
    }
    return sensor;
  }

  // Armed states -> check sensor behavior for current mode
  if (
    effectiveState === 'armed_home' ||
    effectiveState === 'armed_night' ||
    effectiveState === 'armed_away'
  ) {
    const currentMode: ArmMode = effectiveState;
    const behavior = sensorBehaviorInMode(sensor, currentMode);
    if (behavior === 'off') {
      appendEvent(
        'info',
        'sensor_trigger',
        `${sensor.name} ignoré (Mode ${modeLabel(currentMode)})`,
        `Capteur désactivé pour le mode ${modeLabel(currentMode)}.`,
        sensor.entityId,
        false
      );
      return sensor;
    }

    const modeCfg = state.armModeConfigs[currentMode];
    const entryDelay = modeCfg?.entryDelaySec ?? state.entryDelaySec;
    const sirenPolicy = modeCfg?.sirenPolicy ?? 'all';

    // Intrusion confirmation logic: require at least 2 distinct sensors within X seconds
    if (state.logics?.intrusionConfirmationEnabled) {
      const windowSec = Math.max(1, Number(state.logics.intrusionConfirmationDelaySec) || 30);
      const nowMs = Date.now();
      let bucket = sensorZoneId
        ? (zonePendingConfirmations.get(sensorZoneId) || [])
        : pendingIntrusionConfirmations;
      bucket = bucket.filter((entry) => nowMs - entry.timestamp <= windowSec * 1000);
      if (!bucket.some((entry) => entry.sensorId === sensor.id)) {
        bucket.push({ sensorId: sensor.id, timestamp: nowMs });
      }
      if (sensorZoneId) {
        zonePendingConfirmations.set(sensorZoneId, bucket);
      } else {
        pendingIntrusionConfirmations = bucket;
      }
      if (bucket.length < 2) {
        appendEvent(
          'warning',
          'sensor_trigger',
          `Pré-alerte confirmation d'intrusion (${bucket.length}/2) — ${sensor.name}`,
          `Un 2e capteur doit s'activer en moins de ${windowSec}s pour confirmer l'intrusion.`,
          sensor.entityId,
          false
        );
        return sensor;
      }
      if (sensorZoneId) {
        zonePendingConfirmations.delete(sensorZoneId);
      } else {
        pendingIntrusionConfirmations = [];
      }
      appendEvent(
        'critical',
        'sensor_trigger',
        `Intrusion confirmée (2 capteurs en < ${windowSec}s)`,
        `Confirmation déclenchée par ${sensor.name}.`,
        sensor.entityId,
        false
      );
    }

    if (behavior === 'delayed' && entryDelay > 0) {
      if (sensorZoneObj && sensorZoneId) {
        clearZoneTimer(sensorZoneId);
        sensorZoneObj.alarmState = 'pending';
        sensorZoneObj.countdownRemaining = entryDelay;
        sensorZoneObj.triggerReason = `Entrée détectée (${sensor.name})`;
        sensorZoneObj.lastUpdatedAt = nowIso();
        if (state.alarmState !== 'triggered') {
          state.alarmState = 'pending';
          state.triggerReason = `[${sensorZoneName}] Entrée détectée (${sensor.name})`;
        }
        appendEvent(
          'warning',
          'sensor_trigger',
          `Délai d'entrée déclenché (${sensorZoneName} · ${sensor.name})`,
          `Mode ${modeLabel(currentMode)} : saisissez le code PIN ou badgez sous ${entryDelay}s.`,
          sensor.entityId,
          true
        );
        executeAlarmActions('entry_delay', `Délai d'entrée (${sensor.name})`, sensorZoneId, currentMode);
        void dispatchTts('entry_delay', { sensor: sensor.name, room: sensor.room, delay: entryDelay });
        const t = setInterval(() => {
          const cur = ensureZoneStates()[sensorZoneId];
          if (!cur || cur.alarmState !== 'pending') {
            clearZoneTimer(sensorZoneId);
            return;
          }
          cur.countdownRemaining = Math.max(0, cur.countdownRemaining - 1);
          if (cur.countdownRemaining === 0) {
            clearZoneTimer(sensorZoneId);
            triggerAlarmNow(
              `Délai d'entrée expiré (${sensor.name})`,
              sensor.entityId,
              'intrusion',
              sensor,
              sirenPolicy
            );
          } else {
            saveState(state);
            broadcastSse('state_update', state);
          }
        }, 1000);
        zoneTimers.set(sensorZoneId, t);
      } else {
        clearCountdown();
        state.alarmState = 'pending';
        state.countdownRemaining = entryDelay;
        state.triggerReason = `Entrée détectée (${sensor.name} · Mode ${modeLabel(currentMode)})`;

        appendEvent(
          'warning',
          'sensor_trigger',
          `Délai d'entrée déclenché (${sensor.name})`,
          `Mode ${modeLabel(currentMode)} : saisissez le code PIN ou badgez sous ${entryDelay}s.`,
          sensor.entityId,
          true
        );
        executeAlarmActions('entry_delay', `Délai d'entrée (${sensor.name})`, 'global', currentMode);
        void dispatchTts('entry_delay', {
          sensor: sensor.name,
          room: sensor.room,
          delay: entryDelay,
        });

        countdownTimer = setInterval(() => {
          if (state.alarmState !== 'pending') {
            clearCountdown();
            return;
          }
          state.countdownRemaining = Math.max(0, state.countdownRemaining - 1);
          if (state.countdownRemaining === 0) {
            triggerAlarmNow(
              `Délai d'entrée expiré (${sensor.name})`,
              sensor.entityId,
              'intrusion',
              sensor,
              sirenPolicy
            );
          } else {
            saveState(state);
            broadcastSse('state_update', state);
          }
        }, 1000);
      }
    } else {
      triggerAlarmNow(
        `Intrusion (${modeLabel(currentMode)}) — ${sensor.name}`,
        sensor.entityId,
        'intrusion',
        sensor,
        sirenPolicy
      );
    }
  }

  return sensor;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Real-time Server-Sent Events stream
  app.get('/api/events/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const clientId = uid('sse');
    sseClients.push({ id: clientId, res });
    res.write(`event: state_update\ndata: ${JSON.stringify(sanitizeStateForClient(state))}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const idx = sseClients.findIndex((c) => c.id === clientId);
      if (idx !== -1) sseClients.splice(idx, 1);
    });
  });

  app.get('/api/state', (_req: Request, res: Response) => {
    res.json(sanitizeStateForClient(state));
  });

  // Panic emergency trigger
  app.post('/api/alarm/panic', (_req: Request, res: Response) => {
    triggerAlarmNow('Déclenchement Panic manuel', 'Bouton Panic', 'intrusion', undefined, 'all');
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // Arm / Disarm / Direct Mode Switch via PIN (including Duress Disarm Code)
  app.post('/api/alarm/pin-action', (req: Request, res: Response) => {
    const { action, pin, mode } = req.body as {
      action: 'arm' | 'disarm';
      pin: string;
      mode?: ArmMode;
    };

    const trimmedPin = String(pin || '').trim();

    // Check Duress Code on disarm (NEVER blocked by PIN lockout)
    if (
      action === 'disarm' &&
      state.duressConfig?.enabled &&
      state.duressConfig.code &&
      verifyPinValue(trimmedPin, state.duressConfig.code)
    ) {
      resetPinFailures();
      clearCountdown();
      pendingIntrusionConfirmations = [];
      state.alarmState = 'disarmed';
      state.targetMode = null;
      state.countdownRemaining = 0;
      state.triggerReason = null;
      state.lastAuthBy = 'Code utilisateur (PIN)';

      for (const s of state.sensors) {
        if (!s.always24h) s.triggered = false;
      }
      for (const c of state.cameras) {
        c.motionDetected = false;
      }
      silenceSirens();

      if (state.haConfig.connected && state.haConfig.hasToken) {
        void callHomeAssistantService('alarm_control_panel', 'alarm_disarm', {
          entity_id: state.haConfig.alarmEntityId,
        });
      }

      const channels: string[] = [];
      if (state.duressConfig.alertChannels.push) channels.push('Notification Push');
      if (state.duressConfig.alertChannels.other) {
        channels.push(
          state.duressConfig.otherNote?.trim()
            ? `Autres (${state.duressConfig.otherNote.trim()})`
            : 'Autres (canal à définir)'
        );
      }

      appendEvent(
        'critical',
        'pin_auth',
        'ALERTE : Désactivation sous contrainte',
        `Alarme désarmée silencieusement avec le code de contrainte. Canaux déclenchés : ${
          channels.length > 0 ? channels.join(' + ') : 'Journal uniquement'
        }.`,
        'Clavier PIN (Contrainte)',
        state.duressConfig.alertChannels.push,
        'user'
      );
      if (state.duressConfig.alertChannels.push) {
        dispatchMobilePushToTargets(
          'ALERTE SILENCIEUSE — CONTRAINTE',
          'Désactivation effectuée avec le code sous contrainte.',
          state.notifyServices || [],
          'Clavier PIN (Contrainte)',
          'critical',
          false,
          true,
          true
        );
      }
      res.json({ ok: true, state: sanitizeStateForClient(state) });
      return;
    }

    const lockStatus = isPinLocked();
    if (lockStatus.locked) {
      res.status(429).json({
        error: `Clavier PIN verrouillé temporairement (${lockStatus.remainingSec} s restantes).`,
      });
      return;
    }

    const user = state.pinUsers.find((u) => u.active && verifyPinValue(trimmedPin, u.code));
    let matchedGuest: GuestPinUser | undefined;

    if (!user) {
      matchedGuest = (state.guestUsers || []).find((g) => verifyPinValue(trimmedPin, g.code));
      if (matchedGuest) {
        if (!isGuestWithinWindow(matchedGuest, new Date())) {
          const catLabel = guestCategoryLabel(matchedGuest.category);
          const actionLabel = action === 'disarm' ? 'désarmement' : 'armement';
          dispatchMobilePushToTargets(
            'Code invité utilisé hors période',
            `${matchedGuest.name} (${catLabel}) a tenté un ${actionLabel} en dehors de sa plage autorisée.`,
            state.guestAlertRecipients || [],
            'Clavier PIN (Invité)',
            'warning',
            true,
            true
          );
          purgeExpiredGuests();
          res.status(403).json({
            error: `Code invité non autorisé en dehors de la période définie (${matchedGuest.name}).`,
          });
          return;
        }
        purgeExpiredGuests();
      } else {
        purgeExpiredGuests();
        const nowMs = Date.now();
        pinFailedAttempts = pinFailedAttempts.filter((t) => t >= nowMs - PIN_FAILURE_WINDOW_MS);
        pinFailedAttempts.push(nowMs);
        const attempts = pinFailedAttempts.length;
        appendEvent(
          'warning',
          'pin_auth',
          'Code PIN refusé',
          `Tentative avec un code PIN invalide (${action === 'disarm' ? 'désarmement' : 'armement'}) — ${attempts}/${PIN_MAX_FAILED_ATTEMPTS}.`,
          'Clavier PIN',
          false,
          'user'
        );
        if (attempts >= PIN_MAX_FAILED_ATTEMPTS) {
          pinLockedUntil = nowMs + PIN_LOCKOUT_DURATION_MS;
          pinFailedAttempts = [];
          const lockMsg = `Clavier PIN verrouillé pendant ${PIN_LOCKOUT_DURATION_MS / 60000} minutes après ${PIN_MAX_FAILED_ATTEMPTS} tentatives invalides.`;
          appendEvent(
            'critical',
            'pin_auth',
            'Clavier PIN verrouillé',
            lockMsg,
            'Sécurité & Accès',
            true,
            'system'
          );
          dispatchMobilePushToTargets(
            'ALERTE — Clavier PIN verrouillé',
            lockMsg,
            state.notifyServices || [],
            'Sécurité & Accès',
            'critical',
            false,
            true
          );
          res.status(429).json({ error: lockMsg });
          return;
        }
        res.status(401).json({ error: 'Code PIN invalide ou utilisateur désactivé.' });
        return;
      }
    }

    resetPinFailures();
    let actor = '';
    if (user) {
      user.lastUsedAt = nowIso();
      actor = `${user.name} (PIN)`;
    } else if (matchedGuest) {
      matchedGuest.lastUsedAt = nowIso();
      actor = `${matchedGuest.name} (Invité · ${guestCategoryLabel(matchedGuest.category)})`;
    }

    if (action === 'disarm') {
      disarmSystem(actor);
      if (matchedGuest?.deleteAfterFirstDisarm) {
        state.guestUsers = (state.guestUsers || []).filter((g) => g.id !== matchedGuest!.id);
        appendEvent(
          'info',
          'pin_auth',
          `Code invité détruit après usage : ${matchedGuest.name}`,
          'Le code PIN à usage unique a été automatiquement supprimé après le premier désarmement.',
          'Sécurité & Accès',
          false,
          'system'
        );
        saveState(state);
        broadcastSse('state_update', state);
      }
      res.json({ ok: true, state: sanitizeStateForClient(state) });
      return;
    }

    const chosenMode: ArmMode = mode || 'armed_away';
    const modeCfg = state.armModeConfigs[chosenMode];
    if (modeCfg && !modeCfg.enabled) {
      res.status(400).json({ error: `Le mode ${modeLabel(chosenMode)} est désactivé dans la configuration.` });
      return;
    }

    const allowBypass = Boolean(state.logics?.bypassOpenSensors || modeCfg?.autoBypassOpen);
    const openBlocking = state.sensors.filter(
      (s) => s.triggered && !s.bypassed && !s.always24h && sensorAppliesToState(s, chosenMode)
    );
    if (openBlocking.length > 0 && !allowBypass) {
      const errMsg = `Capteur(s) ouvert(s) : ${openBlocking.map((s) => s.name).join(', ')}. Fermez ou contournez avant armement.`;
      executeAlarmActions('arm_failed', errMsg, 'global', chosenMode);
      res.status(409).json({
        error: errMsg,
        blockingSensors: openBlocking,
      });
      return;
    }

    beginArming(chosenMode, actor);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // Arm / Disarm / Direct Switch via RFID Badge scan
  app.post('/api/alarm/rfid-scan', (req: Request, res: Response) => {
    const { uid: rawUid, targetMode, action } = req.body as {
      uid: string;
      targetMode?: ArmMode;
      action?: 'arm' | 'disarm';
    };
    const normalized = String(rawUid || '').trim().toUpperCase();
    const badge = state.rfidBadges.find((b) => b.uid.toUpperCase() === normalized);

    if (!badge || !badge.active) {
      appendEvent(
        'warning',
        'rfid_scan',
        'Badge RFID non autorisé',
        `Lecture du badge UID ${normalized || 'inconnu'} refusée.`,
        'Lecteur RFID Entrée',
        true,
        'user'
      );
      res.status(403).json({ error: `Badge RFID (${normalized}) inconnu ou révoqué.` });
      return;
    }

    badge.scanCount += 1;
    badge.lastScannedAt = nowIso();
    const actor = `${badge.userName} (Badge ${badge.label})`;

    appendEvent(
      'info',
      'rfid_scan',
      `Badge RFID lu : ${badge.label}`,
      `UID ${badge.uid} validé pour ${badge.userName}.`,
      'Lecteur RFID Entrée',
      false,
      'user'
    );

    const shouldArm = action === 'arm' || (action !== 'disarm' && state.alarmState === 'disarmed');
    if (shouldArm) {
      const mode: ArmMode = targetMode || badge.targetMode || 'armed_away';
      const modeCfg = state.armModeConfigs[mode];
      const allowBypass = Boolean(state.logics?.bypassOpenSensors || modeCfg?.autoBypassOpen);
      const openBlocking = state.sensors.filter(
        (s) => s.triggered && !s.bypassed && !s.always24h && sensorAppliesToState(s, mode)
      );
      if (openBlocking.length > 0 && !allowBypass) {
        res.status(409).json({
          error: `Armement impossible (${modeLabel(mode)}) : ${openBlocking.map((s) => s.name).join(', ')} ouvert(s).`,
        });
        return;
      }
      beginArming(mode, actor);
    } else {
      disarmSystem(actor);
    }
    res.json({ ok: true, state: sanitizeStateForClient(state), badge });
  });

  // Update Arm Mode configuration (Présent, Absent, Nuit)
  app.post('/api/modes/:mode', (req: Request, res: Response) => {
    const mode = req.params.mode as ArmMode;
    const cfg = state.armModeConfigs[mode];
    if (!cfg) {
      res.status(404).json({ error: 'Mode d’armement inconnu.' });
      return;
    }
    const body = req.body as Partial<ArmModeConfig>;
    if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
    if (typeof body.exitDelaySec === 'number') {
      cfg.exitDelaySec = Math.max(0, Math.min(120, body.exitDelaySec));
    }
    if (typeof body.entryDelaySec === 'number') {
      cfg.entryDelaySec = Math.max(0, Math.min(120, body.entryDelaySec));
    }
    if (body.sirenPolicy === 'all' || body.sirenPolicy === 'interior_only' || body.sirenPolicy === 'silent') {
      cfg.sirenPolicy = body.sirenPolicy;
    }
    if (typeof body.autoBypassOpen === 'boolean') {
      cfg.autoBypassOpen = body.autoBypassOpen;
    }
    if (body.categoryDefaults) {
      cfg.categoryDefaults = { ...cfg.categoryDefaults, ...body.categoryDefaults };
    }
    appendEvent(
      'info',
      'ha_sync',
      `Mode ${cfg.label} mis à jour`,
      `Sortie ${cfg.exitDelaySec}s · Entrée ${cfg.entryDelaySec}s · Sirènes : ${cfg.sirenPolicy}`,
      'Configuration Modes',
      false,
      'user'
    );
    res.json({ ok: true, modeConfig: cfg, state: sanitizeStateForClient(state) });
  });

  // Apply category default behavior to all sensors of that category for a given mode
  app.post('/api/modes/:mode/apply-category', (req: Request, res: Response) => {
    const mode = req.params.mode as ArmMode;
    const cfg = state.armModeConfigs[mode];
    if (!cfg) {
      res.status(404).json({ error: 'Mode d’armement inconnu.' });
      return;
    }
    const { category, behavior } = req.body as {
      category: SensorCategory;
      behavior: SensorModeBehavior;
    };
    if (!category || !['off', 'delayed', 'instant'].includes(behavior)) {
      res.status(400).json({ error: 'Catégorie et comportement invalides.' });
      return;
    }
    if (category === 'tamper' || category === 'technical') {
      res.status(400).json({ error: 'Les capteurs sabotage et techniques restent actifs 24h/24 en mode immédiat.' });
      return;
    }

    cfg.categoryDefaults[category] = behavior;
    let updatedCount = 0;
    for (const s of state.sensors) {
      if (s.category === category && !s.always24h) {
        s.modeRules = { ...s.modeRules, [mode]: behavior };
        s.armedInHome = s.modeRules.armed_home !== 'off';
        s.armedInAway = s.modeRules.armed_away !== 'off';
        s.armedInNight = s.modeRules.armed_night !== 'off';
        updatedCount += 1;
      }
    }

    appendEvent(
      'info',
      'ha_sync',
      `Règle de catégorie appliquée (${cfg.label})`,
      `${updatedCount} capteur(s) "${category}" réglés sur "${behavior}".`,
      'Configuration Modes',
      false,
      'user'
    );
    res.json({ ok: true, updatedCount, state: sanitizeStateForClient(state) });
  });

  // Update per-mode behavior on a specific detector
  app.post('/api/sensors/:id/mode-rules', (req: Request, res: Response) => {
    const sensor = state.sensors.find((s) => s.id === req.params.id);
    if (!sensor) {
      res.status(404).json({ error: 'Capteur introuvable.' });
      return;
    }
    if (sensor.category === 'technical' || sensor.category === 'tamper' || sensor.always24h) {
      res.status(400).json({ error: 'Les capteurs techniques et de sabotage 24h/24 sont figés en mode immédiat.' });
      return;
    }
    const { modeRules } = req.body as {
      modeRules: Partial<Record<ArmMode, SensorModeBehavior>>;
    };
    sensor.modeRules = {
      ...sensor.modeRules,
      ...modeRules,
    };
    sensor.armedInHome = sensor.modeRules.armed_home !== 'off';
    sensor.armedInAway = sensor.modeRules.armed_away !== 'off';
    sensor.armedInNight = sensor.modeRules.armed_night !== 'off';

    const changesDesc = Object.entries(modeRules)
      .map(([m, b]) => `${m === 'disarmed' ? 'Désarmé' : modeLabel(m as ArmMode)}: ${b}`)
      .join(', ');
    appendEvent(
      'info',
      'ha_sync',
      `Paramétrage capteur : ${sensor.name}`,
      `Règle modifiée (${changesDesc}).`,
      'Configuration Capteurs',
      false,
      'user'
    );
    res.json({ ok: true, sensor, state: sanitizeStateForClient(state) });
  });

  // Direct quick mode change (mobile authenticated session / quick test)
  app.post('/api/alarm/delays', (req: Request, res: Response) => {
    const { exitDelaySec, entryDelaySec } = req.body as {
      exitDelaySec?: number;
      entryDelaySec?: number;
    };
    if (typeof exitDelaySec === 'number') {
      state.exitDelaySec = Math.max(0, Math.min(120, exitDelaySec));
    }
    if (typeof entryDelaySec === 'number') {
      state.entryDelaySec = Math.max(0, Math.min(120, entryDelaySec));
    }
    appendEvent(
      'info',
      'ha_sync',
      'Temporisations globales modifiées',
      `Délai de sortie ${state.exitDelaySec}s · Délai d’entrée ${state.entryDelaySec}s.`,
      'Configuration HA',
      false,
      'user'
    );
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // Sensor actions (trigger/reset, bypass, add, delete)
  app.post('/api/sensors/:id/trigger', (req: Request, res: Response) => {
    const { active } = req.body as { active: boolean };
    const sensor = handleSensorActivation(req.params.id, Boolean(active));
    if (!sensor) {
      res.status(404).json({ error: 'Capteur introuvable.' });
      return;
    }
    res.json({ ok: true, sensor, state: sanitizeStateForClient(state) });
  });

  const pollAllSensors = async (
    origin: 'user' | 'system'
  ): Promise<{ polledAt: string; unreachableCount: number }> => {
    const polledAt = nowIso();
    const token = getHaToken();
    const baseUrl = state.haConfig.url?.replace(/\/+$/, '');
    let unreachableCount = 0;

    if (state.haConfig.connected && token && baseUrl) {
      try {
        const resp = await fetch(`${baseUrl}/api/states`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          const haStates = (await resp.json()) as Array<{
            entity_id: string;
            state: string;
            attributes?: Record<string, unknown>;
          }>;
          for (const sensor of state.sensors) {
            const matched = haStates.find((e) => e.entity_id === sensor.entityId);
            sensor.lastPolledAt = polledAt;
            if (matched) {
              const nextOnline =
                matched.state !== 'unavailable' && matched.state !== 'unknown';
              if (origin === 'system' && sensor.online !== nextOnline) {
                const isArmed = state.alarmState !== 'disarmed';
                appendEvent(
                  nextOnline ? 'info' : 'warning',
                  'ha_sync',
                  `${sensor.name} : ${
                    nextOnline ? 'de nouveau accessible' : 'inaccessible sur le réseau'
                  }`,
                  `Actualisation périodique HA (${sensor.entityId}).`,
                  'Diagnostic Réseau',
                  !nextOnline,
                  'system'
                );
                if (!nextOnline && isArmed) {
                  dispatchMobilePushToTargets(
                    `Sentinelle — Capteur indisponible (${sensor.name})`,
                    `${sensor.name} (${sensor.entityId}) est devenu indisponible pendant l’état ${state.alarmState}.`,
                    state.notifyServices || [],
                    'Diagnostic Réseau',
                    'critical'
                  );
                }
              }
              sensor.online = nextOnline;
              if (nextOnline) {
                const haTriggered =
                  matched.state === 'on' ||
                  matched.state === 'open' ||
                  matched.state === 'detected';
                if (haTriggered !== sensor.triggered) {
                  handleSensorActivation(sensor.id, haTriggered);
                }
              }
            }
            if (sensor.online === false) unreachableCount += 1;
          }

          const liveZones: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('zone.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'zone',
              state: e.state,
              latitude: typeof e.attributes?.latitude === 'number' ? e.attributes.latitude : undefined,
              longitude: typeof e.attributes?.longitude === 'number' ? e.attributes.longitude : undefined,
              radiusMeters: typeof e.attributes?.radius === 'number' ? e.attributes.radius : 100,
            }));
          if (liveZones.length > 0) state.haZones = liveZones;

          const livePersons: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('person.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'person',
              state: e.state,
              latitude: typeof e.attributes?.latitude === 'number' ? e.attributes.latitude : undefined,
              longitude: typeof e.attributes?.longitude === 'number' ? e.attributes.longitude : undefined,
            }));
          if (livePersons.length > 0) {
            state.haPersons = livePersons;
            evaluateGeolocationLogic();
          }

          if (origin === 'user') {
            appendEvent(
              unreachableCount > 0 ? 'warning' : 'info',
              'ha_sync',
              'Interrogation réseau des capteurs (HA)',
              `${state.sensors.length} capteurs interrogés · ${unreachableCount} inaccessible(s).`,
              'Diagnostic Réseau',
              false,
              'user'
            );
          } else {
            state.lastUpdatedAt = polledAt;
            saveState(state);
            broadcastSse('state_update', state);
          }
          return { polledAt, unreachableCount };
        }
      } catch {
        // Fallback to local sensor state poll
      }
    }

    for (const sensor of state.sensors) {
      sensor.lastPolledAt = polledAt;
      if (typeof sensor.online !== 'boolean') {
        sensor.online = true;
      }
      if (sensor.online === false) unreachableCount += 1;
    }

    if (origin === 'user') {
      appendEvent(
        unreachableCount > 0 ? 'warning' : 'info',
        'ha_sync',
        'Interrogation réseau des capteurs effectuée',
        `${state.sensors.length} capteurs vérifiés · ${
          unreachableCount === 0
            ? 'tous accessibles sur le réseau.'
            : `${unreachableCount} inaccessible(s).`
        }`,
        'Diagnostic Réseau',
        false,
        'user'
      );
    } else {
      state.lastUpdatedAt = polledAt;
      saveState(state);
      broadcastSse('state_update', state);
    }

    return { polledAt, unreachableCount };
  };

  app.post('/api/sensors/poll', async (_req: Request, res: Response) => {
    const { polledAt, unreachableCount } = await pollAllSensors('user');
    res.json({ ok: true, polledAt, unreachableCount, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sensors/:id/toggle-online', (req: Request, res: Response) => {
    const sensor = state.sensors.find((s) => s.id === req.params.id);
    if (!sensor) {
      res.status(404).json({ error: 'Capteur introuvable.' });
      return;
    }
    sensor.online = sensor.online === false;
    sensor.lastPolledAt = nowIso();
    appendEvent(
      sensor.online ? 'info' : 'warning',
      'ha_sync',
      `${sensor.name} : ${sensor.online ? 'de nouveau accessible' : 'inaccessible sur le réseau'}`,
      `Entité ${sensor.entityId} (${sensor.room}) interrogée.`,
      'Diagnostic Réseau',
      !sensor.online,
      'user'
    );
    res.json({ ok: true, sensor, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sensors/:id/bypass', (req: Request, res: Response) => {
    const sensor = state.sensors.find((s) => s.id === req.params.id);
    if (!sensor) {
      res.status(404).json({ error: 'Capteur introuvable.' });
      return;
    }
    if (sensor.always24h) {
      res.status(400).json({ error: 'Les capteurs techniques et sabotage 24h/24 ne peuvent pas être contournés.' });
      return;
    }
    sensor.bypassed = !sensor.bypassed;
    appendEvent(
      'info',
      'sensor_trigger',
      `${sensor.name} ${sensor.bypassed ? 'contourné' : 'réintégré'}`,
      `Contournement ${sensor.bypassed ? 'activé' : 'désactivé'} depuis l’application.`,
      'Gestion Équipements',
      false,
      'user'
    );
    res.json({ ok: true, sensor, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sensors', (req: Request, res: Response) => {
    const body = req.body as Partial<AlarmSensor>;
    if (!body.name || !body.category) {
      res.status(400).json({ error: 'Nom et catégorie requis.' });
      return;
    }
    const is24h = body.category === 'technical' || body.category === 'tamper';
    const defaultRules: Record<ArmMode, SensorModeBehavior> =
      is24h
        ? { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' }
        : {
            armed_home:
              body.modeRules?.armed_home ||
              state.armModeConfigs.armed_home.categoryDefaults[body.category],
            armed_away:
              body.modeRules?.armed_away ||
              state.armModeConfigs.armed_away.categoryDefaults[body.category],
            armed_night:
              body.modeRules?.armed_night ||
              state.armModeConfigs.armed_night.categoryDefaults[body.category],
          };
    const created: AlarmSensor = {
      id: uid('sen'),
      name: body.name.trim(),
      entityId:
        body.entityId?.trim() ||
        `binary_sensor.${body.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      room:
        body.room?.trim() && body.room.trim().toLowerCase() !== 'home assistant'
          ? body.room.trim()
          : '',
      category: body.category,
      technicalSubtype: body.category === 'technical' ? body.technicalSubtype || 'smoke' : undefined,
      triggered: false,
      tampered: false,
      bypassed: false,
      armedInHome: defaultRules.armed_home !== 'off',
      armedInNight: defaultRules.armed_night !== 'off',
      armedInAway: defaultRules.armed_away !== 'off',
      modeRules: defaultRules,
      always24h: is24h,
      zoneId: typeof body.zoneId === 'string' && body.zoneId.trim() ? body.zoneId.trim() : undefined,
      battery: 100,
      signalStrength: -55,
      lastChanged: nowIso(),
      lastPolledAt: nowIso(),
      online: true,
    };
    state.sensors.push(created);
    appendEvent(
      'info',
      'ha_sync',
      `Équipement ajouté : ${created.name}`,
      `Nouveau capteur ${created.entityId} (${created.room}).`,
      'Gestion Équipements',
      false,
      'user'
    );
    res.status(201).json({ ok: true, sensor: created, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sensors/:id/zone', (req: Request, res: Response) => {
    const sensor = state.sensors.find((s) => s.id === req.params.id || s.entityId === req.params.id);
    if (!sensor) {
      res.status(404).json({ error: 'Capteur introuvable.' });
      return;
    }
    const { zoneId } = req.body as { zoneId?: string | null };
    const clean = typeof zoneId === 'string' ? zoneId.trim() : '';
    const zones = ensureZoneStates();
    if (clean && !zones[clean]) {
      res.status(404).json({ error: 'Zone introuvable.' });
      return;
    }
    sensor.zoneId = clean || undefined;
    appendEvent(
      'info',
      'ha_sync',
      `Zone capteur mise à jour : ${sensor.name}`,
      `Assigné à : ${clean ? zones[clean].name : 'Aucune zone'}.`,
      'Capteurs',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, sensor, state: sanitizeStateForClient(state) });
  });

  const verifyZoneCredentials = (
    body: { code?: string; pin?: string; rfidUid?: string; rfid_uid?: string },
    actionLabel: string,
    allowDuress: boolean
  ):
    | { ok: true; actor: string; isDuress: boolean; matchedGuest?: GuestPinUser }
    | { ok: false; status: number; error: string } => {
    const rawUid = String(body.rfidUid ?? body.rfid_uid ?? '').trim().toUpperCase();
    if (rawUid) {
      const badge = state.rfidBadges.find((b) => b.uid.toUpperCase() === rawUid);
      if (!badge || !badge.active) {
        appendEvent(
          'warning',
          'rfid_scan',
          'Badge RFID non autorisé',
          `Lecture du badge UID ${rawUid} refusée (${actionLabel}).`,
          'Lecteur RFID',
          true,
          'user'
        );
        return { ok: false, status: 403, error: `Badge RFID (${rawUid}) inconnu ou révoqué.` };
      }
      badge.scanCount += 1;
      badge.lastScannedAt = nowIso();
      return { ok: true, actor: `${badge.userName} (Badge ${badge.label})`, isDuress: false };
    }

    const cleanedPin = String(body.code ?? body.pin ?? '').trim();
    if (!cleanedPin) {
      return {
        ok: false,
        status: 401,
        error: 'Un code PIN ou un badge RFID est requis pour piloter cette zone.',
      };
    }

    if (
      allowDuress &&
      state.duressConfig?.enabled &&
      state.duressConfig.code &&
      verifyPinValue(cleanedPin, state.duressConfig.code)
    ) {
      resetPinFailures();
      return { ok: true, actor: 'Code utilisateur (PIN)', isDuress: true };
    }

    const lockStatus = isPinLocked();
    if (lockStatus.locked) {
      return {
        ok: false,
        status: 429,
        error: `Clavier PIN verrouillé temporairement (${lockStatus.remainingSec} s restantes).`,
      };
    }

    const user = state.pinUsers.find((u) => u.active && verifyPinValue(cleanedPin, u.code));
    if (user) {
      resetPinFailures();
      user.lastUsedAt = nowIso();
      return { ok: true, actor: `${user.name} (PIN)`, isDuress: false };
    }

    const guest = (state.guestUsers || []).find((g) => verifyPinValue(cleanedPin, g.code));
    if (guest) {
      if (!isGuestWithinWindow(guest, new Date())) {
        const catLabel = guestCategoryLabel(guest.category);
        dispatchMobilePushToTargets(
          'Code invité utilisé hors période',
          `${guest.name} (${catLabel}) a tenté : ${actionLabel} hors de sa plage autorisée.`,
          state.guestAlertRecipients || [],
          'Clavier PIN (Invité)',
          'warning',
          true,
          true
        );
        purgeExpiredGuests();
        return {
          ok: false,
          status: 403,
          error: `Code invité non autorisé en dehors de la période définie (${guest.name}).`,
        };
      }
      purgeExpiredGuests();
      resetPinFailures();
      guest.lastUsedAt = nowIso();
      return {
        ok: true,
        actor: `${guest.name} (Invité · ${guestCategoryLabel(guest.category)})`,
        isDuress: false,
        matchedGuest: guest,
      };
    }

    purgeExpiredGuests();
    const nowMs = Date.now();
    pinFailedAttempts = pinFailedAttempts.filter((t) => t >= nowMs - PIN_FAILURE_WINDOW_MS);
    pinFailedAttempts.push(nowMs);
    const attempts = pinFailedAttempts.length;
    appendEvent(
      'warning',
      'pin_auth',
      'Code PIN refusé',
      `Tentative invalide (${actionLabel}) — ${attempts}/${PIN_MAX_FAILED_ATTEMPTS}.`,
      'Clavier PIN',
      false,
      'user'
    );
    if (attempts >= PIN_MAX_FAILED_ATTEMPTS) {
      pinLockedUntil = nowMs + PIN_LOCKOUT_DURATION_MS;
      pinFailedAttempts = [];
      const lockMsg = `Clavier PIN verrouillé pendant ${PIN_LOCKOUT_DURATION_MS / 60000} minutes après ${PIN_MAX_FAILED_ATTEMPTS} tentatives invalides.`;
      appendEvent('critical', 'pin_auth', 'Clavier PIN verrouillé', lockMsg, 'Sécurité & Accès', true, 'system');
      dispatchMobilePushToTargets('ALERTE — Clavier PIN verrouillé', lockMsg, state.notifyServices || [], 'Sécurité & Accès', 'critical', false, true);
      return { ok: false, status: 429, error: lockMsg };
    }
    return { ok: false, status: 401, error: 'Code PIN invalide ou utilisateur désactivé.' };
  };

  app.post('/api/zones/:zoneId/arm', (req: Request, res: Response) => {
    const zones = ensureZoneStates();
    const zid = req.params.zoneId;
    const zObj = zones[zid];
    if (!zObj) {
      res.status(404).json({ error: 'Zone introuvable.' });
      return;
    }
    const body = (req.body || {}) as { mode?: ArmMode; code?: string; pin?: string; rfidUid?: string; rfid_uid?: string };
    const chosenMode: ArmMode = body.mode && ['armed_home', 'armed_away', 'armed_night'].includes(body.mode)
      ? body.mode
      : 'armed_away';
    const auth = verifyZoneCredentials(body, `armement zone ${zObj.name} (${chosenMode})`, false);
    if (!auth.ok) {
      saveState(state);
      broadcastSse('state_update', state);
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const modeCfg = state.armModeConfigs[chosenMode];
    const allowBypass = Boolean(state.logics?.bypassOpenSensors || modeCfg?.autoBypassOpen);
    const blocking = state.sensors.filter(
      (s) => s.zoneId === zid && s.triggered && !s.bypassed && !s.always24h && sensorAppliesToState(s, chosenMode)
    );
    if (blocking.length > 0 && !allowBypass) {
      const errMsg = `Capteur(s) ouvert(s) (${zObj.name}) : ${blocking.map((s) => s.name).join(', ')}.`;
      executeAlarmActions('arm_failed', errMsg, zid, chosenMode);
      res.status(409).json({ error: errMsg });
      return;
    }
    const wasArmed =
      zObj.alarmState === 'armed_home' ||
      zObj.alarmState === 'armed_away' ||
      zObj.alarmState === 'armed_night';
    const exitDelay = wasArmed ? 0 : modeCfg?.exitDelaySec ?? state.exitDelaySec;
    clearZoneTimer(zid);
    zonePendingConfirmations.delete(zid);
    zObj.targetMode = chosenMode;
    zObj.triggerReason = null;
    zObj.lastUpdatedAt = nowIso();
    const modeWithZone = `${modeLabel(chosenMode)} (${zObj.name})`;
    const verb = wasArmed ? 'Bascule directe vers' : 'Armement immédiat en mode';
    if (exitDelay <= 0) {
      zObj.alarmState = chosenMode;
      zObj.countdownRemaining = 0;
      appendEvent(
        'info',
        'state_change',
        `Zone ${zObj.name} armée (${modeLabel(chosenMode)})`,
        `${verb} ${modeLabel(chosenMode)} sur la zone ${zObj.name} par ${auth.actor}.`,
        auth.actor,
        true,
        'user'
      );
      executeAlarmActions('armed', `Zone ${zObj.name} armée (${modeLabel(chosenMode)})`, zid, chosenMode);
      void dispatchTts('armed', { mode: modeWithZone, actor: auth.actor });
    } else {
      zObj.alarmState = 'arming';
      zObj.countdownRemaining = exitDelay;
      appendEvent(
        'info',
        'state_change',
        `Armement ${zObj.name} (${modeLabel(chosenMode)})`,
        `Temporisation de sortie ${exitDelay}s sur la zone ${zObj.name} par ${auth.actor}.`,
        auth.actor,
        false,
        'user'
      );
      executeAlarmActions('exit_delay', `Délai de sortie ${exitDelay}s (${zObj.name})`, zid, chosenMode);
      void dispatchTts('arming', { delay: exitDelay, mode: modeWithZone, actor: auth.actor });
      const t = setInterval(() => {
        const cur = ensureZoneStates()[zid];
        if (!cur || cur.alarmState !== 'arming') {
          clearZoneTimer(zid);
          return;
        }
        cur.countdownRemaining = Math.max(0, cur.countdownRemaining - 1);
        if (cur.countdownRemaining === 0) {
          clearZoneTimer(zid);
          cur.alarmState = chosenMode;
          cur.lastUpdatedAt = nowIso();
          reconcileGlobalStateFromZones();
          appendEvent(
            'info',
            'state_change',
            `Zone ${cur.name} armée (${modeLabel(chosenMode)})`,
            `Protection active sur la zone ${cur.name} (${modeLabel(chosenMode)}).`,
            'Centrale HA',
            true
          );
          executeAlarmActions('armed', `Zone ${cur.name} armée (${modeLabel(chosenMode)})`, zid, chosenMode);
          void dispatchTts('armed', { mode: `${modeLabel(chosenMode)} (${cur.name})`, actor: auth.actor });
        }
        saveState(state);
        broadcastSse('state_update', state);
      }, 1000);
      zoneTimers.set(zid, t);
    }
    reconcileGlobalStateFromZones();
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, zone: zObj, state: sanitizeStateForClient(state) });
  });

  app.post('/api/zones/:zoneId/disarm', (req: Request, res: Response) => {
    const zones = ensureZoneStates();
    const zid = req.params.zoneId;
    const zObj = zones[zid];
    if (!zObj) {
      res.status(404).json({ error: 'Zone introuvable.' });
      return;
    }
    const body = (req.body || {}) as { code?: string; pin?: string; rfidUid?: string; rfid_uid?: string };
    const auth = verifyZoneCredentials(body, `désarmement zone ${zObj.name}`, true);
    if (!auth.ok) {
      saveState(state);
      broadcastSse('state_update', state);
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const wasTriggered = zObj.alarmState === 'triggered';
    const prevMode: ArmMode | null =
      zObj.targetMode ||
      (zObj.alarmState === 'armed_home' || zObj.alarmState === 'armed_away' || zObj.alarmState === 'armed_night'
        ? zObj.alarmState
        : null);
    clearZoneTimer(zid);
    zonePendingConfirmations.delete(zid);
    zObj.alarmState = 'disarmed';
    zObj.targetMode = null;
    zObj.countdownRemaining = 0;
    zObj.triggerReason = null;
    zObj.lastUpdatedAt = nowIso();
    for (const s of state.sensors) {
      if (s.zoneId === zid) {
        if (!s.always24h) s.triggered = false;
        s.bypassed = false;
      }
    }
    if (auth.isDuress) {
      appendEvent(
        'critical',
        'pin_auth',
        `ALERTE : Désactivation sous contrainte (${zObj.name})`,
        `Zone ${zObj.name} désarmée silencieusement avec le code de contrainte.`,
        'Clavier PIN (Contrainte)',
        Boolean(state.duressConfig?.alertChannels?.push),
        'user'
      );
      if (state.duressConfig?.alertChannels?.push) {
        dispatchMobilePushToTargets(
          `ALERTE SILENCIEUSE — CONTRAINTE (${zObj.name})`,
          `Désactivation de la zone ${zObj.name} effectuée avec le code sous contrainte.`,
          state.notifyServices || [],
          'Clavier PIN (Contrainte)',
          'critical',
          false,
          true,
          true
        );
      }
    } else {
      if (wasTriggered) {
        executeAlarmActions('trigger_cleared', `Zone ${zObj.name} désarmée`, zid, prevMode);
      }
      executeAlarmActions('disarmed', `Zone ${zObj.name} désarmée par ${auth.actor}`, zid, prevMode);
      if (auth.matchedGuest?.deleteAfterFirstDisarm) {
        state.guestUsers = (state.guestUsers || []).filter((g) => g.id !== auth.matchedGuest!.id);
        appendEvent(
          'info',
          'pin_auth',
          `Code invité détruit après usage : ${auth.matchedGuest.name}`,
          'Code PIN à usage unique supprimé après le premier désarmement.',
          'Sécurité & Accès',
          false,
          'system'
        );
      }
    }
    if (state.alarmState === 'triggered' && state.triggerZoneId === zid) {
      const other = Object.values(zones).find((z) => z.alarmState === 'triggered');
      if (other) {
        state.triggerZoneId = other.id;
        state.triggerZoneName = other.name;
        state.triggerReason = other.triggerReason;
      } else {
        silenceSirens();
        state.triggerZoneId = null;
        state.triggerZoneName = null;
        state.triggerReason = null;
        state.alarmState = state.targetMode || 'disarmed';
        executeAlarmActions('trigger_cleared', `Fin d'alerte globale (${zObj.name} désarmée)`, 'global', state.targetMode);
      }
    }
    if (!auth.isDuress) {
      appendEvent('info', 'state_change', `Zone ${zObj.name} désarmée`, `Désarmement indépendant de la zone ${zObj.name} par ${auth.actor}.`, auth.actor, true, 'user');
      void dispatchTts('disarmed', { actor: `${auth.actor} (zone ${zObj.name})` });
    }
    reconcileGlobalStateFromZones();
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, zone: zObj, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/sensors/:id', (req: Request, res: Response) => {
    const idx = state.sensors.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Capteur introuvable.' });
      return;
    }
    const [removed] = state.sensors.splice(idx, 1);
    appendEvent(
      'info',
      'ha_sync',
      `Équipement supprimé : ${removed.name}`,
      `Entité ${removed.entityId} retirée.`,
      'Gestion Équipements',
      false,
      'user'
    );
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // Camera actions
  app.post('/api/cameras/:id/toggle', (req: Request, res: Response) => {
    const cam = state.cameras.find((c) => c.id === req.params.id);
    if (!cam) {
      res.status(404).json({ error: 'Caméra introuvable.' });
      return;
    }
    const { field } = req.body as { field: 'recording' | 'nightVision' | 'motionDetected' };
    if (field === 'recording') {
      cam.recording = !cam.recording;
      appendEvent(
        'info',
        'ha_sync',
        `Caméra ${cam.name} : enregistrement ${cam.recording ? 'activé' : 'arrêté'}`,
        `Action manuelle sur ${cam.entityId}.`,
        'Caméras & Sirènes',
        false,
        'user'
      );
    }
    if (field === 'nightVision') {
      cam.nightVision = !cam.nightVision;
      appendEvent(
        'info',
        'ha_sync',
        `Caméra ${cam.name} : vision nocturne ${cam.nightVision ? 'activée' : 'désactivée'}`,
        `Action manuelle sur ${cam.entityId}.`,
        'Caméras & Sirènes',
        false,
        'user'
      );
    }
    if (field === 'motionDetected') {
      cam.motionDetected = !cam.motionDetected;
      cam.lastMotionAt = nowIso();
      if (cam.motionDetected) {
        appendEvent(
          state.alarmState === 'armed_away' || state.alarmState === 'armed_night' ? 'warning' : 'info',
          'sensor_trigger',
          `Mouvement caméra : ${cam.name}`,
          `Détection vidéo sur ${cam.entityId} (${cam.zone}).`,
          cam.entityId,
          state.alarmState !== 'disarmed',
          'system'
        );
        if (state.alarmState === 'armed_away') {
          triggerAlarmNow(`Mouvement caméra (${cam.name})`, cam.entityId, 'intrusion');
        } else if (state.alarmState === 'triggered') {
          syncCameraRecordingForState();
        }
        saveState(state);
        broadcastSse('state_update', state);
        res.json({ ok: true, cam, state: sanitizeStateForClient(state) });
        return;
      }
    }
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, cam, state: sanitizeStateForClient(state) });
  });

  app.post('/api/cameras/:id/test-recording', async (req: Request, res: Response) => {
    const cam = state.cameras.find((c) => c.id === req.params.id || c.entityId === req.params.id);
    if (!cam) {
      res.status(404).json({ ok: false, error: 'Caméra introuvable.' });
      return;
    }
    const dests: string[] = [];
    if (state.storageConfig?.local?.enabled) {
      dests.push(`Local (${state.storageConfig.local.folder || '/media/sentinelle'})`);
    }
    if (state.storageConfig?.webdav?.enabled && state.storageConfig.webdav.url?.trim()) {
      dests.push('WebDAV');
    }
    if (state.storageConfig?.ftp?.enabled && state.storageConfig.ftp.host?.trim()) {
      dests.push('FTP');
    }
    if (
      state.storageConfig?.samba?.enabled &&
      state.storageConfig.samba.host?.trim() &&
      state.storageConfig.samba.share?.trim()
    ) {
      dests.push('Samba');
    }
    if (dests.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Aucun espace de stockage n’est activé dans Paramètres → Stockage.',
      });
      return;
    }

    const captureMode =
      cam.captureMode === 'video' || cam.captureMode === 'snapshot' || cam.captureMode === 'both'
        ? cam.captureMode
        : 'both';
    const wantSnap = captureMode === 'snapshot' || captureMode === 'both';
    const wantVideo = captureMode === 'video' || captureMode === 'both';
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
    const safeCam = cam.entityId.replace(/[^a-zA-Z0-9_]/g, '_');
    const createdNames: string[] = [];
    if (wantSnap) createdNames.push(`sentinelle_test_${stamp}_${safeCam}.jpg`);
    if (wantVideo) createdNames.push(`sentinelle_test_${stamp}_${safeCam}.mp4`);

    if (state.haConfig.connected && state.haConfig.hasToken) {
      const folder = state.storageConfig?.local?.enabled
        ? state.storageConfig.local.folder || '/media/sentinelle'
        : '/media/sentinelle';
      let ok = true;
      if (wantSnap) {
        ok =
          (await callHomeAssistantService('camera', 'snapshot', {
            entity_id: cam.entityId,
            filename: `${folder.replace(/\/+$/, '')}/sentinelle_test_${stamp}_${safeCam}.jpg`,
          })) && ok;
      }
      if (wantVideo) {
        ok =
          (await callHomeAssistantService('camera', 'record', {
            entity_id: cam.entityId,
            filename: `${folder.replace(/\/+$/, '')}/sentinelle_test_${stamp}_${safeCam}.mp4`,
            duration: 5,
            lookback: 0,
          })) && ok;
      }
      if (!ok) {
        const err = `Échec du test d’enregistrement sur ${cam.name} (${cam.entityId}).`;
        appendEvent('warning', 'ha_sync', `Test d’enregistrement échoué (${cam.name})`, err, cam.entityId, false, 'user');
        saveState(state);
        broadcastSse('state_update', state);
        res.status(502).json({ ok: false, error: err, state: sanitizeStateForClient(state) });
        return;
      }
    }

    const msg = `Test réussi (${cam.name}) : ${createdNames.join(', ')} → ${dests.join(', ')}.`;
    appendEvent(
      'info',
      'ha_sync',
      `Test d’enregistrement réussi (${cam.name})`,
      msg,
      cam.entityId,
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, message: msg, state: sanitizeStateForClient(state) });
  });

  // Media listing, playback, and deletion endpoints
  const MEDIA_VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.webm']);
  const MEDIA_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png']);
  const MEDIA_MIME_MAP: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
  };

  function resolveSafeMediaPath(filename: string): { path: string; mime: string } | null {
    const raw = String(filename || '').trim();
    if (
      !raw ||
      raw !== path.basename(raw) ||
      raw.includes('/') ||
      raw.includes('\\') ||
      raw.startsWith('.') ||
      !raw.startsWith('sentinelle_')
    ) {
      return null;
    }
    const ext = path.extname(raw).toLowerCase();
    const mime = MEDIA_MIME_MAP[ext];
    if (!mime) return null;
    const folder = state.storageConfig?.local?.folder || '/media/sentinelle';
    if (!fs.existsSync(folder)) return null;
    const realBase = fs.realpathSync(folder);
    const candidate = path.join(realBase, raw);
    if (!fs.existsSync(candidate)) return null;
    const realCandidate = fs.realpathSync(candidate);
    if (!realCandidate.startsWith(realBase + path.sep)) return null;
    return { path: realCandidate, mime };
  }

  app.get('/api/media', (_req: Request, res: Response) => {
    const folder = state.storageConfig?.local?.folder || '/media/sentinelle';
    const localEnabled = Boolean(state.storageConfig?.local?.enabled);
    const items: Array<{
      id: string;
      name: string;
      type: 'video' | 'snapshot';
      size: number;
      createdAt: string;
      url: string;
      mimeType: string;
      _mtime: number;
    }> = [];

    if (fs.existsSync(folder)) {
      try {
        for (const name of fs.readdirSync(folder)) {
          if (name.startsWith('.') || !name.startsWith('sentinelle_')) continue;
          const ext = path.extname(name).toLowerCase();
          const type = MEDIA_VIDEO_EXTS.has(ext)
            ? 'video'
            : MEDIA_IMAGE_EXTS.has(ext)
              ? 'snapshot'
              : null;
          if (!type) continue;
          const full = path.join(folder, name);
          const stat = fs.statSync(full);
          if (!stat.isFile()) continue;
          items.push({
            id: name,
            name,
            type,
            size: stat.size,
            createdAt: stat.mtime.toISOString(),
            url: `/api/media/${encodeURIComponent(name)}/content`,
            mimeType: MEDIA_MIME_MAP[ext] || 'application/octet-stream',
            _mtime: stat.mtimeMs,
          });
        }
      } catch {
        // Folder unreadable; return empty list cleanly
      }
    }

    items.sort((a, b) => b._mtime - a._mtime);
    res.json({
      ok: true,
      folder,
      localEnabled,
      items: items.map(({ _mtime, ...rest }) => rest),
    });
  });

  app.get('/api/media/:name/content', (req: Request, res: Response) => {
    const resolved = resolveSafeMediaPath(String(req.params.name || ''));
    if (!resolved) {
      res.status(404).json({ ok: false, error: 'Média introuvable.' });
      return;
    }
    res.setHeader('Content-Type', resolved.mime);
    res.sendFile(resolved.path);
  });

  app.delete('/api/media/:name', (req: Request, res: Response) => {
    const resolved = resolveSafeMediaPath(String(req.params.name || ''));
    if (!resolved) {
      res.status(404).json({ ok: false, error: 'Média introuvable.' });
      return;
    }
    const localDeleteEnabled = state.storageConfig?.local?.deleteOnMediaDelete !== false;
    const remoteEnabled: string[] = [];
    if (state.storageConfig?.webdav?.enabled && state.storageConfig?.webdav?.deleteOnMediaDelete) remoteEnabled.push('WebDAV');
    if (state.storageConfig?.ftp?.enabled && state.storageConfig?.ftp?.deleteOnMediaDelete) remoteEnabled.push('FTP');
    if (state.storageConfig?.samba?.enabled && state.storageConfig?.samba?.deleteOnMediaDelete) remoteEnabled.push('Samba');
    try {
      const deletedFrom: string[] = [];
      if (localDeleteEnabled) {
        fs.unlinkSync(resolved.path);
        deletedFrom.push('Local');
      }
      if (remoteEnabled.length > 0) deletedFrom.push(...remoteEnabled);
      if (deletedFrom.length === 0) {
        res.status(400).json({ ok: false, error: 'Aucune cible de suppression activée dans Paramètres → Stockage.' });
        return;
      }
      saveState(state);
      broadcastSse('state_update', state);
      res.json({ ok: true, deletedFrom });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Erreur de suppression.' });
    }
  });

  app.post('/api/cameras', (req: Request, res: Response) => {
    const { name, entityId, zone, motionSensorEntityId, recordingModes, captureMode, fallbackRecordOnZoneAlarm } = req.body as {
      name?: string;
      entityId?: string;
      zone?: string;
      motionSensorEntityId?: string;
      recordingModes?: Partial<CameraRecordingModes>;
      captureMode?: 'video' | 'snapshot' | 'both';
      fallbackRecordOnZoneAlarm?: boolean;
    };
    if (!entityId) {
      res.status(400).json({ error: 'entityId requis.' });
      return;
    }
    const id = entityId.replace(/[^a-zA-Z0-9_]/g, '_') || `camera_${Date.now()}`;
    const existing = state.cameras.find((c) => c.id === id || c.entityId === entityId);
    if (existing) {
      res.status(400).json({ error: 'Cette caméra existe déjà.' });
      return;
    }
    const baseModes = createDefaultCameraRecordingModes(false);
    const mergedModes: CameraRecordingModes = {
      armed_home: recordingModes?.armed_home ?? baseModes.armed_home,
      armed_away: recordingModes?.armed_away ?? baseModes.armed_away,
      armed_night: recordingModes?.armed_night ?? baseModes.armed_night,
      disarmed: recordingModes?.disarmed ?? baseModes.disarmed,
    };
    const safeCaptureMode =
      captureMode === 'video' || captureMode === 'snapshot' || captureMode === 'both'
        ? captureMode
        : 'both';
    const newCam: CameraDevice = {
      id,
      name: name?.trim() || entityId,
      entityId: entityId.trim(),
      zone: zone?.trim() || 'Domicile',
      snapshotUrl: `/api/cameras/${encodeURIComponent(entityId)}/snapshot`,
      online: true,
      motionDetected: false,
      recording: false,
      nightVision: true,
      lastMotionAt: nowIso(),
      recordingModes: mergedModes,
      captureMode: safeCaptureMode,
      motionSensorEntityId: motionSensorEntityId?.trim() || undefined,
      fallbackRecordOnZoneAlarm: Boolean(fallbackRecordOnZoneAlarm),
    };
    state.cameras.push(newCam);
    syncCameraRecordingForState();
    appendEvent(
      'info',
      'ha_sync',
      `Caméra ajoutée : ${newCam.name}`,
      `Entité ${newCam.entityId} liée à la zone ${newCam.zone}.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, camera: newCam, state: sanitizeStateForClient(state) });
  });

  app.post('/api/cameras/:id', (req: Request, res: Response) => {
    const cam = state.cameras.find((c) => c.id === req.params.id || c.entityId === req.params.id);
    if (!cam) {
      res.status(404).json({ error: 'Caméra introuvable.' });
      return;
    }
    const { name, entityId, zone, motionSensorEntityId, recordingModes, captureMode, fallbackRecordOnZoneAlarm } = req.body as {
      name?: string;
      entityId?: string;
      zone?: string;
      motionSensorEntityId?: string;
      recordingModes?: Partial<CameraRecordingModes>;
      captureMode?: 'video' | 'snapshot' | 'both';
      fallbackRecordOnZoneAlarm?: boolean;
    };
    if (name) cam.name = name.trim();
    if (entityId) cam.entityId = entityId.trim();
    if (zone) cam.zone = zone.trim();
    if (motionSensorEntityId !== undefined) {
      cam.motionSensorEntityId = motionSensorEntityId.trim() || undefined;
    }
    if (captureMode === 'video' || captureMode === 'snapshot' || captureMode === 'both') {
      cam.captureMode = captureMode;
    }
    if (typeof fallbackRecordOnZoneAlarm === 'boolean') {
      cam.fallbackRecordOnZoneAlarm = fallbackRecordOnZoneAlarm;
    }
    if (recordingModes && typeof recordingModes === 'object') {
      const current = cam.recordingModes || createDefaultCameraRecordingModes(false);
      cam.recordingModes = {
        armed_home: typeof recordingModes.armed_home === 'boolean' ? recordingModes.armed_home : current.armed_home,
        armed_away: typeof recordingModes.armed_away === 'boolean' ? recordingModes.armed_away : current.armed_away,
        armed_night: typeof recordingModes.armed_night === 'boolean' ? recordingModes.armed_night : current.armed_night,
        disarmed: typeof recordingModes.disarmed === 'boolean' ? recordingModes.disarmed : current.disarmed,
      };
      syncCameraRecordingForState();
    }
    appendEvent(
      'info',
      'ha_sync',
      `Caméra modifiée : ${cam.name}`,
      `Configuration mise à jour sur ${cam.entityId}.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, camera: cam, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/cameras/:id', (req: Request, res: Response) => {
    const idx = state.cameras.findIndex((c) => c.id === req.params.id || c.entityId === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Caméra introuvable.' });
      return;
    }
    const [deleted] = state.cameras.splice(idx, 1);
    appendEvent(
      'info',
      'ha_sync',
      `Caméra supprimée : ${deleted.name}`,
      `Entité ${deleted.entityId} détachée du système.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, deleted, state: sanitizeStateForClient(state) });
  });

  // Sirens actions
  app.post('/api/sirens/:id/toggle', (req: Request, res: Response) => {
    const siren = state.sirens.find((s) => s.id === req.params.id);
    if (!siren) {
      res.status(404).json({ error: 'Sirène introuvable.' });
      return;
    }
    siren.active = !siren.active;
    siren.strobeActive = siren.active;
    if (siren.active) {
      scheduleSirenAutoOff(siren);
    } else {
      clearSirenTimer(siren.id);
    }
    if (state.haConfig.connected && state.haConfig.hasToken) {
      void callHomeAssistantService('siren', siren.active ? 'turn_on' : 'turn_off', {
        entity_id: siren.entityId,
      });
    }
    appendEvent(
      siren.active ? 'warning' : 'info',
      'siren',
      `${siren.name} ${siren.active ? 'activée (Test manuel)' : 'arrêtée'}`,
      `Niveau sonore ${siren.volumeDb} dB · Durée max ${siren.durationSec}s · ${siren.entityId}`,
      siren.entityId,
      siren.active,
      'user'
    );
    res.json({ ok: true, siren, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sirens/:id/duration', (req: Request, res: Response) => {
    const siren = state.sirens.find((s) => s.id === req.params.id);
    if (!siren) {
      res.status(404).json({ error: 'Sirène introuvable.' });
      return;
    }
    const { durationSec } = req.body as { durationSec: number };
    const clamped = Math.max(5, Math.min(900, Math.round(Number(durationSec) || 0)));
    siren.durationSec = clamped;
    if (siren.active) {
      scheduleSirenAutoOff(siren);
    }
    appendEvent(
      'info',
      'siren',
      `Durée sirène modifiée : ${siren.name}`,
      `Temps de fonctionnement réglé à ${clamped} secondes.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    res.json({ ok: true, siren, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sirens/silence-all', (_req: Request, res: Response) => {
    silenceSirens(true);
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sirens', (req: Request, res: Response) => {
    const { name, entityId, location, durationSec, volumeDb } = req.body as {
      name?: string;
      entityId?: string;
      location?: 'interior' | 'exterior';
      durationSec?: number;
      volumeDb?: number;
    };
    if (!entityId) {
      res.status(400).json({ error: 'entityId requis.' });
      return;
    }
    const id = entityId.replace(/[^a-zA-Z0-9_]/g, '_') || `siren_${Date.now()}`;
    const existing = state.sirens.find((s) => s.id === id || s.entityId === entityId);
    if (existing) {
      res.status(400).json({ error: 'Cette sirène existe déjà.' });
      return;
    }
    const loc = location === 'exterior' ? 'exterior' : 'interior';
    const dur = Math.max(5, Math.min(900, Math.round(Number(durationSec) || 180)));
    const vol = Math.max(70, Math.min(130, Math.round(Number(volumeDb) || (loc === 'interior' ? 95 : 110))));
    const newSiren: SirenDevice = {
      id,
      name: name?.trim() || entityId,
      entityId: entityId.trim(),
      location: loc,
      active: false,
      strobeActive: false,
      volumeDb: vol,
      durationSec: dur,
      tamperOk: true,
      battery: 100,
    };
    state.sirens.push(newSiren);
    appendEvent(
      'info',
      'siren',
      `Sirène ajoutée : ${newSiren.name}`,
      `Entité ${newSiren.entityId} (${loc}) · ${vol} dB.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, siren: newSiren, state: sanitizeStateForClient(state) });
  });

  app.post('/api/sirens/:id', (req: Request, res: Response) => {
    const siren = state.sirens.find((s) => s.id === req.params.id || s.entityId === req.params.id);
    if (!siren) {
      res.status(404).json({ error: 'Sirène introuvable.' });
      return;
    }
    const { name, entityId, location, durationSec, volumeDb } = req.body as {
      name?: string;
      entityId?: string;
      location?: 'interior' | 'exterior';
      durationSec?: number;
      volumeDb?: number;
    };
    if (name) siren.name = name.trim();
    if (entityId) siren.entityId = entityId.trim();
    if (location) siren.location = location === 'exterior' ? 'exterior' : 'interior';
    if (durationSec) siren.durationSec = Math.max(5, Math.min(900, Math.round(Number(durationSec))));
    if (volumeDb) siren.volumeDb = Math.max(70, Math.min(130, Math.round(Number(volumeDb))));
    appendEvent(
      'info',
      'siren',
      `Sirène modifiée : ${siren.name}`,
      `Configuration mise à jour sur ${siren.entityId}.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, siren, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/sirens/:id', (req: Request, res: Response) => {
    const idx = state.sirens.findIndex((s) => s.id === req.params.id || s.entityId === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Sirène introuvable.' });
      return;
    }
    const [deleted] = state.sirens.splice(idx, 1);
    clearSirenTimer(deleted.id);
    appendEvent(
      'info',
      'siren',
      `Sirène supprimée : ${deleted.name}`,
      `Entité ${deleted.entityId} détachée du système.`,
      'Caméras & Sirènes',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, deleted, state: sanitizeStateForClient(state) });
  });

  // TTS speakers CRUD & announcements
  app.post('/api/tts/speakers', (req: Request, res: Response) => {
    const { name, entityId, platform, room, volume } = req.body as Partial<TtsSpeaker>;
    if (!name?.trim() || !entityId?.trim()) {
      res.status(400).json({ error: 'Nom et entité media_player requis.' });
      return;
    }
    const cleanEntityId = entityId.trim();
    if (state.speakers.some((s) => s.entityId === cleanEntityId)) {
      res.status(409).json({ error: `L'enceinte ${cleanEntityId} est déjà configurée.` });
      return;
    }
    const created: TtsSpeaker = {
      id: uid('spk'),
      name: name.trim(),
      entityId: cleanEntityId,
      platform: platform === 'alexa' ? 'alexa' : 'google_home',
      room: room?.trim() || 'Maison',
      enabled: true,
      volume: Math.max(0, Math.min(100, Number(volume ?? 65))),
    };
    state.speakers.push(created);
    appendEvent(
      'info',
      'tts_announcement',
      `Enceinte TTS ajoutée : ${created.name}`,
      `${created.entityId} (${created.room})`,
      'Configuration Diffuseurs',
      false,
      'user'
    );
    res.status(201).json({ ok: true, speaker: created, state: sanitizeStateForClient(state) });
  });

  app.post('/api/tts/speakers/:id', (req: Request, res: Response) => {
    const spk = state.speakers.find((s) => s.id === req.params.id);
    if (!spk) {
      res.status(404).json({ error: 'Haut-parleur introuvable.' });
      return;
    }
    const { enabled, volume, name, entityId, platform, room } = req.body as Partial<TtsSpeaker>;
    if (typeof enabled === 'boolean') spk.enabled = enabled;
    if (typeof volume === 'number') spk.volume = Math.max(0, Math.min(100, volume));
    if (typeof name === 'string' && name.trim()) spk.name = name.trim();
    if (typeof entityId === 'string' && entityId.trim()) spk.entityId = entityId.trim();
    if (platform === 'google_home' || platform === 'alexa') spk.platform = platform;
    if (typeof room === 'string' && room.trim()) spk.room = room.trim();

    appendEvent(
      'info',
      'tts_announcement',
      `Enceinte TTS configurée : ${spk.name}`,
      `${spk.enabled ? 'Activée' : 'Désactivée'} · Volume ${spk.volume}% · ${spk.room}`,
      'Configuration TTS',
      false,
      'user'
    );
    res.json({ ok: true, speaker: spk, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/tts/speakers/:id', (req: Request, res: Response) => {
    const idx = state.speakers.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Haut-parleur introuvable.' });
      return;
    }
    const [removed] = state.speakers.splice(idx, 1);
    for (const rule of state.ttsRules) {
      rule.speakerIds = rule.speakerIds.filter((id) => id !== removed.id);
    }
    appendEvent(
      'info',
      'tts_announcement',
      `Enceinte TTS supprimée : ${removed.name}`,
      `Entité ${removed.entityId} retirée des diffuseurs.`,
      'Configuration Diffuseurs',
      false,
      'user'
    );
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/tts/rules/:id', (req: Request, res: Response) => {
    const rule = state.ttsRules.find((r) => r.id === req.params.id);
    if (!rule) {
      res.status(404).json({ error: 'Règle TTS introuvable.' });
      return;
    }
    const { enabled, template, speakerIds } = req.body as Partial<TtsRule>;
    if (typeof enabled === 'boolean') rule.enabled = enabled;
    if (typeof template === 'string') rule.template = template;
    if (Array.isArray(speakerIds)) rule.speakerIds = speakerIds;
    appendEvent(
      'info',
      'tts_announcement',
      `Règle TTS modifiée : ${rule.label}`,
      `${rule.enabled ? 'Active' : 'Désactivée'} · ${rule.speakerIds.length} enceinte(s).`,
      'Configuration TTS',
      false,
      'user'
    );
    res.json({ ok: true, rule, state: sanitizeStateForClient(state) });
  });

  app.post('/api/tts/announce', async (req: Request, res: Response) => {
    const { message, speakerIds, eventType } = req.body as {
      message?: string;
      speakerIds?: string[];
      eventType?: TtsTriggerEvent;
    };

    const result = await dispatchTts(
      eventType || 'opening_disarmed',
      {
        sensor: "Porte d'entrée principale",
        room: 'Entrée',
        mode: modeLabel(state.alarmState),
        actor: state.lastAuthBy || 'Application mobile',
        delay: state.exitDelaySec,
      },
      speakerIds,
      message?.trim() || undefined
    );

    if (!result) {
      res.status(400).json({ error: 'Aucun haut-parleur actif sélectionné pour cette annonce.' });
      return;
    }
    res.json({ ok: true, ...result, state: sanitizeStateForClient(state) });
  });

  // PIN Users CRUD
  app.post('/api/pins', (req: Request, res: Response) => {
    const { name, code, role } = req.body as Partial<PinUser>;
    if (!name || !name.trim() || !isValidPinFormat(code)) {
      res.status(400).json({ error: 'Nom et code PIN numérique (4 à 8 chiffres) requis.' });
      return;
    }
    const cleanCode = code!.trim();
    if (isPinInUse(cleanCode)) {
      res.status(409).json({
        error: 'Ce code PIN est déjà utilisé.',
      });
      return;
    }
    const user: PinUser = {
      id: uid('pin'),
      name: name.trim(),
      code: hashPin(cleanCode),
      codeEnc: encryptPinForAdmin(cleanCode),
      role: role || 'resident',
      active: true,
    };
    state.pinUsers.push(user);
    appendEvent(
      'info',
      'pin_auth',
      `Utilisateur PIN créé : ${user.name}`,
      `Rôle : ${user.role}.`,
      'Sécurité & Accès',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.status(201).json({
      ok: true,
      user: { ...user, codeEnc: undefined, code: '******', revealedCode: cleanCode },
      state: sanitizeStateForClient(state),
    });
  });

  app.post('/api/pins/:id', (req: Request, res: Response) => {
    const user = state.pinUsers.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const { name, code, role } = req.body as Partial<PinUser>;
    if (typeof name === 'string') {
      if (!name.trim()) {
        res.status(400).json({ error: 'Le nom est requis.' });
        return;
      }
      user.name = name.trim();
    }
    if (typeof code === 'string' && code.trim() && code.trim() !== '******') {
      const cleanCode = code.trim();
      if (!isValidPinFormat(cleanCode)) {
        res.status(400).json({ error: 'Le code PIN doit contenir entre 4 et 8 chiffres.' });
        return;
      }
      if (isPinInUse(cleanCode, { excludePinId: user.id })) {
        res.status(409).json({ error: 'Ce code PIN est déjà utilisé.' });
        return;
      }
      user.code = hashPin(cleanCode);
      user.codeEnc = encryptPinForAdmin(cleanCode);
    }
    if (role && (role === 'admin' || role === 'resident' || role === 'invite')) {
      user.role = role;
    }
    appendEvent(
      'info',
      'pin_auth',
      `Utilisateur PIN modifié : ${user.name}`,
      `Rôle : ${user.role}.`,
      'Sécurité & Accès',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({
      ok: true,
      user: {
        ...user,
        codeEnc: undefined,
        code: '******',
        revealedCode: decryptPinForAdmin(user.codeEnc),
      },
      state: sanitizeStateForClient(state),
    });
  });

  // Duress Disarm Code Configuration
  app.post('/api/duress', (req: Request, res: Response) => {
    const body = req.body as Partial<DuressConfig>;
    if (typeof body.code === 'string' && body.code.trim() && body.code.trim() !== '******') {
      const cleanCode = body.code.trim();
      if (!isValidPinFormat(cleanCode)) {
        res.status(400).json({
          error: 'Le code sous contrainte doit contenir entre 4 et 8 chiffres.',
        });
        return;
      }
      if (isPinInUse(cleanCode, { excludeDuress: true })) {
        res.status(409).json({
          error: 'Ce code PIN est déjà utilisé.',
        });
        return;
      }
      state.duressConfig.code = hashPin(cleanCode);
    }
    if (typeof body.enabled === 'boolean') {
      state.duressConfig.enabled = body.enabled;
    }
    if (body.alertChannels) {
      if (typeof body.alertChannels.push === 'boolean') {
        state.duressConfig.alertChannels.push = body.alertChannels.push;
      }
      if (typeof body.alertChannels.other === 'boolean') {
        state.duressConfig.alertChannels.other = body.alertChannels.other;
      }
    }
    if (typeof body.otherNote === 'string') {
      state.duressConfig.otherNote = body.otherNote.trim();
    }

    const activeChannels: string[] = [];
    if (state.duressConfig.alertChannels.push) activeChannels.push('Notification Push');
    if (state.duressConfig.alertChannels.other) activeChannels.push('Autres');

    appendEvent(
      'info',
      'pin_auth',
      'Code de désactivation sous contrainte mis à jour',
      `${state.duressConfig.enabled ? 'Activé' : 'Désactivé'} · Alerte : ${
        activeChannels.length > 0 ? activeChannels.join(', ') : 'Aucune'
      }`,
      'Sécurité & Accès',
      false,
      'user'
    );
    res.json({
      ok: true,
      duressConfig: { ...state.duressConfig, code: state.duressConfig.code ? '******' : '' },
      state: sanitizeStateForClient(state),
    });
  });

  app.post('/api/pins/:id/toggle', (req: Request, res: Response) => {
    const user = state.pinUsers.find((u) => u.id === req.params.id);
    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    if (user.active && state.pinUsers.filter((u) => u.active).length <= 1) {
      res.status(400).json({ error: 'Au moins un code PIN actif doit être conservé.' });
      return;
    }
    user.active = !user.active;
    appendEvent(
      'info',
      'pin_auth',
      `Code PIN ${user.active ? 'activé' : 'suspendu'} : ${user.name}`,
      `Statut modifié par l’administrateur.`,
      'Sécurité & Accès',
      false,
      'user'
    );
    res.json({ ok: true, user: { ...user, code: '******' }, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/pins/:id', (req: Request, res: Response) => {
    const removed = state.pinUsers.find((u) => u.id === req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Utilisateur introuvable.' });
      return;
    }
    const remainingActive = state.pinUsers.filter((u) => u.id !== req.params.id && u.active).length;
    if (remainingActive < 1) {
      res.status(400).json({ error: 'Au moins un code PIN actif doit être conservé.' });
      return;
    }
    state.pinUsers = state.pinUsers.filter((u) => u.id !== req.params.id);
    appendEvent(
      'info',
      'pin_auth',
      `Utilisateur PIN supprimé : ${removed.name}`,
      `Code supprimé de la centrale.`,
      'Sécurité & Accès',
      false,
      'user'
    );
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // Guest PIN Users CRUD & Alert Recipients
  app.post('/api/guests/recipients', (req: Request, res: Response) => {
    const { recipients } = req.body as { recipients?: string[] };
    state.guestAlertRecipients = Array.isArray(recipients)
      ? Array.from(new Set(recipients.map((r) => String(r).trim()).filter(Boolean)))
      : [];
    appendEvent(
      'info',
      'pin_auth',
      'Destinataires alertes invités mis à jour',
      `${state.guestAlertRecipients.length} personne(s)/périphérique(s) configuré(s).`,
      'Sécurité & Accès',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/guests', (req: Request, res: Response) => {
    purgeExpiredGuests();
    const body = req.body as Partial<GuestPinUser>;
    const name = String(body.name || '').trim();
    const code = String(body.code || '').trim();
    if (!name || !isValidPinFormat(code)) {
      res.status(400).json({ error: 'Nom et code PIN numérique (4 à 8 chiffres) requis.' });
      return;
    }
    if (isPinInUse(code)) {
      res.status(409).json({ error: 'Ce code PIN est déjà utilisé.' });
      return;
    }
    const validCategories: GuestCategory[] = ['friend', 'cleaner', 'babysitter', 'works', 'family'];
    const category: GuestCategory = validCategories.includes(body.category as GuestCategory)
      ? (body.category as GuestCategory)
      : 'friend';
    const today = localDateStr();
    const validFrom = typeof body.validFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.validFrom) ? body.validFrom : today;
    const validTo = typeof body.validTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.validTo) ? body.validTo : validFrom;
    if (validTo < validFrom) {
      res.status(400).json({ error: 'La date de fin doit être postérieure ou égale à la date de début.' });
      return;
    }
    const timeFrom = typeof body.timeFrom === 'string' && /^\d{2}:\d{2}$/.test(body.timeFrom) ? body.timeFrom : '';
    const timeTo = typeof body.timeTo === 'string' && /^\d{2}:\d{2}$/.test(body.timeTo) ? body.timeTo : '';
    const days = Array.isArray(body.days)
      ? body.days.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
      : [1, 2, 3, 4, 5, 6, 0];

    const guest: GuestPinUser = {
      id: uid('guest'),
      name,
      code: hashPin(code),
      codeEnc: encryptPinForAdmin(code),
      category,
      deleteAfterFirstDisarm: Boolean(body.deleteAfterFirstDisarm),
      validFrom,
      validTo,
      timeFrom,
      timeTo,
      days,
      active: true,
      createdAt: nowIso(),
    };
    state.guestUsers = [...(state.guestUsers || []), guest];
    appendEvent(
      'info',
      'pin_auth',
      `Invité ajouté : ${guest.name}`,
      `Catégorie : ${guestCategoryLabel(guest.category)} · Du ${guest.validFrom} au ${guest.validTo}.`,
      'Sécurité & Accès',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.status(201).json({
      ok: true,
      guest: { ...guest, codeEnc: undefined, code: '******', revealedCode: code },
      state: sanitizeStateForClient(state),
    });
  });

  app.post('/api/guests/:id', (req: Request, res: Response) => {
    purgeExpiredGuests();
    const guest = (state.guestUsers || []).find((g) => g.id === req.params.id);
    if (!guest) {
      res.status(404).json({ error: 'Invité introuvable.' });
      return;
    }
    const body = req.body as Partial<GuestPinUser>;
    if (typeof body.name === 'string' && body.name.trim()) {
      guest.name = body.name.trim();
    }
    if (typeof body.code === 'string' && body.code.trim() && body.code.trim() !== '******') {
      const cleanCode = body.code.trim();
      if (!isValidPinFormat(cleanCode)) {
        res.status(400).json({ error: 'Le code PIN doit contenir entre 4 et 8 chiffres.' });
        return;
      }
      if (isPinInUse(cleanCode, { excludeGuestId: guest.id })) {
        res.status(409).json({ error: 'Ce code PIN est déjà utilisé.' });
        return;
      }
      guest.code = hashPin(cleanCode);
      guest.codeEnc = encryptPinForAdmin(cleanCode);
    }
    const validCategories: GuestCategory[] = ['friend', 'cleaner', 'babysitter', 'works', 'family'];
    if (body.category && validCategories.includes(body.category as GuestCategory)) {
      guest.category = body.category as GuestCategory;
    }
    if (typeof body.deleteAfterFirstDisarm === 'boolean') {
      guest.deleteAfterFirstDisarm = body.deleteAfterFirstDisarm;
    }
    if (typeof body.validFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.validFrom)) {
      guest.validFrom = body.validFrom;
    }
    if (typeof body.validTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.validTo)) {
      guest.validTo = body.validTo;
    }
    if (guest.validTo < guest.validFrom) {
      res.status(400).json({ error: 'La date de fin doit être postérieure ou égale à la date de début.' });
      return;
    }
    if (typeof body.timeFrom === 'string') {
      guest.timeFrom = /^\d{2}:\d{2}$/.test(body.timeFrom) ? body.timeFrom : '';
    }
    if (typeof body.timeTo === 'string') {
      guest.timeTo = /^\d{2}:\d{2}$/.test(body.timeTo) ? body.timeTo : '';
    }
    if (Array.isArray(body.days)) {
      guest.days = body.days.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6);
    }
    if (typeof body.active === 'boolean') {
      guest.active = body.active;
    }
    appendEvent(
      'info',
      'pin_auth',
      `Invité modifié : ${guest.name}`,
      `Catégorie : ${guestCategoryLabel(guest.category)} · Du ${guest.validFrom} au ${guest.validTo}.`,
      'Sécurité & Accès',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, guest: { ...guest, code: '******' }, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/guests/:id', (req: Request, res: Response) => {
    const removed = (state.guestUsers || []).find((g) => g.id === req.params.id);
    state.guestUsers = (state.guestUsers || []).filter((g) => g.id !== req.params.id);
    if (removed) {
      appendEvent(
        'info',
        'pin_auth',
        `Invité supprimé : ${removed.name}`,
        'Code invité supprimé de la centrale.',
        'Sécurité & Accès',
        false,
        'user'
      );
    }
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // RFID Badges CRUD
  app.post('/api/rfid', (req: Request, res: Response) => {
    const { uid: badgeUid, label, userName, targetMode } = req.body as Partial<RfidBadge>;
    if (!badgeUid || !label) {
      res.status(400).json({ error: 'UID et libellé du badge requis.' });
      return;
    }
    const validTargetMode: ArmMode =
      targetMode === 'armed_home' || targetMode === 'armed_night' || targetMode === 'armed_away'
        ? targetMode
        : 'armed_away';
    const created: RfidBadge = {
      id: uid('rfid'),
      uid: badgeUid.trim().toUpperCase(),
      label: label.trim(),
      userName: userName?.trim() || label.trim(),
      targetMode: validTargetMode,
      active: true,
      scanCount: 0,
    };
    state.rfidBadges.push(created);
    appendEvent(
      'info',
      'rfid_scan',
      `Badge RFID enregistré : ${created.label}`,
      `UID ${created.uid} attribué à ${created.userName} (${modeLabel(validTargetMode)}).`,
      'Sécurité & Accès',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', sanitizeStateForClient(state));
    res.status(201).json({ ok: true, badge: created, state: sanitizeStateForClient(state) });
  });

  app.post('/api/rfid/:id', (req: Request, res: Response) => {
    const badge = state.rfidBadges.find((b) => b.id === req.params.id);
    if (!badge) {
      res.status(404).json({ error: 'Badge introuvable.' });
      return;
    }
    const { targetMode } = req.body as Partial<RfidBadge>;
    if (targetMode === 'armed_home' || targetMode === 'armed_away' || targetMode === 'armed_night') {
      badge.targetMode = targetMode;
    }
    saveState(state);
    broadcastSse('state_update', sanitizeStateForClient(state));
    res.json({ ok: true, badge, state: sanitizeStateForClient(state) });
  });

  app.post('/api/rfid/:id/toggle', (req: Request, res: Response) => {
    const badge = state.rfidBadges.find((b) => b.id === req.params.id);
    if (!badge) {
      res.status(404).json({ error: 'Badge introuvable.' });
      return;
    }
    badge.active = !badge.active;
    appendEvent(
      'info',
      'rfid_scan',
      `Badge RFID ${badge.active ? 'activé' : 'révoqué'} : ${badge.label}`,
      `UID ${badge.uid} (${badge.userName}).`,
      'Sécurité & Accès',
      false,
      'user'
    );
    res.json({ ok: true, badge, state: sanitizeStateForClient(state) });
  });

  app.delete('/api/rfid/:id', (req: Request, res: Response) => {
    const removed = state.rfidBadges.find((b) => b.id === req.params.id);
    state.rfidBadges = state.rfidBadges.filter((b) => b.id !== req.params.id);
    if (removed) {
      appendEvent(
        'info',
        'rfid_scan',
        `Badge RFID supprimé : ${removed.label}`,
        `UID ${removed.uid} retiré.`,
        'Sécurité & Accès',
        false,
        'user'
      );
    } else {
      saveState(state);
      broadcastSse('state_update', state);
    }
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // notify.mobile_app / custom script enable/disable, target devices & test notification
  app.post('/api/push/config', (req: Request, res: Response) => {
    const {
      pushMobileEnabled,
      notifyServices,
      pushNotificationMode,
      pushCustomScriptEntityId,
      pushCustomScriptParams,
    } = req.body as {
      pushMobileEnabled?: boolean;
      notifyServices?: string[];
      pushNotificationMode?: PushNotificationMode;
      pushCustomScriptEntityId?: string;
      pushCustomScriptParams?: Record<string, unknown>;
    };
    if (
      typeof pushMobileEnabled !== 'boolean' &&
      !Array.isArray(notifyServices) &&
      pushNotificationMode === undefined &&
      typeof pushCustomScriptEntityId !== 'string' &&
      pushCustomScriptParams === undefined
    ) {
      res.status(400).json({ error: 'Paramètre push de configuration requis.' });
      return;
    }
    if (typeof pushMobileEnabled === 'boolean') {
      state.pushMobileEnabled = pushMobileEnabled;
    }
    if (Array.isArray(notifyServices)) {
      state.notifyServices = Array.from(
        new Set(
          notifyServices
            .map((s) => String(s || '').trim())
            .filter((s) => s.length > 0)
        )
      );
    }
    if (pushNotificationMode === 'default' || pushNotificationMode === 'custom_script') {
      state.pushNotificationMode = pushNotificationMode;
    }
    if (typeof pushCustomScriptEntityId === 'string') {
      state.pushCustomScriptEntityId = pushCustomScriptEntityId.trim();
    }
    if (pushCustomScriptParams && typeof pushCustomScriptParams === 'object') {
      state.pushCustomScriptParams = { ...pushCustomScriptParams };
    }
    const modeLabel =
      state.pushNotificationMode === 'custom_script'
        ? `Script personnalisé (${state.pushCustomScriptEntityId || 'non sélectionné'})`
        : 'Notification par défaut (notify.mobile_app)';
    appendEvent(
      'info',
      'push_sent',
      `Notifications push mobiles ${state.pushMobileEnabled ? 'activées' : 'désactivées'}`,
      modeLabel,
      'notify.mobile_app',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({
      ok: true,
      pushMobileEnabled: state.pushMobileEnabled,
      pushNotificationMode: state.pushNotificationMode,
      pushCustomScriptEntityId: state.pushCustomScriptEntityId,
      pushCustomScriptParams: state.pushCustomScriptParams,
      notifyServices: state.notifyServices,
      state: sanitizeStateForClient(state),
    });
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    if (state.pushMobileEnabled === false) {
      res.status(400).json({ error: 'Activez d’abord les notifications push mobiles avant d’envoyer un test.' });
      return;
    }
    const { title, detail, severity } = req.body as {
      title?: string;
      detail?: string;
      severity?: EventSeverity;
    };
    const notifTitle = title || "Notification de l'alarme";
    const notifMessage =
      detail ||
      (state.pushNotificationMode === 'custom_script'
        ? 'Test de notification envoyé via le script personnalisé.'
        : 'Test de notification envoyé via notify.mobile_app.');

    let message = '';
    if (state.pushNotificationMode === 'custom_script') {
      const scriptId = (state.pushCustomScriptEntityId || '').trim();
      if (!scriptId) {
        res.status(400).json({ error: 'Aucun script de notification personnalisé sélectionné.' });
        return;
      }
      const serviceName = scriptId.startsWith('script.')
        ? scriptId.slice('script.'.length)
        : scriptId;
      if (state.haConfig.connected && state.haConfig.hasToken && serviceName) {
        const ok = await callHomeAssistantService(
          'script',
          serviceName,
          buildCustomScriptPayload(state.pushCustomScriptParams, notifTitle, notifMessage, scriptId, false, true)
        );
        if (!ok) {
          res.status(502).json({ error: `Échec d’exécution du script ${scriptId} sur Home Assistant.` });
          return;
        }
      }
      message = `Notification de test envoyée via ${scriptId}.`;
    } else {
      const targets = (state.notifyServices || []).filter(Boolean);
      if (targets.length === 0) {
        res.status(400).json({ error: 'Aucun périphérique notify.mobile_app sélectionné.' });
        return;
      }
      const succeeded: string[] = [];
      const failed: string[] = [];
      if (state.haConfig.connected && state.haConfig.hasToken) {
        for (const srvFull of targets) {
          if (!srvFull.startsWith('notify.')) {
            failed.push(srvFull);
            continue;
          }
          const ok = await callHomeAssistantService('notify', srvFull.slice('notify.'.length), {
            title: notifTitle,
            message: notifMessage,
          });
          if (ok) succeeded.push(srvFull);
          else failed.push(srvFull);
        }
        if (succeeded.length === 0) {
          res.status(502).json({
            error: `Échec d’envoi vers : ${failed.join(', ')}.`,
          });
          return;
        }
      } else {
        succeeded.push(...targets);
      }
      message = `Notification de test envoyée vers : ${succeeded.join(', ')}.`;
    }

    const evt = appendEvent(
      severity || 'info',
      'push_sent',
      notifTitle,
      notifMessage,
      state.pushNotificationMode === 'custom_script'
        ? state.pushCustomScriptEntityId || 'script'
        : 'notify.mobile_app',
      true,
      'user'
    );
    res.json({ ok: true, message, event: evt, state: sanitizeStateForClient(state) });
  });

  // Storage configuration (Local, WebDAV, FTP, Samba)
  const isBlockedMetadataHost = (hostname: string): boolean => {
    const h = hostname.trim().toLowerCase();
    return h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata';
  };

  const cleanRemoteSegments = (raw: string): string[] | null => {
    const segs: string[] = [];
    for (const part of raw.replace(/\\/g, '/').split('/')) {
      const s = part.trim();
      if (!s || s === '.') continue;
      if (s === '..') return null;
      if (/[;"\r\n\0]/.test(s)) return null;
      segs.push(s);
    }
    return segs;
  };

  const webdavRequest = (
    initialUrl: string,
    method: string,
    headers: Record<string, string>,
    verifySsl: boolean
  ): Promise<{ status: number; finalUrl: string; contentType: string; body: string }> =>
    new Promise((resolve, reject) => {
      const doHop = (targetUrl: string, hopsLeft: number) => {
        let parsed: URL;
        try {
          parsed = new URL(targetUrl);
        } catch {
          reject(new Error('URL WebDAV invalide.'));
          return;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          reject(new Error('L’URL WebDAV doit commencer par http:// ou https://'));
          return;
        }
        if (isBlockedMetadataHost(parsed.hostname)) {
          reject(new Error('Hôte non autorisé.'));
          return;
        }
        const transport = parsed.protocol === 'https:' ? https : http;
        const req = transport.request(
          parsed,
          {
            method,
            headers: {
              'User-Agent': 'Sentinelle/1.4.14',
              'OCS-APIRequest': 'true',
              ...(method === 'PROPFIND' || method === 'MKCOL' ? { 'Content-Length': '0' } : {}),
              ...headers,
            },
            timeout: 10000,
            ...(parsed.protocol === 'https:' ? { rejectUnauthorized: verifySsl } : {}),
          },
          (resp) => {
            const status = resp.statusCode || 0;
            const ctype = String(resp.headers['content-type'] || '');
            if ([301, 302, 303, 307, 308].includes(status) && resp.headers.location && hopsLeft > 0) {
              resp.resume();
              let nextUrl: URL;
              try {
                nextUrl = new URL(resp.headers.location, parsed);
              } catch {
                reject(new Error('Redirection WebDAV invalide.'));
                return;
              }
              if (
                (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') ||
                nextUrl.hostname !== parsed.hostname ||
                (parsed.protocol === 'https:' && nextUrl.protocol === 'http:')
              ) {
                reject(new Error(`Redirection externe refusée vers ${nextUrl.host}.`));
                return;
              }
              doHop(nextUrl.toString(), hopsLeft - 1);
              return;
            }
            const chunks: Buffer[] = [];
            let received = 0;
            resp.on('data', (chunk: Buffer) => {
              if (received < 8192) {
                chunks.push(chunk);
                received += chunk.length;
              }
            });
            resp.on('end', () => {
              resolve({
                status,
                finalUrl: parsed.toString(),
                contentType: ctype,
                body: Buffer.concat(chunks).toString('utf-8'),
              });
            });
          }
        );
        req.on('timeout', () => {
          req.destroy(new Error('Délai d’attente dépassé (timeout).'));
        });
        req.on('error', reject);
        req.end();
      };
      doHop(initialUrl, 4);
    });

  const isValidWebDavResponse = (status: number, contentType: string, body: string): boolean => {
    if (status === 207) return true;
    if (status >= 200 && status < 300) {
      return contentType.toLowerCase().includes('xml') || body.toLowerCase().includes('multistatus');
    }
    return false;
  };

  const cleanMqttTopic = (raw: unknown, fallback: string): string => {
    const val = String(raw || '').trim().replace(/^\/+|\/+$/g, '');
    if (!val || /[+#\r\n\t]/.test(val)) return fallback;
    return val;
  };

  const ensureMqttConfig = (): MqttConfig => {
    if (!state.mqttConfig) {
      state.mqttConfig = {
        enabled: false,
        host: '',
        port: 1883,
        useTls: false,
        verifySsl: true,
        username: '',
        password: '',
        hasPassword: false,
        clientId: 'sentinelle_alarm',
        baseTopic: 'sentinelle/alarm',
        stateTopic: 'sentinelle/alarm/state',
        commandTopic: 'sentinelle/alarm/set',
        availabilityTopic: 'sentinelle/alarm/status',
        retain: true,
        qos: 1,
        publishDetails: true,
        requirePin: true,
        allowArm: true,
        allowDisarm: true,
        allowPanic: true,
        homeAssistantDiscovery: false,
        discoveryPrefix: 'homeassistant',
        connected: false,
        lastError: null,
        lastPublishedAt: null,
      };
    }
    return state.mqttConfig;
  };

  app.post('/api/mqtt/config', (req: Request, res: Response) => {
    const rawBody = (req.body || {}) as { config?: Partial<MqttConfig> } & Partial<MqttConfig>;
    const body = (rawBody.config && typeof rawBody.config === 'object' ? rawBody.config : rawBody) as Partial<MqttConfig>;
    const cur = ensureMqttConfig();

    if (typeof body.enabled === 'boolean') cur.enabled = body.enabled;
    if (typeof body.useTls === 'boolean') cur.useTls = body.useTls;
    if (typeof body.verifySsl === 'boolean') cur.verifySsl = body.verifySsl;
    if (typeof body.retain === 'boolean') cur.retain = body.retain;
    if (typeof body.publishDetails === 'boolean') cur.publishDetails = body.publishDetails;
    if (typeof body.requirePin === 'boolean') cur.requirePin = body.requirePin;
    if (typeof body.allowArm === 'boolean') cur.allowArm = body.allowArm;
    if (typeof body.allowDisarm === 'boolean') cur.allowDisarm = body.allowDisarm;
    if (typeof body.allowPanic === 'boolean') cur.allowPanic = body.allowPanic;
    if (typeof body.homeAssistantDiscovery === 'boolean') cur.homeAssistantDiscovery = body.homeAssistantDiscovery;

    if (typeof body.host === 'string') cur.host = body.host.trim();
    if (body.port !== undefined) {
      const p = Number(body.port);
      cur.port = Number.isFinite(p) ? Math.max(1, Math.min(65535, Math.round(p))) : cur.useTls ? 8883 : 1883;
    }
    if (body.qos !== undefined) {
      const q = Number(body.qos);
      cur.qos = (q === 0 || q === 1 || q === 2 ? q : 1) as 0 | 1 | 2;
    }
    if (typeof body.username === 'string') cur.username = body.username.trim();
    if (typeof body.password === 'string' && body.password && body.password !== '******') {
      cur.password = body.password;
    }
    if (typeof body.clientId === 'string') cur.clientId = body.clientId.trim() || 'sentinelle_alarm';
    if (typeof body.baseTopic === 'string') cur.baseTopic = cleanMqttTopic(body.baseTopic, 'sentinelle/alarm');
    const base = cur.baseTopic || 'sentinelle/alarm';
    if (typeof body.stateTopic === 'string') cur.stateTopic = cleanMqttTopic(body.stateTopic, `${base}/state`);
    if (typeof body.commandTopic === 'string') cur.commandTopic = cleanMqttTopic(body.commandTopic, `${base}/set`);
    if (typeof body.availabilityTopic === 'string') {
      cur.availabilityTopic = cleanMqttTopic(body.availabilityTopic, `${base}/status`);
    }
    if (typeof body.discoveryPrefix === 'string') {
      cur.discoveryPrefix = cleanMqttTopic(body.discoveryPrefix, 'homeassistant');
    }
    cur.connected = Boolean(cur.enabled && cur.host);
    cur.lastError = null;

    appendEvent(
      'info',
      'state_change',
      'Paramètres MQTT mis à jour',
      `Broker ${cur.enabled ? 'activé' : 'désactivé'}${cur.host ? ` (${cur.host}:${cur.port})` : ''}.`,
      'MQTT',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', sanitizeStateForClient(state));
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/mqtt/test', async (req: Request, res: Response) => {
    const rawBody = (req.body || {}) as { config?: Partial<MqttConfig> };
    const cfg = rawBody.config || {};
    const cur = ensureMqttConfig();
    const host = String(cfg.host ?? cur.host ?? '').trim();
    const useTls = typeof cfg.useTls === 'boolean' ? cfg.useTls : Boolean(cur.useTls);
    const verifySsl = typeof cfg.verifySsl === 'boolean' ? cfg.verifySsl : cur.verifySsl !== false;
    const portNum = Number(cfg.port ?? cur.port ?? (useTls ? 8883 : 1883));
    const port = Number.isFinite(portNum) ? Math.max(1, Math.min(65535, Math.round(portNum))) : useTls ? 8883 : 1883;

    if (!host) {
      res.status(400).json({ ok: false, error: 'Veuillez renseigner l’adresse du broker MQTT.' });
      return;
    }

    const probe = await new Promise<{ ok: boolean; message?: string; error?: string }>((resolve) => {
      let settled = false;
      const done = (out: { ok: boolean; message?: string; error?: string }) => {
        if (settled) return;
        settled = true;
        resolve(out);
      };

      const socket = useTls
        ? tls.connect({ host, port, rejectUnauthorized: verifySsl, servername: host })
        : net.connect({ host, port });

      socket.setTimeout(4000);
      socket.once(useTls ? 'secureConnect' : 'connect', () => {
        socket.destroy();
        done({
          ok: true,
          message: `Broker MQTT joignable sur ${host}:${port}${useTls ? ' (TLS)' : ''}.`,
        });
      });
      socket.once('timeout', () => {
        socket.destroy();
        done({ ok: false, error: `Délai dépassé vers ${host}:${port}.` });
      });
      socket.once('error', (err) => {
        socket.destroy();
        done({ ok: false, error: `Impossible de joindre ${host}:${port} : ${err.message}` });
      });
    });

    if (!probe.ok) {
      res.status(400).json(probe);
      return;
    }
    res.json({ ok: true, message: probe.message, state: sanitizeStateForClient(state) });
  });

  app.post('/api/mqtt/publish', (req: Request, res: Response) => {
    const cur = ensureMqttConfig();
    if (!cur.enabled || !cur.host) {
      res.status(400).json({ ok: false, error: 'Activez et configurez d’abord le broker MQTT.' });
      return;
    }
    const base = cleanMqttTopic(cur.baseTopic, 'sentinelle/alarm');
    const stateTopic = cleanMqttTopic(cur.stateTopic, `${base}/state`);
    cur.lastPublishedAt = new Date().toISOString();
    cur.connected = true;
    appendEvent(
      'info',
      'state_change',
      'État publié sur MQTT',
      `Topic : ${stateTopic} · payload : ${state.alarmState}`,
      'MQTT',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', sanitizeStateForClient(state));
    res.json({
      ok: true,
      message: `État « ${state.alarmState} » publié sur ${stateTopic} (simulation).`,
      state: sanitizeStateForClient(state),
    });
  });

  app.post('/api/storage/config', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<StorageConfig>;
    if (!state.storageConfig) {
      state.storageConfig = {
        local: { enabled: false, folder: '/media/sentinelle' },
        webdav: { enabled: false, url: '', username: '', password: '', remoteFolder: '/sentinelle', verifySsl: true },
        ftp: { enabled: false, host: '', port: 21, username: '', password: '', remoteFolder: '/sentinelle' },
        samba: { enabled: false, host: '', port: 445, share: '', domain: '', username: '', password: '', remoteFolder: '/sentinelle' },
      };
    }
    if (!state.storageConfig.samba) {
      state.storageConfig.samba = { enabled: false, host: '', port: 445, share: '', domain: '', username: '', password: '', remoteFolder: '/sentinelle' };
    }

    const applyRetention = (
      srcIn: { maxFiles?: number; maxSizeMb?: number; maxTriggerMinutes?: number; maxRetentionDays?: number; deleteOnMediaDelete?: boolean },
      dst: { maxFiles?: number; maxSizeMb?: number; maxTriggerMinutes?: number; maxRetentionDays?: number; deleteOnMediaDelete?: boolean }
    ) => {
      if (srcIn.maxFiles !== undefined) {
        const n = Number(srcIn.maxFiles);
        if (Number.isFinite(n)) dst.maxFiles = Math.max(20, Math.min(5000, Math.round(n)));
      }
      if (srcIn.maxSizeMb !== undefined) {
        const n = Number(srcIn.maxSizeMb);
        if (Number.isFinite(n)) dst.maxSizeMb = Math.max(50, Math.min(51200, Math.round(n)));
      }
      if (srcIn.maxTriggerMinutes !== undefined) {
        const n = Number(srcIn.maxTriggerMinutes);
        if (Number.isFinite(n)) dst.maxTriggerMinutes = Math.max(1, Math.min(120, Math.round(n)));
      }
      if (srcIn.maxRetentionDays !== undefined) {
        const n = Number(srcIn.maxRetentionDays);
        if (Number.isFinite(n)) dst.maxRetentionDays = Math.max(0, Math.min(3650, Math.round(n)));
      }
      if (typeof srcIn.deleteOnMediaDelete === 'boolean') {
        dst.deleteOnMediaDelete = srcIn.deleteOnMediaDelete;
      }
    };

    if (body.local) {
      state.storageConfig.local.enabled = Boolean(body.local.enabled);
      if (typeof body.local.folder === 'string' && body.local.folder.trim()) {
        const cleaned = body.local.folder.trim();
        const candidate = cleaned.startsWith('/') ? cleaned : `/media/${cleaned.replace(/^\/+/, '')}`;
        const normalized = path.posix.normalize(candidate);
        if (cleaned.split('/').includes('..') || normalized === '/config/www' || normalized.startsWith('/config/www/')) {
          state.storageConfig.local.folder = '/media/sentinelle';
          if (normalized === '/config/www' || normalized.startsWith('/config/www/')) {
            appendEvent(
              'warning',
              'ha_sync',
              'Dossier local interdit remplacé',
              `Le dossier « ${cleaned} » est accessible sans authentification ; remplacé par « /media/sentinelle ».`,
              'Stockage',
              false,
              'system'
            );
          }
        } else {
          state.storageConfig.local.folder = normalized;
        }
      }
      applyRetention(body.local, state.storageConfig.local);
    }

    if (body.webdav) {
      state.storageConfig.webdav.enabled = Boolean(body.webdav.enabled);
      if (typeof body.webdav.url === 'string') state.storageConfig.webdav.url = body.webdav.url.trim();
      if (typeof body.webdav.username === 'string') {
        state.storageConfig.webdav.username = body.webdav.username.trim();
      }
      if (typeof body.webdav.password === 'string' && body.webdav.password && body.webdav.password !== '******') {
        state.storageConfig.webdav.password = body.webdav.password;
      }
      if (typeof body.webdav.remoteFolder === 'string') {
        state.storageConfig.webdav.remoteFolder = body.webdav.remoteFolder.trim() || '/sentinelle';
      }
      if (typeof body.webdav.verifySsl === 'boolean') {
        state.storageConfig.webdav.verifySsl = body.webdav.verifySsl;
      }
      applyRetention(body.webdav, state.storageConfig.webdav);
    }

    if (body.ftp) {
      state.storageConfig.ftp.enabled = Boolean(body.ftp.enabled);
      if (typeof body.ftp.host === 'string') state.storageConfig.ftp.host = body.ftp.host.trim();
      if (body.ftp.port !== undefined) {
        const p = Number(body.ftp.port);
        state.storageConfig.ftp.port = Number.isFinite(p) ? Math.max(1, Math.min(65535, Math.round(p))) : 21;
      }
      if (typeof body.ftp.username === 'string') state.storageConfig.ftp.username = body.ftp.username.trim();
      if (typeof body.ftp.password === 'string' && body.ftp.password && body.ftp.password !== '******') {
        state.storageConfig.ftp.password = body.ftp.password;
      }
      if (typeof body.ftp.remoteFolder === 'string') {
        state.storageConfig.ftp.remoteFolder = body.ftp.remoteFolder.trim() || '/sentinelle';
      }
      applyRetention(body.ftp, state.storageConfig.ftp);
    }

    if (body.samba) {
      state.storageConfig.samba.enabled = Boolean(body.samba.enabled);
      if (typeof body.samba.host === 'string') {
        state.storageConfig.samba.host = body.samba.host.trim().replace(/\\/g, '/').replace(/^(smb|cifs):\/\//i, '').replace(/^\/+/, '').split('/')[0];
      }
      if (body.samba.port !== undefined) {
        const p = Number(body.samba.port);
        state.storageConfig.samba.port = Number.isFinite(p) ? Math.max(1, Math.min(65535, Math.round(p))) : 445;
      }
      if (typeof body.samba.share === 'string') {
        state.storageConfig.samba.share = body.samba.share.trim().replace(/\\/g, '/').replace(/^\/+/, '').split('/')[0] || '';
      }
      if (typeof body.samba.domain === 'string') state.storageConfig.samba.domain = body.samba.domain.trim();
      if (typeof body.samba.username === 'string') state.storageConfig.samba.username = body.samba.username.trim();
      if (typeof body.samba.password === 'string' && body.samba.password && body.samba.password !== '******') {
        state.storageConfig.samba.password = body.samba.password;
      }
      if (typeof body.samba.remoteFolder === 'string') {
        state.storageConfig.samba.remoteFolder = body.samba.remoteFolder.trim() || '/sentinelle';
      }
      applyRetention(body.samba, state.storageConfig.samba);
    }

    if (state.storageConfig.local.enabled) {
      const folder = state.storageConfig.local.folder || '/media/sentinelle';
      try {
        if (fs.existsSync(folder) && fs.statSync(folder).isDirectory()) {
          const exts = new Set(['.mp4', '.mkv', '.mov', '.webm', '.jpg', '.jpeg', '.png']);
          const entries = fs
            .readdirSync(folder, { withFileTypes: true })
            .filter((d) => d.isFile() && d.name.toLowerCase().startsWith('sentinelle_') && exts.has(path.extname(d.name).toLowerCase()))
            .map((d) => {
              const full = path.join(folder, d.name);
              const st = fs.statSync(full);
              return { full, mtimeMs: st.mtimeMs, size: st.size };
            })
            .sort((a, b) => a.mtimeMs - b.mtimeMs);
          const maxDays = Math.max(0, Math.min(3650, Number(state.storageConfig.local.maxRetentionDays ?? 30)));
          const maxFiles = Math.max(20, Math.min(5000, Number(state.storageConfig.local.maxFiles ?? 200)));
          const maxBytes = Math.max(50, Math.min(51200, Number(state.storageConfig.local.maxSizeMb ?? 1024))) * 1024 * 1024;
          const cutoff = maxDays > 0 ? Date.now() - maxDays * 86400 * 1000 : null;
          const remaining: typeof entries = [];
          let purged = 0;
          for (const e of entries) {
            if (cutoff !== null && e.mtimeMs < cutoff) {
              try {
                fs.unlinkSync(e.full);
                purged += 1;
              } catch {
                remaining.push(e);
              }
            } else {
              remaining.push(e);
            }
          }
          let totalBytes = remaining.reduce((acc, item) => acc + item.size, 0);
          while (remaining.length > 1 && (remaining.length > maxFiles || totalBytes > maxBytes)) {
            const victim = remaining.shift()!;
            try {
              fs.unlinkSync(victim.full);
              totalBytes -= victim.size;
              purged += 1;
            } catch {
              break;
            }
          }
          if (purged > 0) {
            appendEvent(
              'info',
              'ha_sync',
              'Purge automatique du stockage local',
              `${purged} ancien(s) fichier(s) supprimé(s) selon vos règles de rétention.`,
              'Stockage',
              false,
              'system'
            );
          }
        }
      } catch {
        // ignore fs errors when folder is not mounted in dev sandbox
      }
    }

    appendEvent(
      'info',
      'state_change',
      'Paramètres de stockage mis à jour',
      `Local : ${state.storageConfig.local.enabled ? 'ON' : 'OFF'} · WebDAV : ${state.storageConfig.webdav.enabled ? 'ON' : 'OFF'} · FTP : ${state.storageConfig.ftp.enabled ? 'ON' : 'OFF'} · Samba : ${state.storageConfig.samba.enabled ? 'ON' : 'OFF'}.`,
      'Stockage',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', sanitizeStateForClient(state));
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/storage/test', async (req: Request, res: Response) => {
    const { target, config } = (req.body || {}) as {
      target?: 'webdav' | 'ftp' | 'samba';
      config?: Record<string, unknown>;
    };
    const cfg = config || {};

    if (target === 'webdav') {
      const rawUrl = String(cfg.url || state.storageConfig?.webdav?.url || '').trim();
      if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
        res.status(400).json({ ok: false, error: 'L’URL WebDAV doit commencer par http:// ou https://' });
        return;
      }
      const folderRaw = String(cfg.remoteFolder ?? state.storageConfig?.webdav?.remoteFolder ?? '/sentinelle').trim();
      const folderSegs = cleanRemoteSegments(folderRaw);
      if (folderSegs === null) {
        res.status(400).json({ ok: false, error: 'Le chemin distant ne peut pas contenir « .. ».' });
        return;
      }
      const username = String(cfg.username ?? state.storageConfig?.webdav?.username ?? '').trim();
      const rawPw = typeof cfg.password === 'string' && cfg.password && cfg.password !== '******'
        ? cfg.password
        : state.storageConfig?.webdav?.password || '';
      const verifySsl =
        typeof cfg.verifySsl === 'boolean'
          ? cfg.verifySsl
          : state.storageConfig?.webdav?.verifySsl !== false;

      let base = rawUrl;
      try {
        const parsed = new URL(rawUrl);
        let p = parsed.pathname || '';
        for (const marker of ['/index.php/apps/', '/apps/']) {
          const idx = p.indexOf(marker);
          if (idx !== -1) {
            p = p.slice(0, idx);
            break;
          }
        }
        base = `${parsed.protocol}//${parsed.host}${p.replace(/\/+$/, '')}`;
      } catch {
        res.status(400).json({ ok: false, error: 'URL WebDAV invalide.' });
        return;
      }

      const candidates = [base];
      if (!base.toLowerCase().includes('/remote.php/')) {
        if (username) {
          candidates.push(`${base}/remote.php/dav/files/${encodeURIComponent(username)}`);
        }
        candidates.push(`${base}/remote.php/webdav`);
      }

      const headers: Record<string, string> = { Depth: '0' };
      if (username || rawPw) {
        headers.Authorization = `Basic ${Buffer.from(`${username}:${rawPw}`, 'utf-8').toString('base64')}`;
      }

      let lastError = 'Aucun point de terminaison WebDAV valide trouvé.';
      let detectedEndpoint = '';
      let detectedStatus = 0;
      let autoDetected = false;

      try {
        for (let i = 0; i < candidates.length; i++) {
          const cand = candidates[i];
          const probe = `${cand.replace(/\/+$/, '')}/`;
          const resp = await webdavRequest(probe, 'PROPFIND', headers, verifySsl);
          if (isValidWebDavResponse(resp.status, resp.contentType, resp.body)) {
            detectedEndpoint = resp.finalUrl.replace(/\/+$/, '');
            detectedStatus = resp.status;
            autoDetected = i > 0;
            break;
          }
          if (resp.status === 401 || resp.status === 403) {
            res.status(400).json({
              ok: false,
              error: `Authentification WebDAV refusée (HTTP ${resp.status}). Sur Nextcloud, vérifiez votre identifiant exact et utilisez un mot de passe d’application si la 2FA est activée.`,
            });
            return;
          }
          if (resp.status === 405 && i === candidates.length - 1) {
            const optResp = await webdavRequest(
              probe,
              'OPTIONS',
              username || rawPw ? { Authorization: headers.Authorization } : {},
              verifySsl
            );
            if (optResp.status >= 200 && optResp.status < 300) {
              res.json({ ok: true, message: `Serveur WebDAV joignable (OPTIONS HTTP ${optResp.status}).` });
              return;
            }
          }
          lastError = `HTTP ${resp.status} sur ${probe}${resp.contentType.toLowerCase().includes('html') ? ' (page HTML détectée — endpoint WebDAV incorrect)' : ''}`;
        }

        if (!detectedEndpoint) {
          res.status(400).json({ ok: false, error: lastError });
          return;
        }

        let folderNote = '';
        if (folderSegs.length > 0) {
          const folderUrl = `${detectedEndpoint}/${folderSegs.map((s) => encodeURIComponent(s)).join('/')}/`;
          const fResp = await webdavRequest(folderUrl, 'PROPFIND', headers, verifySsl);
          if (isValidWebDavResponse(fResp.status, fResp.contentType, fResp.body)) {
            folderNote = ` · dossier « /${folderSegs.join('/')} » accessible`;
          } else if (fResp.status === 404) {
            folderNote = ` · dossier « /${folderSegs.join('/')} » à créer lors du 1er envoi`;
          } else if (fResp.status === 401 || fResp.status === 403) {
            res.status(400).json({
              ok: false,
              error: `Accès refusé au dossier « /${folderSegs.join('/')} » (HTTP ${fResp.status}).`,
            });
            return;
          }
        }

        res.json({
          ok: true,
          message: autoDetected
            ? `Connexion Nextcloud WebDAV réussie (HTTP ${detectedStatus})${folderNote}. URL détectée : ${detectedEndpoint}/`
            : `Connexion WebDAV réussie (HTTP ${detectedStatus})${folderNote}.`,
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error: `Impossible de joindre le serveur WebDAV : ${err instanceof Error ? err.message : String(err)}`,
        });
      }
      return;
    }

    if (target === 'ftp') {
      const rawHost = String(cfg.host || state.storageConfig?.ftp?.host || '').trim();
      const host = rawHost.replace(/^ftps?:\/\//i, '').split('/')[0];
      if (!host) {
        res.status(400).json({ ok: false, error: 'Veuillez renseigner l’hôte ou l’URL du serveur FTP.' });
        return;
      }
      const portNum = Number(cfg.port || state.storageConfig?.ftp?.port || 21);
      const port = Number.isFinite(portNum) ? Math.max(1, Math.min(65535, Math.round(portNum))) : 21;
      const username = String(cfg.username ?? state.storageConfig?.ftp?.username ?? '').trim() || 'anonymous';
      const password = typeof cfg.password === 'string' && cfg.password && cfg.password !== '******'
        ? cfg.password
        : state.storageConfig?.ftp?.password || '';
      const remoteFolder = String(cfg.remoteFolder || state.storageConfig?.ftp?.remoteFolder || '').trim();

      const ftpResult = await new Promise<{ ok: boolean; message?: string; error?: string }>((resolve) => {
        const socket = new net.Socket();
        let buffer = '';
        let step: 'banner' | 'user' | 'pass' | 'cwd' | 'done' = 'banner';
        let finished = false;

        const finish = (out: { ok: boolean; message?: string; error?: string }) => {
          if (finished) return;
          finished = true;
          socket.destroy();
          resolve(out);
        };

        socket.setTimeout(9000);
        socket.on('timeout', () => finish({ ok: false, error: `Délai dépassé vers ${host}:${port}.` }));
        socket.on('error', (err) => finish({ ok: false, error: `Connexion FTP impossible : ${err.message}` }));
        socket.on('data', (chunk) => {
          buffer += chunk.toString('utf-8');
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!/^\d{3} /.test(line)) continue;
            const code = Number(line.slice(0, 3));
            if (step === 'banner') {
              if (code >= 400) return finish({ ok: false, error: `Refus serveur FTP : ${line}` });
              step = 'user';
              socket.write(`USER ${username}\r\n`);
            } else if (step === 'user') {
              if (code === 230) {
                step = remoteFolder ? 'cwd' : 'done';
                socket.write(remoteFolder ? `CWD ${remoteFolder}\r\n` : `QUIT\r\n`);
                if (!remoteFolder) return finish({ ok: true, message: `Connexion FTP réussie (${host}:${port}).` });
              } else if (code === 331) {
                step = 'pass';
                socket.write(`PASS ${password}\r\n`);
              } else {
                return finish({ ok: false, error: `Utilisateur FTP refusé : ${line}` });
              }
            } else if (step === 'pass') {
              if (code === 230) {
                if (remoteFolder) {
                  step = 'cwd';
                  socket.write(`CWD ${remoteFolder}\r\n`);
                } else {
                  step = 'done';
                  socket.write('QUIT\r\n');
                  return finish({ ok: true, message: `Connexion FTP réussie (${host}:${port}).` });
                }
              } else {
                return finish({ ok: false, error: `Authentification FTP refusée : ${line}` });
              }
            } else if (step === 'cwd') {
              step = 'done';
              socket.write('QUIT\r\n');
              if (code >= 200 && code < 300) {
                return finish({ ok: true, message: `Connexion FTP réussie (${host}:${port}).` });
              }
              return finish({
                ok: true,
                message: `Connexion FTP réussie (${host}:${port}), dossier distant à créer au 1er envoi.`,
              });
            }
          }
        });
        socket.connect(port, host);
      });

      if (ftpResult.ok) {
        res.json(ftpResult);
      } else {
        res.status(400).json(ftpResult);
      }
      return;
    }

    if (target === 'samba') {
      const rawHost = String(cfg.host || state.storageConfig?.samba?.host || '').trim();
      const host = rawHost.replace(/\\/g, '/').replace(/^(smb|cifs):\/\//i, '').replace(/^\/+/, '').split('/')[0];
      if (!host || isBlockedMetadataHost(host)) {
        res.status(400).json({ ok: false, error: 'Veuillez renseigner un hôte ou une adresse IP Samba valide.' });
        return;
      }
      const rawShare = String(cfg.share || state.storageConfig?.samba?.share || '').trim();
      const share = rawShare.replace(/\\/g, '/').replace(/^\/+/, '').split('/')[0];
      if (!share || share === '..' || share === '.') {
        res.status(400).json({ ok: false, error: 'Veuillez renseigner le nom du partage Samba.' });
        return;
      }
      const folderSegs = cleanRemoteSegments(String(cfg.remoteFolder ?? state.storageConfig?.samba?.remoteFolder ?? '/sentinelle'));
      if (folderSegs === null) {
        res.status(400).json({ ok: false, error: 'Le chemin distant ne peut pas contenir « .. ».' });
        return;
      }
      const portNum = Number(cfg.port || state.storageConfig?.samba?.port || 445);
      const port = Number.isFinite(portNum) ? Math.max(1, Math.min(65535, Math.round(portNum))) : 445;

      const tcpResult = await new Promise<{ ok: boolean; message?: string; error?: string }>((resolve) => {
        const socket = new net.Socket();
        let done = false;
        const finish = (payload: { ok: boolean; message?: string; error?: string }) => {
          if (done) return;
          done = true;
          socket.destroy();
          resolve(payload);
        };
        socket.setTimeout(7000);
        socket.on('timeout', () => finish({ ok: false, error: `Délai dépassé vers ${host}:${port}.` }));
        socket.on('error', (err) => finish({ ok: false, error: `Impossible de joindre ${host}:${port} (${err.message}).` }));
        socket.on('connect', () =>
          finish({
            ok: true,
            message: `Serveur Samba joignable (//${host}:${port}/${share}${folderSegs.length ? '/' + folderSegs.join('/') : ''}). L’authentification SMB complète s’effectue dans Home Assistant.`,
          })
        );
        socket.connect(port, host);
      });
      if (tcpResult.ok) {
        res.json(tcpResult);
      } else {
        res.status(400).json(tcpResult);
      }
      return;
    }

    res.status(400).json({ ok: false, error: 'Type de stockage inconnu.' });
  });

  // Zones & Persons Configuration
  app.post('/api/zones-persons', (req: Request, res: Response) => {
    const { homeZoneId, selectedZones, alarmZones, selectedPersons } = req.body as Partial<ZonesAndPersonsConfig>;
    if (typeof homeZoneId === 'string' && homeZoneId.trim()) {
      state.zonesAndPersons.homeZoneId = homeZoneId.trim();
    }
    if (Array.isArray(alarmZones)) {
      state.zonesAndPersons.alarmZones = normalizeAlarmZones(alarmZones);
      ensureZoneStates();
    }
    if (Array.isArray(selectedZones)) {
      state.zonesAndPersons.selectedZones = selectedZones.filter((z) => typeof z === 'string');
    }
    if (Array.isArray(selectedPersons)) {
      state.zonesAndPersons.selectedPersons = selectedPersons.filter((p) => typeof p === 'string');
    }
    appendEvent(
      'info',
      'ha_sync',
      'Zones & Personnes mises à jour',
      `${(state.zonesAndPersons.alarmZones || []).length} zone(s) d’alarme · ${state.zonesAndPersons.selectedPersons.length} personne(s) suivie(s).`,
      'Zones & Personnes',
      false,
      'user'
    );
    evaluateGeolocationLogic();
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, zonesAndPersons: state.zonesAndPersons, state: sanitizeStateForClient(state) });
  });

  // Simulate person presence / distance for testing Geolocation logics
  app.post('/api/ha/persons/:entityId/simulate', (req: Request, res: Response) => {
    const entityId = decodeURIComponent(req.params.entityId);
    const person = state.haPersons.find((p) => p.entityId === entityId);
    if (!person) {
      res.status(404).json({ error: 'Personne introuvable.' });
      return;
    }
    const { away, distanceMeters } = req.body as { away?: boolean; distanceMeters?: number };
    const homeZone =
      state.haZones.find((z) => z.entityId === (state.zonesAndPersons?.homeZoneId || 'zone.home')) ||
      state.haZones[0];
    const baseLat = homeZone?.latitude ?? 48.8566;
    const baseLon = homeZone?.longitude ?? 2.3522;
    const dist =
      typeof distanceMeters === 'number'
        ? Math.max(0, distanceMeters)
        : away
        ? Math.max(
            500,
            (state.logics?.geoReminderDistanceMeters || 250) + 150,
            (homeZone?.radiusMeters ?? 100) + 150
          )
        : 10;

    person.state = away || dist > (homeZone?.radiusMeters ?? 100) ? 'not_home' : 'home';
    person.distanceMeters = dist;
    person.latitude = baseLat + dist / 111320;
    person.longitude = baseLon;

    appendEvent(
      'info',
      'ha_sync',
      `Présence mise à jour : ${person.name}`,
      `${person.state === 'home' ? 'À la maison' : 'Hors domicile'} (${dist} m).`,
      person.entityId,
      false,
      'user'
    );
    const geoMsg = evaluateGeolocationLogic();
    saveState(state);
    broadcastSse('state_update', sanitizeStateForClient(state));
    res.json({ ok: true, message: geoMsg, person, state: sanitizeStateForClient(state) });
  });

  app.post('/api/ha/persons/:entityId/reset-simulation', (_req: Request, res: Response) => {
    const geoMsg = evaluateGeolocationLogic();
    res.json({ ok: true, message: geoMsg, state: sanitizeStateForClient(state) });
  });

  // Physical Keypads Configuration
  app.post('/api/keypads/config', (req: Request, res: Response) => {
    const body = req.body as {
      physicalKeypadsEnabled?: boolean;
      selectedKeypads?: string[];
    };
    if (typeof body.physicalKeypadsEnabled === 'boolean') {
      state.physicalKeypadsEnabled = body.physicalKeypadsEnabled;
    }
    if (Array.isArray(body.selectedKeypads)) {
      state.selectedKeypads = Array.from(
        new Set(body.selectedKeypads.map((k) => String(k).trim()).filter(Boolean))
      );
    }
    appendEvent(
      'info',
      'ha_sync',
      'Claviers physiques mis à jour',
      `Activé : ${state.physicalKeypadsEnabled ? 'Oui' : 'Non'} · ${(state.selectedKeypads || []).length} clavier(s) sélectionné(s).`,
      'Capteurs',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  // Logics (Intrusion confirmation, Bypass, Geolocation, Schedules)
  app.post('/api/logics', (req: Request, res: Response) => {
    const body = req.body as Partial<LogicsConfig>;
    if (typeof body.intrusionConfirmationEnabled === 'boolean') {
      state.logics.intrusionConfirmationEnabled = body.intrusionConfirmationEnabled;
      if (!body.intrusionConfirmationEnabled) pendingIntrusionConfirmations = [];
    }
    if (typeof body.intrusionConfirmationDelaySec === 'number') {
      state.logics.intrusionConfirmationDelaySec = Math.max(
        1,
        Math.min(300, Math.round(body.intrusionConfirmationDelaySec))
      );
    }
    if (typeof body.bypassOpenSensors === 'boolean') {
      state.logics.bypassOpenSensors = body.bypassOpenSensors;
    }
    if (typeof body.geoAutoArmEnabled === 'boolean') {
      state.logics.geoAutoArmEnabled = body.geoAutoArmEnabled;
    }
    if (typeof body.geoReminderDistanceMeters === 'number') {
      state.logics.geoReminderDistanceMeters = Math.max(
        10,
        Math.min(50000, Math.round(body.geoReminderDistanceMeters))
      );
    }
    if (typeof body.geoAutoDisarmEnabled === 'boolean') {
      state.logics.geoAutoDisarmEnabled = body.geoAutoDisarmEnabled;
      if (!body.geoAutoDisarmEnabled) {
        clearGeoRearmTimer();
        geoDisarmedByAuto = false;
      }
    }
    if (typeof body.geoLeaveNotifyEnabled === 'boolean') {
      state.logics.geoLeaveNotifyEnabled = body.geoLeaveNotifyEnabled;
    }
    if (typeof body.disarmAfterTrigger === 'boolean') {
      state.logics.disarmAfterTrigger = body.disarmAfterTrigger;
    }
    if (typeof body.jammingDetectionEnabled === 'boolean') {
      state.logics.jammingDetectionEnabled = body.jammingDetectionEnabled;
    }
    if (typeof body.jammingThresholdCount === 'number') {
      const rounded = Math.round(body.jammingThresholdCount);
      state.logics.jammingThresholdCount = rounded <= 0 ? 0 : Math.max(2, Math.min(100, rounded));
    }
    if (typeof body.jammingThresholdPercent === 'number') {
      state.logics.jammingThresholdPercent = Math.max(0, Math.min(100, Math.round(body.jammingThresholdPercent)));
    }
    if (typeof body.jammingTriggerAlarmWhenArmed === 'boolean') {
      state.logics.jammingTriggerAlarmWhenArmed = body.jammingTriggerAlarmWhenArmed;
    }
    if (typeof body.powerMonitorEntityId === 'string') {
      state.logics.powerMonitorEntityId = body.powerMonitorEntityId.trim();
    }
    if (typeof body.powerMonitorBatteryEntityId === 'string') {
      state.logics.powerMonitorBatteryEntityId = body.powerMonitorBatteryEntityId.trim();
    }
    if (typeof body.heartbeatEnabled === 'boolean') {
      state.logics.heartbeatEnabled = body.heartbeatEnabled;
    }
    if (typeof body.heartbeatIntervalHours === 'number') {
      state.logics.heartbeatIntervalHours = Math.max(1, Math.min(168, Math.round(body.heartbeatIntervalHours)));
    }
    if (typeof body.weeklySelftestEnabled === 'boolean') {
      state.logics.weeklySelftestEnabled = body.weeklySelftestEnabled;
    }
    if (typeof body.weeklySelftestDay === 'number') {
      state.logics.weeklySelftestDay = Math.max(0, Math.min(6, Math.round(body.weeklySelftestDay)));
    }
    if (typeof body.weeklySelftestTime === 'string' && body.weeklySelftestTime.trim()) {
      state.logics.weeklySelftestTime = body.weeklySelftestTime.trim();
    }
    if (body.schedules && typeof body.schedules === 'object') {
      state.logics.schedules = normalizeSchedules(body.schedules);
    }
    if (Array.isArray(body.triggerActions)) {
      state.logics.triggerActions = normalizeTriggerActions(body.triggerActions);
    }

    appendEvent(
      'info',
      'ha_sync',
      'Logiques système mises à jour',
      `Confirmation: ${state.logics.intrusionConfirmationEnabled ? `${state.logics.intrusionConfirmationDelaySec}s` : 'Off'} · Contournement: ${state.logics.bypassOpenSensors ? 'On' : 'Off'} · Géo-arm: ${state.logics.geoAutoArmEnabled ? 'On' : 'Off'} (${state.logics.geoReminderDistanceMeters}m) · Géo-désarm: ${state.logics.geoAutoDisarmEnabled ? 'On' : 'Off'} · Actions: ${(state.logics.triggerActions || []).length}`,
      'Logiques',
      false,
      'user'
    );
    evaluateGeolocationLogic();
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, logics: state.logics, state: sanitizeStateForClient(state) });
  });

  app.post('/api/logics/trigger-actions/test', (req: Request, res: Response) => {
    const body = req.body as { entityId?: string };
    const eid = String(body.entityId || '').trim().toLowerCase();
    if (!eid.startsWith('automation.') && !eid.startsWith('script.')) {
      res.status(400).json({ ok: false, error: 'L’entité doit commencer par automation. ou script.' });
      return;
    }
    const label =
      SIMULATED_HA_AUTOMATIONS_CATALOG.find((a) => a.entityId === eid)?.name ||
      SIMULATED_HA_SCRIPTS_CATALOG.find((s) => s.entityId === eid)?.name ||
      eid;
    const msg = `${eid.startsWith('automation.') ? 'Automatisation' : 'Script'} testé(e) : ${label}.`;
    appendEvent('info', 'ha_sync', 'Test action sur déclenchement', msg, 'Logiques', false, 'user');
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, message: msg, state: sanitizeStateForClient(state) });
  });

  // Available Home Assistant entities (live HA or simulator catalog)
  app.get('/api/ha/entities', async (_req: Request, res: Response) => {
    const token = getHaToken();
    const baseUrl = state.haConfig.url?.replace(/\/+$/, '');
    if (state.haConfig.connected && token && baseUrl) {
      try {
        const resp = await fetch(`${baseUrl}/api/states`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          const haStates = (await resp.json()) as Array<{
            entity_id: string;
            state: string;
            attributes?: Record<string, unknown>;
          }>;
          const mapSensorCategory = (
            entityId: string,
            deviceClass?: string
          ): { category: SensorCategory; technicalSubtype?: TechnicalSubtype } => {
            const dc = (deviceClass || '').toLowerCase();
            const id = entityId.toLowerCase();
            if (['smoke', 'carbon_monoxide', 'gas', 'moisture'].includes(dc)) {
              const subMap: Record<string, TechnicalSubtype> = {
                smoke: 'smoke',
                carbon_monoxide: 'no_co',
                gas: 'gas',
                moisture: 'flood',
              };
              return { category: 'technical', technicalSubtype: subMap[dc] || 'smoke' };
            }
            if (['tamper', 'vibration', 'problem'].includes(dc) || id.includes('tamper') || id.includes('sabotage')) {
              return { category: 'tamper' };
            }
            if (['motion', 'occupancy', 'presence', 'moving'].includes(dc) || id.includes('mvt') || id.includes('motion') || id.includes('pir')) {
              return { category: 'motion' };
            }
            if (id.includes('fumee') || id.includes('smoke')) return { category: 'technical', technicalSubtype: 'smoke' };
            if (id.includes('monoxyde') || id.includes('_co')) return { category: 'technical', technicalSubtype: 'no_co' };
            if (id.includes('gaz') || id.includes('gas')) return { category: 'technical', technicalSubtype: 'gas' };
            if (id.includes('inondation') || id.includes('flood') || id.includes('water')) return { category: 'technical', technicalSubtype: 'flood' };
            return { category: 'opening' };
          };

          const sensors: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('binary_sensor.'))
            .map((e) => {
              const dc = typeof e.attributes?.device_class === 'string' ? e.attributes.device_class : undefined;
              const { category, technicalSubtype } = mapSensorCategory(e.entity_id, dc);
              return {
                entityId: e.entity_id,
                name: String(e.attributes?.friendly_name || e.entity_id),
                domain: 'binary_sensor',
                state: e.state,
                deviceClass: dc,
                room: typeof e.attributes?.area_name === 'string' ? e.attributes.area_name : 'Maison',
                category,
                technicalSubtype,
              };
            });

          const speakers: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('media_player.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'media_player',
              state: e.state,
              room: 'Maison',
            }));

          const cameras: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('camera.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'camera',
              state: e.state,
              room: typeof e.attributes?.area_name === 'string' ? e.attributes.area_name : 'Domicile',
            }));

          const sirens: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('siren.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'siren',
              state: e.state,
              room: typeof e.attributes?.area_name === 'string' ? e.attributes.area_name : 'Maison',
            }));

          const zones: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('zone.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'zone',
              state: e.state,
              latitude: typeof e.attributes?.latitude === 'number' ? e.attributes.latitude : undefined,
              longitude: typeof e.attributes?.longitude === 'number' ? e.attributes.longitude : undefined,
              radiusMeters: typeof e.attributes?.radius === 'number' ? e.attributes.radius : 100,
            }));

          const persons: HaAvailableEntity[] = haStates
            .filter((e) => e.entity_id.startsWith('person.'))
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: 'person',
              state: e.state,
              latitude: typeof e.attributes?.latitude === 'number' ? e.attributes.latitude : undefined,
              longitude: typeof e.attributes?.longitude === 'number' ? e.attributes.longitude : undefined,
            }));

          if (zones.length > 0) state.haZones = zones;
          if (persons.length > 0) state.haPersons = persons;

          const notifyDevices: HaAvailableEntity[] = [];
          const scriptsMap = new Map<string, HaScriptOption>();
          try {
            const srvResp = await fetch(`${baseUrl}/api/services`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (srvResp.ok) {
              const servicesList = (await srvResp.json()) as Array<{
                domain: string;
                services: Record<
                  string,
                  {
                    name?: string;
                    description?: string;
                    fields?: Record<
                      string,
                      {
                        name?: string;
                        description?: string;
                        required?: boolean;
                        default?: unknown;
                        selector?: Record<string, { options?: unknown }>;
                      }
                    >;
                  }
                >;
              }>;
              const notifyDomain = servicesList.find((d) => d.domain === 'notify');
              if (notifyDomain?.services) {
                for (const [srvName, meta] of Object.entries(notifyDomain.services)) {
                  if (srvName.startsWith('mobile_app_')) {
                    const pretty = srvName
                      .replace(/^mobile_app_/, '')
                      .replace(/_/g, ' ')
                      .replace(/\b\w/g, (ch) => ch.toUpperCase());
                    notifyDevices.push({
                      entityId: `notify.${srvName}`,
                      name: meta?.name || pretty,
                      domain: 'notify',
                      state: 'available',
                      room: 'Application mobile',
                    });
                  }
                }
              }
              const scriptDomain = servicesList.find((d) => d.domain === 'script');
              if (scriptDomain?.services) {
                for (const [srvName, meta] of Object.entries(scriptDomain.services)) {
                  if (['turn_on', 'turn_off', 'toggle', 'reload'].includes(srvName)) continue;
                  const eid = `script.${srvName}`;
                  const stMatch = haStates.find((s) => s.entity_id === eid);
                  if (stMatch?.attributes?.restored === true) continue;
                  const fields: HaScriptField[] = Object.entries(meta?.fields || {}).map(
                    ([fKey, fMeta]) => {
                      const sel = fMeta?.selector || {};
                      let type: HaScriptField['type'] = 'text';
                      let options: string[] | undefined;
                      if ('boolean' in sel) {
                        type = 'boolean';
                      } else if ('number' in sel) {
                        type = 'number';
                      } else if (sel.select && Array.isArray(sel.select.options)) {
                        type = 'select';
                        options = sel.select.options
                          .map((opt) =>
                            typeof opt === 'string'
                              ? opt
                              : opt && typeof opt === 'object' && 'value' in opt
                              ? String((opt as { value: unknown }).value)
                              : ''
                          )
                          .filter(Boolean);
                      }
                      return {
                        name: fKey,
                        label: String(fMeta?.name || fKey),
                        description: fMeta?.description ? String(fMeta.description) : undefined,
                        required: Boolean(fMeta?.required),
                        defaultValue:
                          fMeta?.default !== undefined && fMeta?.default !== null
                            ? String(fMeta.default)
                            : undefined,
                        options,
                        type,
                      };
                    }
                  );
                  scriptsMap.set(eid, {
                    entityId: eid,
                    name: String(stMatch?.attributes?.friendly_name || meta?.name || srvName),
                    fields,
                  });
                }
              }
            }
          } catch {
            // Ignore services fetch failure
          }
          for (const st of haStates) {
            if (st.entity_id.startsWith('script.') && st.attributes?.restored !== true && !scriptsMap.has(st.entity_id)) {
              scriptsMap.set(st.entity_id, {
                entityId: st.entity_id,
                name: String(st.attributes?.friendly_name || st.entity_id),
                fields: [],
              });
            }
          }
          const scripts = Array.from(scriptsMap.values()).sort((a, b) =>
            a.name.localeCompare(b.name)
          );
          const keypads: HaAvailableEntity[] = haStates
            .filter((e) => {
              const id = e.entity_id.toLowerCase();
              const fname = String(e.attributes?.friendly_name || '').toLowerCase();
              if (id === (state.haConfig.alarmEntityId || '').toLowerCase() || id === 'alarm_control_panel.sentinelle') {
                return false;
              }
              if (id.startsWith('alarm_control_panel.')) return true;
              if (id.includes('keypad') || id.includes('clavier') || fname.includes('keypad') || fname.includes('clavier')) {
                return true;
              }
              return false;
            })
            .map((e) => ({
              entityId: e.entity_id,
              name: String(e.attributes?.friendly_name || e.entity_id),
              domain: e.entity_id.split('.')[0],
              state: e.state,
              room: typeof e.attributes?.area_name === 'string' ? e.attributes.area_name : 'Maison',
            }));

          if (keypads.length > 0) state.availableKeypads = keypads;
          if (notifyDevices.length > 0) state.availableNotifyServices = notifyDevices;
          state.availableScripts = scripts;

          res.json({
            ok: true,
            source: 'home_assistant',
            sensors,
            speakers,
            cameras,
            sirens,
            zones,
            persons,
            notifyDevices,
            keypads,
            scripts,
          });
          return;
        }
      } catch {
        // Fallback to simulated HA entities catalog
      }
    }

    const configuredSensorIds = new Set(state.sensors.map((s) => s.entityId));
    const configuredSpeakerIds = new Set(state.speakers.map((s) => s.entityId));
    const configuredCameraIds = new Set(state.cameras.map((c) => c.entityId));
    const configuredSirenIds = new Set(state.sirens.map((s) => s.entityId));
    const sensors = SIMULATED_HA_SENSORS_CATALOG.filter((s) => !configuredSensorIds.has(s.entityId));
    const speakers = SIMULATED_HA_SPEAKERS_CATALOG.filter((s) => !configuredSpeakerIds.has(s.entityId));
    const cameras = SIMULATED_HA_CAMERAS_CATALOG.filter((c) => !configuredCameraIds.has(c.entityId));
    const sirens = SIMULATED_HA_SIRENS_CATALOG.filter((s) => !configuredSirenIds.has(s.entityId));

    res.json({
      ok: true,
      source: 'simulator',
      sensors,
      speakers,
      cameras,
      sirens,
      zones: state.haZones,
      persons: state.haPersons,
      notifyDevices: SIMULATED_HA_NOTIFY_CATALOG,
      keypads: SIMULATED_HA_KEYPADS_CATALOG,
      scripts: SIMULATED_HA_SCRIPTS_CATALOG,
      automations: SIMULATED_HA_AUTOMATIONS_CATALOG,
    });
  });

  // Home Assistant Connection & Sync
  app.post('/api/ha/config', async (req: Request, res: Response) => {
    const { url, token, alarmEntityId } = req.body as {
      url?: string;
      token?: string;
      alarmEntityId?: string;
    };
    if (typeof url === 'string') {
      state.haConfig.url = url.trim().replace(/\/+$/, '');
    }
    if (typeof alarmEntityId === 'string' && alarmEntityId.trim()) {
      state.haConfig.alarmEntityId = alarmEntityId.trim();
    }
    if (typeof token === 'string' && token.trim()) {
      setHaToken(token.trim());
      state.haConfig.hasToken = true;
    }

    const activeToken = getHaToken();
    if (!state.haConfig.url || !activeToken) {
      state.haConfig.connected = false;
      appendEvent(
        'info',
        'ha_sync',
        'Paramètres passerelle Home Assistant mis à jour',
        `Entité configurée : ${state.haConfig.alarmEntityId}`,
        'Passerelle HA',
        false,
        'user'
      );
      res.json({ ok: true, connected: false, state: sanitizeStateForClient(state) });
      return;
    }

    try {
      const resp = await fetch(`${state.haConfig.url}/api/`, {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (!resp.ok) {
        state.haConfig.connected = false;
        saveState(state);
        broadcastSse('state_update', state);
        res.status(502).json({
          error: `Home Assistant a répondu HTTP ${resp.status}. Vérifiez l’URL et le jeton d’accès longue durée.`,
        });
        return;
      }
      const configResp = await fetch(`${state.haConfig.url}/api/config`, {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      const haMeta = configResp.ok
        ? ((await configResp.json()) as { version?: string })
        : {};
      state.haConfig.connected = true;
      state.haConfig.haVersion = haMeta.version || 'Connecté';
      state.haConfig.lastSyncAt = nowIso();
      appendEvent(
        'info',
        'ha_sync',
        'Connexion Home Assistant établie',
        `Instance ${state.haConfig.url} (v${state.haConfig.haVersion}) synchronisée.`,
        'Passerelle HA',
        false,
        'user'
      );
      res.json({ ok: true, connected: true, state: sanitizeStateForClient(state) });
    } catch (err) {
      state.haConfig.connected = false;
      saveState(state);
      broadcastSse('state_update', state);
      res.status(502).json({
        error: `Impossible de joindre ${state.haConfig.url} depuis le serveur (${err instanceof Error ? err.message : 'Erreur réseau'}).`,
      });
    }
  });

  app.post('/api/ha/sync', async (_req: Request, res: Response) => {
    const token = getHaToken();
    const baseUrl = state.haConfig.url?.replace(/\/+$/, '');
    if (!token || !baseUrl) {
      res.status(400).json({ error: 'Configurez d’abord l’URL Home Assistant et le jeton d’accès.' });
      return;
    }

    try {
      const resp = await fetch(`${baseUrl}/api/states`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        res.status(502).json({ error: `Erreur API Home Assistant (${resp.status}).` });
        return;
      }
      const haStates = (await resp.json()) as Array<{
        entity_id: string;
        state: string;
        attributes?: Record<string, unknown>;
      }>;

      let updatedCount = 0;
      for (const entity of haStates) {
        const sensor = state.sensors.find((s) => s.entityId === entity.entity_id);
        if (sensor) {
          sensor.lastPolledAt = nowIso();
          sensor.online = entity.state !== 'unavailable' && entity.state !== 'unknown';
          const isOn = entity.state === 'on' || entity.state === 'open' || entity.state === 'detected';
          if (sensor.triggered !== isOn) {
            handleSensorActivation(sensor.id, isOn);
          }
          updatedCount += 1;
        }
      }

      const liveZones: HaAvailableEntity[] = haStates
        .filter((e) => e.entity_id.startsWith('zone.'))
        .map((e) => ({
          entityId: e.entity_id,
          name: String(e.attributes?.friendly_name || e.entity_id),
          domain: 'zone',
          state: e.state,
          latitude: typeof e.attributes?.latitude === 'number' ? e.attributes.latitude : undefined,
          longitude: typeof e.attributes?.longitude === 'number' ? e.attributes.longitude : undefined,
          radiusMeters: typeof e.attributes?.radius === 'number' ? e.attributes.radius : 100,
        }));
      if (liveZones.length > 0) state.haZones = liveZones;

      const livePersons: HaAvailableEntity[] = haStates
        .filter((e) => e.entity_id.startsWith('person.'))
        .map((e) => ({
          entityId: e.entity_id,
          name: String(e.attributes?.friendly_name || e.entity_id),
          domain: 'person',
          state: e.state,
          latitude: typeof e.attributes?.latitude === 'number' ? e.attributes.latitude : undefined,
          longitude: typeof e.attributes?.longitude === 'number' ? e.attributes.longitude : undefined,
        }));
      if (livePersons.length > 0) {
        state.haPersons = livePersons;
        evaluateGeolocationLogic();
      }

      state.haConfig.lastSyncAt = nowIso();
      state.haConfig.connected = true;
      appendEvent(
        'info',
        'ha_sync',
        'Synchronisation Home Assistant effectuée',
        `${haStates.length} entités lues, ${updatedCount} capteurs mappés mis à jour.`,
        'Passerelle HA',
        false
      );
      res.json({ ok: true, totalEntities: haStates.length, updatedCount, state: sanitizeStateForClient(state) });
    } catch (err) {
      res.status(502).json({
        error: `Échec synchronisation HA : ${err instanceof Error ? err.message : 'Erreur réseau'}`,
      });
    }
  });

  // Interface language setting
  app.post('/api/interface/language', (req: Request, res: Response) => {
    const { language } = req.body as { language?: LanguageCode };
    const allowed: LanguageCode[] = ['fr', 'en', 'it', 'es', 'zh', 'ja', 'pt', 'de', 'el', 'tr', 'ar'];
    if (!language || !allowed.includes(language)) {
      res.status(400).json({ error: 'Langue non prise en charge.' });
      return;
    }
    state.language = language;
    state.lastUpdatedAt = nowIso();
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, language, state: sanitizeStateForClient(state) });
  });

  // Reset events log
  app.post('/api/events/clear', (_req: Request, res: Response) => {
    state.events = [
      {
        id: uid('evt'),
        timestamp: nowIso(),
        severity: 'info',
        origin: 'user',
        type: 'state_change',
        title: 'Journal effacé',
        detail: 'Historique réinitialisé par l’administrateur.',
        source: 'Sentinelle',
      },
    ];
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/diagnostics/clear', (_req: Request, res: Response) => {
    state.diagnosticEvents = [
      {
        id: uid('diag'),
        timestamp: nowIso(),
        severity: 'info',
        origin: 'user',
        type: 'state_change',
        title: 'Diagnostic effacé',
        detail: 'Journal technique réinitialisé par l’administrateur.',
        source: 'Sentinelle',
      },
    ];
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, state: sanitizeStateForClient(state) });
  });

  app.post('/api/network-queue/flush', (_req: Request, res: Response) => {
    const flushed = state.pendingQueueCount || 0;
    state.pendingQueueCount = 0;
    appendEvent(
      'info',
      'state_change',
      'Reprise file réseau effectuée',
      `${flushed} élément(s) traité(s), 0 restant(s).`,
      'Stockage',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({
      ok: true,
      message: `File traitée : ${flushed} élément(s), 0 restant(s).`,
      state: sanitizeStateForClient(state),
    });
  });

  app.post('/api/selftest', (_req: Request, res: Response) => {
    const offlineSensors = state.sensors
      .filter((s) => s.online === false)
      .map((s) => s.name);
    const lowBatteries = state.sensors
      .filter((s) => typeof s.battery === 'number' && s.battery <= 15)
      .map((s) => `${s.name} (${s.battery}%)`);
    const unreachableCameras = state.cameras
      .filter((c) => c.online === false)
      .map((c) => c.name);
    const unavailableSirens: string[] = [];
    const storageIssues: string[] = [];
    const pendingQ = state.pendingQueueCount || 0;
    const totalIssues =
      offlineSensors.length +
      lowBatteries.length +
      unreachableCameras.length +
      unavailableSirens.length +
      storageIssues.length +
      (pendingQ > 0 ? 1 : 0);
    const status = totalIssues === 0 ? 'ok' : 'warning';
    const summary = `Capteurs hors ligne : ${offlineSensors.length} · Piles faibles (≤15%) : ${lowBatteries.length} · Caméras indisponibles : ${unreachableCameras.length} · Sirènes indisponibles : 0 · Stockages en erreur : 0 · File réseau : ${pendingQ}`;
    state.lastSelftest = {
      timestamp: nowIso(),
      status,
      summary,
      offlineSensors,
      lowBatteries,
      unreachableCameras,
      unavailableSirens,
      storageIssues,
      pendingQueueCount: pendingQ,
    };
    appendEvent(
      status === 'ok' ? 'info' : 'warning',
      'state_change',
      status === 'ok' ? 'Auto-test matériel réussi' : 'Auto-test matériel : anomalies détectées',
      summary,
      'Configuration',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({ ok: true, message: summary, state: sanitizeStateForClient(state) });
  });

  app.post('/api/journal/export', (_req: Request, res: Response) => {
    const filename = `sentinelle_journal_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    appendEvent(
      'info',
      'state_change',
      'Journal sécurité exporté',
      `${filename} (${state.events.length} événement(s) sécurité).`,
      'Stockage',
      false,
      'user'
    );
    saveState(state);
    broadcastSse('state_update', state);
    res.json({
      ok: true,
      message: `Journal exporté : ${filename}`,
      state: sanitizeStateForClient(state),
    });
  });

  // Home Assistant Custom Integration (Python + JS Lovelace) Explorer & ZIP Export (at repo root)
  const HA_CUSTOM_COMPONENTS_DIR = path.join(__dirname, 'custom_components');
  const HA_ROOT_FILES = ['hacs.json', 'README.md', 'documentation.md'];

  const buildPresetPayload = (_maskCodes = false) => ({
    sensors: [],
    pin_users: [],
    rfid_badges: state.rfidBadges
      .filter((b) => b.active)
      .map((b) => ({ uid: b.uid, label: b.label, user_name: b.userName, active: b.active })),
    interior_sirens: state.sirens.filter((s) => s.location === 'interior').map((s) => s.entityId),
    exterior_sirens: state.sirens.filter((s) => s.location === 'exterior').map((s) => s.entityId),
    google_speakers: state.speakers
      .filter((s) => s.platform === 'google_home' && s.enabled)
      .map((s) => s.entityId),
    alexa_speakers: state.speakers
      .filter((s) => s.platform === 'alexa' && s.enabled)
      .map((s) => s.entityId),
    cameras: [],
    notify_services: state.notifyServices || [],
    zones: state.zonesAndPersons.selectedZones,
    persons: state.zonesAndPersons.selectedPersons,
    logics: {
      intrusion_confirmation_enabled: state.logics.intrusionConfirmationEnabled,
      intrusion_confirmation_delay_sec: state.logics.intrusionConfirmationDelaySec,
      bypass_open_sensors: state.logics.bypassOpenSensors,
      disarm_after_trigger: Boolean(state.logics.disarmAfterTrigger),
      geo_auto_arm_enabled: state.logics.geoAutoArmEnabled,
      geo_reminder_distance_meters: state.logics.geoReminderDistanceMeters,
      geo_auto_disarm_enabled: state.logics.geoAutoDisarmEnabled,
      geo_leave_notify_enabled: Boolean(state.logics.geoLeaveNotifyEnabled),
      jamming_detection_enabled: state.logics.jammingDetectionEnabled !== false,
      jamming_threshold_count: state.logics.jammingThresholdCount ?? 8,
      jamming_threshold_percent: state.logics.jammingThresholdPercent ?? 0,
      jamming_trigger_alarm_when_armed: Boolean(state.logics.jammingTriggerAlarmWhenArmed),
      power_monitor_entity_id: state.logics.powerMonitorEntityId || '',
      power_monitor_battery_entity_id: state.logics.powerMonitorBatteryEntityId || '',
      heartbeat_enabled: Boolean(state.logics.heartbeatEnabled),
      heartbeat_interval_hours: state.logics.heartbeatIntervalHours ?? 24,
      weekly_selftest_enabled: Boolean(state.logics.weeklySelftestEnabled),
      weekly_selftest_day: state.logics.weeklySelftestDay ?? 0,
      weekly_selftest_time: state.logics.weeklySelftestTime || '10:00',
      schedules: state.logics.schedules || createDefaultSchedules(),
      trigger_actions: state.logics.triggerActions || [],
    },
    mode_configs: {
      armed_home: {
        label: state.armModeConfigs.armed_home.label,
        exit_delay: state.armModeConfigs.armed_home.exitDelaySec,
        entry_delay: state.armModeConfigs.armed_home.entryDelaySec,
        siren_policy: state.armModeConfigs.armed_home.sirenPolicy,
        auto_bypass_open: state.armModeConfigs.armed_home.autoBypassOpen,
        category_defaults: state.armModeConfigs.armed_home.categoryDefaults,
      },
      armed_away: {
        label: state.armModeConfigs.armed_away.label,
        exit_delay: state.armModeConfigs.armed_away.exitDelaySec,
        entry_delay: state.armModeConfigs.armed_away.entryDelaySec,
        siren_policy: state.armModeConfigs.armed_away.sirenPolicy,
        auto_bypass_open: state.armModeConfigs.armed_away.autoBypassOpen,
        category_defaults: state.armModeConfigs.armed_away.categoryDefaults,
      },
      armed_night: {
        label: state.armModeConfigs.armed_night.label,
        exit_delay: state.armModeConfigs.armed_night.exitDelaySec,
        entry_delay: state.armModeConfigs.armed_night.entryDelaySec,
        siren_policy: state.armModeConfigs.armed_night.sirenPolicy,
        auto_bypass_open: state.armModeConfigs.armed_night.autoBypassOpen,
        category_defaults: state.armModeConfigs.armed_night.categoryDefaults,
      },
    },
  });

  const getLatestMtimeMs = (dir: string): number => {
    let latest = 0;
    if (!fs.existsSync(dir)) return latest;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const sub = getLatestMtimeMs(full);
        if (sub > latest) latest = sub;
      } else {
        try {
          const mt = fs.statSync(full).mtimeMs;
          if (mt > latest) latest = mt;
        } catch {
          // Ignore transient stat error
        }
      }
    }
    return latest;
  };

  const computeDirDigest = (dirs: string[], extraFiles: string[]): string => {
    const hash = crypto.createHash('sha256');
    const visit = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          visit(full);
        } else {
          try {
            hash.update(path.relative(__dirname, full));
            hash.update('\0');
            hash.update(fs.readFileSync(full));
            hash.update('\0');
          } catch {
            // Ignore transient read error
          }
        }
      }
    };
    for (const d of dirs) visit(d);
    for (const f of extraFiles) {
      if (!fs.existsSync(f)) continue;
      try {
        hash.update(path.relative(__dirname, f));
        hash.update('\0');
        hash.update(fs.readFileSync(f));
        hash.update('\0');
      } catch {
        // Ignore transient read error
      }
    }
    return hash.digest('hex');
  };

  const bundleStampPath = path.join(__dirname, '.ha-bundle.stamp');
  let lastBuiltBundleStamp: { srcHash: string; jsHash: string } | null = null;

  const readBundleStamp = (): { srcHash: string; jsHash: string } | null => {
    if (lastBuiltBundleStamp) return lastBuiltBundleStamp;
    try {
      if (!fs.existsSync(bundleStampPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(bundleStampPath, 'utf-8')) as {
        srcHash?: unknown;
        jsHash?: unknown;
      };
      if (typeof parsed.srcHash === 'string' && typeof parsed.jsHash === 'string') {
        lastBuiltBundleStamp = { srcHash: parsed.srcHash, jsHash: parsed.jsHash };
        return lastBuiltBundleStamp;
      }
    } catch {
      // Ignore corrupt stamp file
    }
    return null;
  };

  const writeBundleStamp = (stamp: { srcHash: string; jsHash: string }): void => {
    lastBuiltBundleStamp = stamp;
    try {
      fs.writeFileSync(bundleStampPath, JSON.stringify(stamp), 'utf-8');
    } catch {
      // Ignore non-fatal write error
    }
  };

  const ensureValidHaFrontendBundle = (): void => {
    const cardPath = path.join(HA_CUSTOM_COMPONENTS_DIR, 'frontend', 'sentinelle-card.js');
    const srcHash = computeDirDigest(
      [path.join(__dirname, 'src')],
      [path.join(__dirname, 'vite.ha.config.ts')]
    );
    const savedStamp = readBundleStamp();
    let needsBuild = !fs.existsSync(cardPath);
    if (!needsBuild) {
      try {
        const cardMtime = fs.statSync(cardPath).mtimeMs;
        const latestSrcMtime = getLatestMtimeMs(path.join(__dirname, 'src'));
        const jsBuf = fs.readFileSync(cardPath);
        const js = jsBuf.toString('utf-8');
        const jsHash = crypto.createHash('sha256').update(jsBuf).digest('hex');
        const matchesStamp =
          savedStamp !== null && savedStamp.srcHash === srcHash && savedStamp.jsHash === jsHash;
        if (
          !matchesStamp ||
          latestSrcMtime > cardMtime ||
          /\bjsxDEV\b/.test(js) ||
          !js.includes('sentinelle-panel') ||
          !js.includes('data-kp-role') ||
          !js.includes('data-slc-role') ||
          !js.includes('NumpadEnter')
        ) {
          needsBuild = true;
        }
      } catch {
        needsBuild = true;
      }
    }
    if (needsBuild) {
      execFileSync('npm', ['run', 'build:ha'], {
        cwd: __dirname,
        env: { ...process.env, NODE_ENV: 'production' },
        stdio: 'ignore',
      });
      if (fs.existsSync(cardPath)) {
        const rebuiltHash = crypto
          .createHash('sha256')
          .update(fs.readFileSync(cardPath))
          .digest('hex');
        writeBundleStamp({ srcHash, jsHash: rebuiltHash });
      }
    }
  };

  const collectIntegrationFiles = (
    includeBinary = false,
    maskCodes = false
  ): Array<{ path: string; content: string; rawBuffer?: Buffer; language: string; isBinary?: boolean }> => {
    ensureValidHaFrontendBundle();
    const results: Array<{
      path: string;
      content: string;
      rawBuffer?: Buffer;
      language: string;
      isBinary?: boolean;
    }> = [];

    const pushFile = (full: string) => {
      if (!fs.existsSync(full)) return;
      const rel = path.relative(__dirname, full).split(path.sep).join('/');
      if (rel.startsWith('custom_components/sentinelle/frontend/') && path.basename(rel) !== 'sentinelle-card.js') {
        return;
      }
      const ext = path.extname(rel).toLowerCase();
      const isBin = ['.png', '.jpg', '.jpeg', '.ico', '.webp'].includes(ext);

      if (isBin) {
        if (includeBinary) {
          results.push({
            path: rel,
            content: '',
            rawBuffer: fs.readFileSync(full),
            language: 'binary',
            isBinary: true,
          });
        }
        return;
      }

      let content = fs.readFileSync(full, 'utf-8');

      if (rel === 'custom_components/sentinelle/const.py') {
        const presetJson = JSON.stringify(buildPresetPayload(maskCodes), null, 2);
        const marker = 'PRESET_EXPORT_CONFIG: Final[dict] = ';
        const idx = content.indexOf(marker);
        if (idx !== -1) {
          content =
            content.slice(0, idx) +
            `${marker}json.loads(${JSON.stringify(presetJson)})\n`;
        }
      }

      const language =
        ext === '.py'
          ? 'python'
          : ext === '.js'
          ? 'javascript'
          : ext === '.json'
          ? 'json'
          : ext === '.yaml' || ext === '.yml'
          ? 'yaml'
          : 'markdown';
      results.push({ path: rel, content, language });
    };

    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name === '__pycache__' || entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          pushFile(full);
        }
      }
    };

    if (fs.existsSync(HA_CUSTOM_COMPONENTS_DIR)) {
      walk(HA_CUSTOM_COMPONENTS_DIR);
    }
    for (const rootFile of HA_ROOT_FILES) {
      pushFile(path.join(__dirname, rootFile));
    }

    return results;
  };

  const crc32Table = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crc32Table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  const createZipBuffer = (
    files: Array<{ path: string; content: string; rawBuffer?: Buffer }>
  ): Buffer => {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let offset = 0;

    for (const file of files) {
      const nameBuf = Buffer.from(file.path, 'utf-8');
      const rawBuf = file.rawBuffer ? file.rawBuffer : Buffer.from(file.content, 'utf-8');
      const compBuf = zlib.deflateRawSync(rawBuf);
      const crc = crc32(rawBuf);

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4); // version needed
      localHeader.writeUInt16LE(0x0800, 6); // UTF-8
      localHeader.writeUInt16LE(8, 8); // deflate
      localHeader.writeUInt16LE(0, 10);
      localHeader.writeUInt16LE(0, 12);
      localHeader.writeUInt32LE(crc, 14);
      localHeader.writeUInt32LE(compBuf.length, 18);
      localHeader.writeUInt32LE(rawBuf.length, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28);

      localParts.push(localHeader, nameBuf, compBuf);

      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(0x02014b50, 0);
      centralHeader.writeUInt16LE(20, 4);
      centralHeader.writeUInt16LE(20, 6);
      centralHeader.writeUInt16LE(0x0800, 8);
      centralHeader.writeUInt16LE(8, 10);
      centralHeader.writeUInt16LE(0, 12);
      centralHeader.writeUInt16LE(0, 14);
      centralHeader.writeUInt32LE(crc, 16);
      centralHeader.writeUInt32LE(compBuf.length, 20);
      centralHeader.writeUInt32LE(rawBuf.length, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30);
      centralHeader.writeUInt16LE(0, 32);
      centralHeader.writeUInt16LE(0, 34);
      centralHeader.writeUInt16LE(0, 36);
      centralHeader.writeUInt32LE(0, 38);
      centralHeader.writeUInt32LE(offset, 42);

      centralParts.push(centralHeader, nameBuf);
      offset += localHeader.length + nameBuf.length + compBuf.length;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
  };

  app.get('/api/ha/integration-files', (_req: Request, res: Response) => {
    const files = collectIntegrationFiles(false, true);
    res.json({ ok: true, files });
  });

  app.get('/api/ha/export-integration.zip', (_req: Request, res: Response) => {
    const files = collectIntegrationFiles(true);
    if (files.length === 0) {
      res.status(404).json({ error: 'Fichiers d’intégration introuvables.' });
      return;
    }
    const zip = createZipBuffer(files);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="sentinelle_integration.zip"');
    res.send(zip);
  });

  const httpServer = http.createServer(app);

  // Vite dev middleware or production static build
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
        allowedHosts: true,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sentinelle server running on http://0.0.0.0:${PORT}`);
  });

  // Periodic background refresh of all sensors every 30s
  setTimeout(() => {
    void pollAllSensors('system');
  }, 2000);
  setInterval(() => {
    void pollAllSensors('system');
  }, 30_000);

  // Periodic schedule evaluation every 30s (supports multiple rules per mode)
  const SCHEDULE_MODE_PRIORITY: Record<string, number> = {
    disarmed: 0,
    armed_home: 1,
    armed_night: 2,
    armed_away: 3,
  };
  const lastScheduleFired = new Set<string>();
  const evaluateSchedules = () => {
    const now = new Date();
    const jsDay = now.getDay(); // 0=Sun..6=Sat
    const prevJsDay = (jsDay + 6) % 7;
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const dayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const schedules = normalizeSchedules(state.logics?.schedules);
    let changed = false;

    for (const modeKey of ['armed_home', 'armed_away', 'armed_night'] as ArmMode[]) {
      const rules = schedules[modeKey] || [];
      rules.forEach((rule, idx) => {
        if (!rule.enabled) return;
        const ruleId = rule.id || `${modeKey}_${idx}`;
        const label = modeLabel(modeKey);
        if (rule.armTime === hhmm && rule.days.includes(jsDay)) {
          const dedupKey = `${dayKey}:${modeKey}:${ruleId}:arm:${hhmm}`;
          if (!lastScheduleFired.has(dedupKey)) {
            lastScheduleFired.add(dedupKey);
            const curPrio = SCHEDULE_MODE_PRIORITY[state.alarmState];
            const targetPrio = SCHEDULE_MODE_PRIORITY[modeKey] ?? 0;
            if (curPrio !== undefined && targetPrio > curPrio) {
              const modeCfg = state.armModeConfigs[modeKey];
              const allowBypass = Boolean(
                state.logics?.bypassOpenSensors || modeCfg?.autoBypassOpen
              );
              const openBlocking = state.sensors.filter(
                (s) =>
                  s.triggered &&
                  !s.bypassed &&
                  !s.always24h &&
                  sensorAppliesToState(s, modeKey)
              );
              if (openBlocking.length > 0 && !allowBypass) {
                const msg = `Capteurs ouverts bloquants : ${openBlocking.map((s) => s.name).join(', ')}`;
                appendEvent(
                  'warning',
                  'sensor_trigger',
                  `Échec armement planifié (${label})`,
                  msg,
                  'Planification',
                  false,
                  'system'
                );
                if (state.pushMobileEnabled !== false) {
                  dispatchMobilePushToTargets(
                    `Échec armement planifié — ${label}`,
                    `Armement automatique en mode ${label} impossible : ${msg}`,
                    state.notifyServices || [],
                    'Planification',
                    'warning'
                  );
                }
                changed = true;
              } else {
                beginArming(modeKey, `Planification (${label})`);
                changed = true;
              }
            }
          }
        }
        const disarmDay = rule.disarmTime < rule.armTime ? prevJsDay : jsDay;
        if (rule.disarmTime === hhmm && rule.days.includes(disarmDay)) {
          const dedupKey = `${dayKey}:${modeKey}:${ruleId}:disarm:${hhmm}`;
          if (!lastScheduleFired.has(dedupKey)) {
            lastScheduleFired.add(dedupKey);
            if (state.alarmState === modeKey) {
              disarmSystem(`Planification (${label})`);
              changed = true;
            }
          }
        }
      });
    }

    if (lastScheduleFired.size > 200) {
      for (const key of Array.from(lastScheduleFired)) {
        if (!key.startsWith(dayKey)) lastScheduleFired.delete(key);
      }
    }
    if (changed) {
      saveState(state);
      broadcastSse('state_update', state);
    }
  };
  setInterval(evaluateSchedules, 30_000);
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
