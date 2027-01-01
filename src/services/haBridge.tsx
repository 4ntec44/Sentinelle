import React, { createContext, useContext } from 'react';
import type {
  AlarmEvent,
  AlarmSensor,
  AlarmState,
  AlarmSystemState,
  ArmMode,
  ArmModeConfig,
  CameraDevice,
  GuestCategory,
  GuestPinUser,
  HaAvailableEntity,
  HaScriptField,
  HaScriptOption,
  LanguageCode,
  PinUser,
  PushNotificationMode,
  SensorCategory,
  SensorModeBehavior,
  SirenDevice,
  SirenPolicy,
  TechnicalSubtype,
  TtsRule,
  TtsSpeaker,
  TtsTriggerEvent,
} from '../types/alarm';

export interface HassConnectionLike {
  subscribeEvents?: (callback: (ev: unknown) => void, eventType?: string) => Promise<() => void>;
}

export interface HassEntityState {
  entity_id: string;
  state: string;
  last_changed?: string;
  attributes: Record<string, unknown>;
}

export interface HassLike {
  states: Record<string, HassEntityState>;
  entities?: Record<string, { area_id?: string | null; device_id?: string | null }>;
  devices?: Record<string, { area_id?: string | null }>;
  areas?: Record<string, { name?: string }>;
  services?: Record<string, Record<string, unknown>>;
  config?: { version?: string; location_name?: string };
  user?: { is_admin?: boolean; is_owner?: boolean; name?: string };
  callWS: <T = unknown>(msg: Record<string, unknown>) => Promise<T>;
  fetchWithAuth?: (path: string, init?: RequestInit) => Promise<Response>;
  auth?: { data?: { access_token?: string } };
  callService: (
    domain: string,
    service: string,
    data?: Record<string, unknown>,
    target?: Record<string, unknown>
  ) => Promise<unknown>;
  connection?: HassConnectionLike;
}

export interface HaBridgeValue {
  isHaEmbedded: boolean;
  mode: 'panel' | 'card';
  hass: HassLike | null;
  narrow?: boolean;
  toggleMenu?: () => void;
  haError?: string | null;
  fetchState: () => Promise<AlarmSystemState | null>;
  callApi: (
    url: string,
    body?: unknown,
    method?: string
  ) => Promise<{ ok?: boolean; state?: AlarmSystemState }>;
  getCatalogEntities: () => {
    sensors: HaAvailableEntity[];
    speakers: HaAvailableEntity[];
    cameras: HaAvailableEntity[];
    sirens: HaAvailableEntity[];
    notifyDevices: HaAvailableEntity[];
    keypads: HaAvailableEntity[];
    scripts?: HaScriptOption[];
    automations?: HaAvailableEntity[];
  };
  subscribeUpdates: (onState: (next: AlarmSystemState) => void) => () => void;
}

const DEFAULT_TTS_LABELS: Record<TtsTriggerEvent, string> = {
  arming: 'Temporisation de sortie',
  armed: 'Système armé',
  disarmed: 'Système désarmé',
  opening_disarmed: 'Ouverture en mode désarmé',
  entry_delay: 'Délai d’entrée actif',
  intrusion: 'Alarme intrusion déclenchée',
  tamper: 'Sabotage détecté (24h)',
  technical: 'Alerte technique critique (24h)',
};

const HaBridgeContext = createContext<HaBridgeValue | null>(null);

export const HaBridgeProvider: React.FC<{
  value: HaBridgeValue | null;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <HaBridgeContext.Provider value={value}>{children}</HaBridgeContext.Provider>
);

export function useHaBridge(): HaBridgeValue | null {
  return useContext(HaBridgeContext);
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

const VALID_TECH_SUBTYPES = new Set<string>(['smoke', 'no_co', 'gas', 'flood']);

function resolveHaAreaName(
  hass: HassLike | null,
  entityId: string,
  attrs?: Record<string, unknown>
): string {
  if (hass) {
    const ent = hass.entities?.[entityId];
    const directAreaId = ent?.area_id;
    if (directAreaId && hass.areas?.[directAreaId]?.name) {
      return String(hass.areas[directAreaId].name);
    }
    const devId = ent?.device_id;
    if (devId && hass.devices?.[devId]?.area_id) {
      const devAreaId = String(hass.devices[devId].area_id);
      if (hass.areas?.[devAreaId]?.name) {
        return String(hass.areas[devAreaId].name);
      }
    }
  }
  if (attrs?.area_name && String(attrs.area_name).trim().toLowerCase() !== 'home assistant') {
    return String(attrs.area_name).trim();
  }
  return '';
}

function inferSensorClassification(
  deviceClass?: string,
  entityId?: string
): { category: SensorCategory; technicalSubtype?: TechnicalSubtype } {
  const dc = (deviceClass || '').toLowerCase();
  const id = (entityId || '').toLowerCase();

  if (dc === 'tamper' || id.includes('tamper') || id.includes('sabotage')) {
    return { category: 'tamper' };
  }
  if (dc === 'smoke' || id.includes('smoke') || id.includes('fumee')) {
    return { category: 'technical', technicalSubtype: 'smoke' };
  }
  if (dc === 'carbon_monoxide' || id.includes('_co') || id.includes('monoxyde')) {
    return { category: 'technical', technicalSubtype: 'no_co' };
  }
  if (dc === 'gas' || id.includes('gas') || id.includes('gaz')) {
    return { category: 'technical', technicalSubtype: 'gas' };
  }
  if (dc === 'moisture' || id.includes('flood') || id.includes('water') || id.includes('fuite')) {
    return { category: 'technical', technicalSubtype: 'flood' };
  }
  if (dc === 'heat' || dc === 'safety') {
    return { category: 'technical' };
  }
  if (
    ['motion', 'occupancy', 'presence', 'moving', 'vibration'].includes(dc) ||
    id.includes('motion') ||
    id.includes('mouvement') ||
    id.includes('pir')
  ) {
    return { category: 'motion' };
  }
  return { category: 'opening' };
}

export function readHaCatalogFromStates(hass: HassLike | null): {
  sensors: HaAvailableEntity[];
  speakers: HaAvailableEntity[];
  cameras: HaAvailableEntity[];
  sirens: HaAvailableEntity[];
  notifyDevices: HaAvailableEntity[];
  keypads: HaAvailableEntity[];
  scripts: HaScriptOption[];
  automations: HaAvailableEntity[];
} {
  if (!hass?.states) {
    return { sensors: [], speakers: [], cameras: [], sirens: [], notifyDevices: [], keypads: [], scripts: [], automations: [] };
  }
  const sensors: HaAvailableEntity[] = [];
  const speakers: HaAvailableEntity[] = [];
  const cameras: HaAvailableEntity[] = [];
  const sirens: HaAvailableEntity[] = [];
  const notifyDevices: HaAvailableEntity[] = [];
  const keypads: HaAvailableEntity[] = [];
  const automations: HaAvailableEntity[] = [];
  const scriptsMap = new Map<string, HaScriptOption>();

  for (const st of Object.values(hass.states)) {
    const entityId = st.entity_id;
    const domain = entityId.split('.')[0];
    const attrs = st.attributes || {};
    const name = String(attrs.friendly_name || entityId);
    const deviceClass = attrs.device_class ? String(attrs.device_class) : undefined;

    if (domain === 'binary_sensor' && !entityId.startsWith('binary_sensor.sentinelle_')) {
      const cls = inferSensorClassification(deviceClass, entityId);
      const areaName = resolveHaAreaName(hass, entityId, attrs);
      sensors.push({
        entityId,
        name,
        domain,
        state: st.state,
        deviceClass,
        room: areaName,
        category: cls.category,
        technicalSubtype: cls.technicalSubtype,
      });
    } else if (domain === 'media_player' || entityId.startsWith('notify.alexa_media')) {
      speakers.push({
        entityId,
        name,
        domain,
        state: st.state,
        room: resolveHaAreaName(hass, entityId, attrs) || 'Maison',
      });
    } else if (domain === 'camera') {
      cameras.push({
        entityId,
        name,
        domain,
        state: st.state,
        room: resolveHaAreaName(hass, entityId, attrs) || 'Domicile',
      });
    } else if (domain === 'siren') {
      sirens.push({
        entityId,
        name,
        domain,
        state: st.state,
        room: resolveHaAreaName(hass, entityId, attrs) || 'Maison',
      });
    } else if (
      (domain === 'alarm_control_panel' && entityId !== 'alarm_control_panel.sentinelle') ||
      (domain !== 'binary_sensor' &&
        (entityId.toLowerCase().includes('keypad') ||
          entityId.toLowerCase().includes('clavier') ||
          name.toLowerCase().includes('keypad') ||
          name.toLowerCase().includes('clavier')))
    ) {
      keypads.push({
        entityId,
        name,
        domain,
        state: st.state,
        room: resolveHaAreaName(hass, entityId, attrs) || 'Maison',
      });
    }
  }

  const notifyServicesObj = hass?.services?.notify;
  if (notifyServicesObj && typeof notifyServicesObj === 'object') {
    for (const [srvName, srvMeta] of Object.entries(notifyServicesObj)) {
      if (srvName.startsWith('mobile_app_')) {
        const metaObj = srvMeta && typeof srvMeta === 'object' ? (srvMeta as Record<string, unknown>) : {};
        const pretty = srvName
          .replace(/^mobile_app_/, '')
          .replace(/_/g, ' ')
          .replace(/\b\w/g, (ch) => ch.toUpperCase());
        notifyDevices.push({
          entityId: `notify.${srvName}`,
          name: String(metaObj.name || pretty),
          domain: 'notify',
          state: 'available',
          room: 'Application mobile',
        });
      }
    }
  }

  const liveScriptStates = new Map<string, (typeof hass.states)[string]>();
  for (const st of Object.values(hass.states)) {
    if (!st.entity_id.startsWith('script.')) continue;
    if (st.attributes?.restored === true) continue;
    liveScriptStates.set(st.entity_id, st);
  }
  const scriptServicesObj = hass?.services?.script;
  if (scriptServicesObj && typeof scriptServicesObj === 'object') {
    for (const [srvName, srvMeta] of Object.entries(scriptServicesObj)) {
      if (['turn_on', 'turn_off', 'toggle', 'reload'].includes(srvName)) continue;
      const eid = `script.${srvName}`;
      const st = liveScriptStates.get(eid);
      const rawSt = hass?.states?.[eid];
      if (!st && rawSt?.attributes?.restored === true) continue;
      const metaObj = srvMeta && typeof srvMeta === 'object' ? (srvMeta as Record<string, unknown>) : {};
      const friendlyName = String(
        st?.attributes?.friendly_name || metaObj.name || srvName.replace(/_/g, ' ')
      );
      const rawFields =
        metaObj.fields && typeof metaObj.fields === 'object'
          ? (metaObj.fields as Record<string, Record<string, unknown>>)
          : {};
      const fields: HaScriptField[] = Object.entries(rawFields).map(([fKey, fMeta]) => {
        const selector =
          fMeta?.selector && typeof fMeta.selector === 'object'
            ? (fMeta.selector as Record<string, Record<string, unknown>>)
            : {};
        let type: HaScriptField['type'] = 'text';
        let options: string[] | undefined;
        if (selector.boolean !== undefined) {
          type = 'boolean';
        } else if (selector.number !== undefined) {
          type = 'number';
        } else if (selector.select !== undefined && Array.isArray(selector.select.options)) {
          type = 'select';
          options = selector.select.options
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
      });
      scriptsMap.set(eid, { entityId: eid, name: friendlyName, fields });
    }
  }
  for (const st of Object.values(hass.states)) {
    if (st.entity_id.startsWith('script.')) {
      if (st.attributes?.restored === true) continue;
      if (!scriptsMap.has(st.entity_id)) {
        scriptsMap.set(st.entity_id, {
          entityId: st.entity_id,
          name: String(st.attributes?.friendly_name || st.entity_id),
          fields: [],
        });
      }
    } else if (st.entity_id.startsWith('automation.')) {
      automations.push({
        entityId: st.entity_id,
        name: String(st.attributes?.friendly_name || st.entity_id),
        domain: 'automation',
        state: st.state,
        room: resolveHaAreaName(hass, st.entity_id, st.attributes) || 'Automatisation',
      });
    }
  }
  const scripts = Array.from(scriptsMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  automations.sort((a, b) => a.name.localeCompare(b.name));

  sensors.sort((a, b) => a.name.localeCompare(b.name));
  speakers.sort((a, b) => a.name.localeCompare(b.name));
  cameras.sort((a, b) => a.name.localeCompare(b.name));
  sirens.sort((a, b) => a.name.localeCompare(b.name));
  notifyDevices.sort((a, b) => a.name.localeCompare(b.name));
  keypads.sort((a, b) => a.name.localeCompare(b.name));
  return { sensors, speakers, cameras, sirens, notifyDevices, keypads, scripts, automations };
}

export function mapHaPayloadToAlarmState(
  raw: Record<string, unknown>,
  hass: HassLike | null
): AlarmSystemState {
  const modeConfigsRaw = (raw.mode_configs as Record<string, Record<string, unknown>>) || {};
  const buildModeCfg = (mode: ArmMode, defaultLabel: string): ArmModeConfig => {
    const src = modeConfigsRaw[mode] || {};
    const catDefaults = (src.category_defaults as Record<string, SensorModeBehavior>) || {};
    return {
      mode,
      label: String(src.label || defaultLabel),
      description:
        mode === 'armed_home'
          ? 'Protection périmétrique active lorsque les occupants sont présents.'
          : mode === 'armed_night'
          ? 'Protection périmétrique nocturne des ouvertures pendant le sommeil.'
          : 'Protection complète de tous les capteurs.',
      enabled: true,
      exitDelaySec: Number(src.exit_delay ?? (mode === 'armed_night' ? 0 : 15)),
      entryDelaySec: Number(src.entry_delay ?? (mode === 'armed_night' ? 0 : 15)),
      sirenPolicy: (src.siren_policy as SirenPolicy) || 'all',
      autoBypassOpen: Boolean(src.auto_bypass_open ?? (mode === 'armed_night')),
      categoryDefaults: {
        opening: catDefaults.opening || 'delayed',
        motion: catDefaults.motion || (mode === 'armed_away' ? 'instant' : 'off'),
        tamper: catDefaults.tamper || 'instant',
        technical: catDefaults.technical || 'instant',
      },
    };
  };

  const armModeConfigs: Record<ArmMode, ArmModeConfig> = {
    armed_home: buildModeCfg('armed_home', 'Présent'),
    armed_away: buildModeCfg('armed_away', 'Absent'),
    armed_night: buildModeCfg('armed_night', 'Nuit'),
  };

  const sensorsRaw = Array.isArray(raw.sensors) ? (raw.sensors as Array<Record<string, unknown>>) : [];
  const sensors: AlarmSensor[] = sensorsRaw.map((s) => {
    const entityId = String(s.entity_id);
    const rules = (s.mode_rules as Record<string, SensorModeBehavior>) || {
      armed_home: 'delayed',
      armed_away: 'instant',
      armed_night: 'instant',
    };
    const cat = (s.category as SensorCategory) || 'opening';
    const always24h = cat === 'technical' || cat === 'tamper' ? true : Boolean(s.always_24h ?? false);
    const rawSub = s.technical_subtype ? String(s.technical_subtype) : '';
    const validSub =
      cat === 'technical' && VALID_TECH_SUBTYPES.has(rawSub)
        ? (rawSub as TechnicalSubtype)
        : undefined;
    const rawRoom = String(s.room || '').trim();
    const resolvedRoom =
      rawRoom && rawRoom.toLowerCase() !== 'home assistant'
        ? rawRoom
        : resolveHaAreaName(hass, entityId, hass?.states?.[entityId]?.attributes);
    const rawDeviceId = s.device_id
      ? String(s.device_id).trim()
      : s.deviceId
        ? String(s.deviceId).trim()
        : hass?.entities?.[entityId]?.device_id
          ? String(hass.entities[entityId].device_id).trim()
          : '';
    return {
      id: String(s.id || entityId),
      name: String(s.name || entityId),
      entityId,
      deviceId: rawDeviceId || undefined,
      room: resolvedRoom,
      category: cat,
      technicalSubtype: validSub,
      triggered: Boolean(s.open),
      tampered: cat === 'tamper' && Boolean(s.open),
      bypassed: Boolean(s.bypassed),
      armedInHome: always24h || rules.armed_home !== 'off',
      armedInNight: always24h || rules.armed_night !== 'off',
      armedInAway: always24h || rules.armed_away !== 'off',
      modeRules: always24h
        ? { armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' }
        : {
            armed_home: rules.armed_home || 'off',
            armed_away: rules.armed_away || 'instant',
            armed_night: rules.armed_night || 'off',
          },
      always24h,
      zoneId: s.zone_id ? String(s.zone_id) : s.zoneId ? String(s.zoneId) : undefined,
      battery:
        s.battery === null || s.battery === undefined || Number.isNaN(Number(s.battery))
          ? null
          : Number(s.battery),
      signalStrength:
        s.signal_strength === null ||
        s.signal_strength === undefined ||
        Number.isNaN(Number(s.signal_strength))
          ? null
          : Number(s.signal_strength),
      signalUnit: s.signal_unit ? String(s.signal_unit) : undefined,
      lastChanged: String(s.last_changed || raw.last_updated_at || new Date().toISOString()),
      online: s.online !== false,
    };
  });

  const camerasRaw = Array.isArray(raw.cameras_states)
    ? (raw.cameras_states as Array<Record<string, unknown>>)
    : [];
  const cameras: CameraDevice[] = camerasRaw.map((c) => {
    const entityId = String(c.entity_id);
    const liveState = hass?.states?.[entityId];
    const entityPicture =
      String(liveState?.attributes?.entity_picture || c.entity_picture || '');
    const accessToken = String(
      liveState?.attributes?.access_token || c.access_token || ''
    ).trim();
    const streamUrl = accessToken
      ? `/api/camera_proxy_stream/${entityId}?token=${encodeURIComponent(accessToken)}`
      : entityPicture.startsWith('/api/camera_proxy/')
      ? entityPicture.replace('/api/camera_proxy/', '/api/camera_proxy_stream/')
      : undefined;
    const recModesRaw = (c.recording_modes as Record<string, unknown>) || {};
    return {
      id: String(c.id || entityId),
      name: String(c.name || entityId),
      entityId,
      zone: String(c.zone || 'Domicile'),
      snapshotUrl: entityPicture,
      streamUrl,
      online: c.online !== false,
      motionDetected: Boolean(c.motion_detected),
      recording: Boolean(c.recording),
      nightVision: c.night_vision !== false,
      lastMotionAt: String(c.last_motion_at || new Date().toISOString()),
      recordingModes: {
        armed_home: Boolean(recModesRaw.armed_home),
        armed_away: recModesRaw.armed_away !== undefined ? Boolean(recModesRaw.armed_away) : true,
        armed_night: recModesRaw.armed_night !== undefined ? Boolean(recModesRaw.armed_night) : true,
        disarmed: Boolean(recModesRaw.disarmed),
      },
      captureMode:
        c.capture_mode === 'video' || c.capture_mode === 'snapshot' || c.capture_mode === 'both'
          ? c.capture_mode
          : 'both',
      motionSensorEntityId: c.motion_sensor_entity_id ? String(c.motion_sensor_entity_id) : undefined,
      fallbackRecordOnZoneAlarm: Boolean(c.fallback_record_on_zone_alarm ?? c.fallbackRecordOnZoneAlarm),
    };
  });

  const sirensRaw = Array.isArray(raw.sirens_detail)
    ? (raw.sirens_detail as Array<Record<string, unknown>>)
    : [];
  const sirens: SirenDevice[] = sirensRaw.map((sr) => ({
    id: String(sr.id || sr.entity_id),
    name: String(sr.name || sr.entity_id),
    entityId: String(sr.entity_id),
    location: sr.location === 'exterior' ? 'exterior' : 'interior',
    active: Boolean(sr.active),
    strobeActive: Boolean(sr.active),
    volumeDb: Number(sr.volume_db ?? 95),
    durationSec: Number(sr.duration_sec ?? 180),
    tamperOk: true,
    battery:
      sr.battery === null || sr.battery === undefined || Number.isNaN(Number(sr.battery))
        ? null
        : Number(sr.battery),
  }));

  const speakersRaw = Array.isArray(raw.speakers_detail)
    ? (raw.speakers_detail as Array<Record<string, unknown>>)
    : [];
  const speakers: TtsSpeaker[] = speakersRaw.map((sp) => ({
    id: String(sp.id || sp.entity_id),
    name: String(sp.name || sp.entity_id),
    entityId: String(sp.entity_id),
    platform: sp.platform === 'alexa' ? 'alexa' : 'google_home',
    room: String(sp.room || 'Maison'),
    enabled: sp.enabled !== false,
    volume: Number(sp.volume ?? 70),
  }));

  const ttsRulesRaw = (raw.tts_rules as Record<string, Record<string, unknown>>) || {};
  const ttsRules: TtsRule[] = (Object.keys(DEFAULT_TTS_LABELS) as TtsTriggerEvent[])
    .filter((evtKey) => ttsRulesRaw[evtKey] || evtKey !== 'opening_disarmed')
    .map((evtKey) => {
      const src = ttsRulesRaw[evtKey] || {};
      return {
        id: evtKey,
        event: evtKey,
        label: DEFAULT_TTS_LABELS[evtKey],
        enabled: src.enabled !== false,
        template: String(src.template || ''),
        speakerIds: speakers.filter((s) => s.enabled).map((s) => s.id),
      };
    });

  const pinUsersRaw = Array.isArray(raw.pin_users)
    ? (raw.pin_users as Array<Record<string, unknown>>)
    : [];
  const pinUsers: PinUser[] = pinUsersRaw.map((u, idx) => ({
    id: String(u.id || `pin_${idx}`),
    name: String(u.name || `Utilisateur ${idx + 1}`),
    code: '******',
    revealedCode: u.revealed_code ? String(u.revealed_code) : undefined,
    role: (u.role as PinUser['role']) || 'resident',
    active: u.active !== false,
    lastUsedAt: u.last_used_at ? String(u.last_used_at) : undefined,
  }));

  const guestUsersRaw = Array.isArray(raw.guest_users)
    ? (raw.guest_users as Array<Record<string, unknown>>)
    : [];
  const guestUsers: GuestPinUser[] = guestUsersRaw.map((g, idx) => ({
    id: String(g.id || `guest_${idx}`),
    name: String(g.name || `Invité ${idx + 1}`),
    code: '******',
    revealedCode: g.revealed_code ? String(g.revealed_code) : undefined,
    category: (g.category as GuestCategory) || 'friend',
    deleteAfterFirstDisarm: Boolean(g.delete_after_first_disarm ?? g.deleteAfterFirstDisarm),
    validFrom: String(g.valid_from || g.validFrom || ''),
    validTo: String(g.valid_to || g.validTo || ''),
    timeFrom: String(g.time_from || g.timeFrom || ''),
    timeTo: String(g.time_to || g.timeTo || ''),
    days: Array.isArray(g.days)
      ? g.days.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6)
      : [1, 2, 3, 4, 5, 6, 0],
    active: g.active !== false,
    createdAt: g.created_at ? String(g.created_at) : undefined,
    lastUsedAt: g.last_used_at ? String(g.last_used_at) : undefined,
  }));

  const guestAlertRecipients: string[] = Array.isArray(raw.guest_alert_recipients)
    ? raw.guest_alert_recipients.map((r) => String(r))
    : [];

  const duressRaw = (raw.duress_config as Record<string, unknown>) || {};
  const duressChannels = (duressRaw.alert_channels as Record<string, unknown>) || {};

  const rfidRaw = Array.isArray(raw.rfid_badges)
    ? (raw.rfid_badges as Array<Record<string, unknown>>)
    : [];
  const rfidBadges = rfidRaw.map((b, idx) => {
    const rawTarget = String(b.target_mode || b.targetMode || 'armed_away');
    const targetMode: ArmMode =
      rawTarget === 'armed_home' || rawTarget === 'armed_night' || rawTarget === 'armed_away'
        ? rawTarget
        : 'armed_away';
    return {
      id: String(b.id || `rfid_${idx}`),
      uid: String(b.uid || ''),
      label: String(b.label || `Badge ${idx + 1}`),
      userName: String(b.user_name || 'Résident'),
      targetMode,
      active: b.active !== false,
      scanCount: Number(b.scan_count ?? 0),
      lastScannedAt: b.last_scanned_at ? String(b.last_scanned_at) : undefined,
    };
  });

  const eventsRaw = Array.isArray(raw.events) ? (raw.events as Array<Record<string, unknown>>) : [];
  const events: AlarmEvent[] = eventsRaw.map((e, idx) => ({
    id: String(e.id || `evt_${idx}`),
    timestamp: String(e.timestamp || new Date().toISOString()),
    severity: (e.severity as AlarmEvent['severity']) || 'info',
    type: (e.type as AlarmEvent['type']) || 'state_change',
    title: String(e.title || ''),
    detail: String(e.detail || ''),
    source: String(e.source || 'Sentinelle'),
  }));

  const diagRaw = Array.isArray(raw.diagnostic_events)
    ? (raw.diagnostic_events as Array<Record<string, unknown>>)
    : [];
  const diagnosticEvents: AlarmEvent[] = diagRaw.map((e, idx) => ({
    id: String(e.id || `diag_${idx}`),
    timestamp: String(e.timestamp || new Date().toISOString()),
    severity: (e.severity as AlarmEvent['severity']) || 'info',
    type: (e.type as AlarmEvent['type']) || 'state_change',
    title: String(e.title || ''),
    detail: String(e.detail || ''),
    source: String(e.source || 'Sentinelle'),
  }));

  const lastSelftestRaw =
    raw.last_selftest && typeof raw.last_selftest === 'object'
      ? (raw.last_selftest as Record<string, unknown>)
      : null;
  const lastSelftest = lastSelftestRaw
    ? {
        timestamp: String(lastSelftestRaw.timestamp || new Date().toISOString()),
        status: (lastSelftestRaw.status === 'ok' ? 'ok' : 'warning') as 'ok' | 'warning',
        summary: String(lastSelftestRaw.summary || ''),
        offlineSensors: Array.isArray(lastSelftestRaw.offline_sensors)
          ? lastSelftestRaw.offline_sensors.map(String)
          : [],
        lowBatteries: Array.isArray(lastSelftestRaw.low_batteries)
          ? lastSelftestRaw.low_batteries.map(String)
          : [],
        unreachableCameras: Array.isArray(lastSelftestRaw.unreachable_cameras)
          ? lastSelftestRaw.unreachable_cameras.map(String)
          : [],
        unavailableSirens: Array.isArray(lastSelftestRaw.unavailable_sirens)
          ? lastSelftestRaw.unavailable_sirens.map(String)
          : [],
        storageIssues: Array.isArray(lastSelftestRaw.storage_issues)
          ? lastSelftestRaw.storage_issues.map(String)
          : [],
        pendingQueueCount: Number(lastSelftestRaw.pending_queue_count ?? 0),
      }
    : null;

  const powerRaw =
    raw.power_status && typeof raw.power_status === 'object'
      ? (raw.power_status as Record<string, unknown>)
      : {};
  const powerStatus = {
    entityId: String(powerRaw.entity_id || ''),
    batteryEntityId: String(powerRaw.battery_entity_id || ''),
    state: String(powerRaw.state || 'unknown'),
    onBattery: Boolean(powerRaw.on_battery),
    batteryPercent:
      typeof powerRaw.battery_percent === 'number' ? powerRaw.battery_percent : null,
    lastChangedAt: powerRaw.last_changed_at ? String(powerRaw.last_changed_at) : null,
  };

  const homeZoneId = String(raw.home_zone || 'zone.home');
  const haZones: HaAvailableEntity[] = [];
  const haPersons: HaAvailableEntity[] = [];
  const homeState = hass?.states?.[homeZoneId];
  const homeLat = typeof homeState?.attributes?.latitude === 'number' ? homeState.attributes.latitude : undefined;
  const homeLon = typeof homeState?.attributes?.longitude === 'number' ? homeState.attributes.longitude : undefined;

  if (hass?.states) {
    for (const st of Object.values(hass.states)) {
      if (st.entity_id.startsWith('zone.')) {
        haZones.push({
          entityId: st.entity_id,
          name: String(st.attributes?.friendly_name || st.entity_id),
          domain: 'zone',
          state: st.state,
          latitude: typeof st.attributes?.latitude === 'number' ? st.attributes.latitude : undefined,
          longitude: typeof st.attributes?.longitude === 'number' ? st.attributes.longitude : undefined,
          radiusMeters: typeof st.attributes?.radius === 'number' ? st.attributes.radius : undefined,
        });
      } else if (st.entity_id.startsWith('person.')) {
        const simulatedMap = (raw.simulated_persons as Record<string, string>) || {};
        const simState = simulatedMap[st.entity_id];
        const effectiveState = simState ? simState : st.state;
        const pLat = typeof st.attributes?.latitude === 'number' ? st.attributes.latitude : undefined;
        const pLon = typeof st.attributes?.longitude === 'number' ? st.attributes.longitude : undefined;
        const rawDist =
          pLat !== undefined && pLon !== undefined && homeLat !== undefined && homeLon !== undefined
            ? haversineMeters(pLat, pLon, homeLat, homeLon)
            : undefined;
        const distanceMeters = simState
          ? simState === 'home'
            ? 10
            : Math.max(
                500,
                Number(((raw.logics as Record<string, unknown>) || {}).geo_reminder_distance_meters ?? 250) + 150
              )
          : rawDist;
        haPersons.push({
          entityId: st.entity_id,
          name: String(st.attributes?.friendly_name || st.entity_id),
          domain: 'person',
          state: effectiveState,
          latitude: pLat,
          longitude: pLon,
          distanceMeters,
          simulated: Boolean(simState),
        });
      }
    }
  }

  const personsDetailRaw = Array.isArray(raw.persons_detail)
    ? (raw.persons_detail as Array<Record<string, unknown>>)
    : [];
  if (personsDetailRaw.length > 0) {
    const byId = new Map(haPersons.map((p) => [p.entityId, p]));
    for (const item of personsDetailRaw) {
      const entityId = String(item.entity_id || '');
      if (!entityId) continue;
      const existing = byId.get(entityId);
      const effectiveState = String(item.state || existing?.state || 'not_home');
      const simDist =
        typeof item.distance_meters === 'number' ? item.distance_meters : existing?.distanceMeters;
      const simulated =
        item.simulated !== undefined ? Boolean(item.simulated) : existing?.simulated;
      const atHome =
        typeof item.at_home === 'boolean' ? item.at_home : existing?.atHome;
      if (existing) {
        existing.state = effectiveState;
        existing.distanceMeters = simDist;
        existing.simulated = simulated;
        existing.atHome = atHome;
      } else {
        haPersons.push({
          entityId,
          name: String(item.name || entityId),
          domain: 'person',
          state: effectiveState,
          distanceMeters: simDist,
          simulated,
          atHome,
        });
      }
    }
  }

  const logicsRaw = (raw.logics as Record<string, unknown>) || {};
  const alarmState = (raw.alarm_state as AlarmState) || 'disarmed';

  return {
    alarmState,
    targetMode: (raw.target_mode as ArmMode | null) || null,
    countdownRemaining: Number(raw.countdown_remaining ?? 0),
    exitDelaySec: armModeConfigs.armed_away.exitDelaySec,
    entryDelaySec: armModeConfigs.armed_away.entryDelaySec,
    armModeConfigs,
    triggerReason: raw.trigger_reason ? String(raw.trigger_reason) : null,
    triggerZoneId: raw.trigger_zone_id ? String(raw.trigger_zone_id) : null,
    triggerZoneName: raw.trigger_zone_name ? String(raw.trigger_zone_name) : null,
    zoneStates: (() => {
      const out: Record<string, {
        id: string;
        name: string;
        alarmState: AlarmState;
        targetMode: ArmMode | null;
        countdownRemaining: number;
        triggerReason: string | null;
        lastUpdatedAt: string;
      }> = {};
      const zsRaw = (raw.zone_states && typeof raw.zone_states === 'object'
        ? (raw.zone_states as Record<string, Record<string, unknown>>)
        : {});
      for (const [zid, z] of Object.entries(zsRaw)) {
        if (!z || typeof z !== 'object') continue;
        out[zid] = {
          id: String(z.id || zid),
          name: String(z.name || zid),
          alarmState: ((z.alarm_state || z.alarmState) as AlarmState) || 'disarmed',
          targetMode: ((z.target_mode ?? z.targetMode) as ArmMode | null) || null,
          countdownRemaining: Number(z.countdown_remaining ?? z.countdownRemaining ?? 0),
          triggerReason: z.trigger_reason ? String(z.trigger_reason) : z.triggerReason ? String(z.triggerReason) : null,
          lastUpdatedAt: String(z.last_updated_at || z.lastUpdatedAt || new Date().toISOString()),
        };
      }
      return out;
    })(),
    lastUpdatedAt: String(raw.last_updated_at || new Date().toISOString()),
    lastAuthBy: raw.last_auth_by ? String(raw.last_auth_by) : null,
    isAdmin:
      raw.is_admin !== undefined
        ? Boolean(raw.is_admin)
        : Boolean(hass?.user?.is_admin ?? true),
    language: (raw.language as LanguageCode) || 'fr',
    pushMobileEnabled: raw.push_enabled !== false,
    pushNotificationMode:
      raw.push_notification_mode === 'custom_script'
        ? ('custom_script' as PushNotificationMode)
        : ('default' as PushNotificationMode),
    pushCustomScriptEntityId: raw.push_custom_script_entity_id
      ? String(raw.push_custom_script_entity_id)
      : '',
    pushCustomScriptParams:
      raw.push_custom_script_params && typeof raw.push_custom_script_params === 'object'
        ? (raw.push_custom_script_params as Record<string, unknown>)
        : {},
    availableScripts: Array.isArray(raw.available_scripts)
      ? (raw.available_scripts as Array<Record<string, unknown>>).map((sc) => ({
          entityId: String(sc.entity_id || ''),
          name: String(sc.name || sc.entity_id || ''),
          fields: Array.isArray(sc.fields)
            ? (sc.fields as Array<Record<string, unknown>>).map((f) => ({
                name: String(f.name || ''),
                label: String(f.label || f.name || ''),
                description: f.description ? String(f.description) : undefined,
                required: Boolean(f.required),
                defaultValue:
                  f.default_value !== undefined && f.default_value !== null
                    ? String(f.default_value)
                    : f.defaultValue !== undefined && f.defaultValue !== null
                    ? String(f.defaultValue)
                    : undefined,
                options: Array.isArray(f.options) ? f.options.map(String) : undefined,
                type:
                  f.type === 'boolean' || f.type === 'number' || f.type === 'select'
                    ? f.type
                    : 'text',
              }))
            : [],
        }))
      : [],
    availableAutomations: Array.isArray(raw.available_automations)
      ? (raw.available_automations as Array<Record<string, unknown>>).map((au) => ({
          entityId: String(au.entity_id || ''),
          name: String(au.name || au.entity_id || ''),
          domain: 'automation',
          state: String(au.state || 'on'),
          room: au.room ? String(au.room) : 'Automatisation',
        }))
      : [],
    notifyServices: Array.isArray(raw.notify_services)
      ? raw.notify_services.map((s) => String(s))
      : [],
    availableNotifyServices: Array.isArray(raw.available_notify_services)
      ? (raw.available_notify_services as Array<Record<string, unknown>>).map((n) => ({
          entityId: String(n.entity_id || ''),
          name: String(n.name || n.entity_id || ''),
          domain: 'notify',
          state: 'available',
          room: 'Application mobile',
        }))
      : [],
    physicalKeypadsEnabled: Boolean(raw.physical_keypads_enabled),
    selectedKeypads: Array.isArray(raw.selected_keypads)
      ? raw.selected_keypads.map((k) => String(k))
      : [],
    availableKeypads: Array.isArray(raw.available_keypads)
      ? (raw.available_keypads as Array<Record<string, unknown>>).map((k) => ({
          entityId: String(k.entity_id || ''),
          name: String(k.name || k.entity_id || ''),
          domain: String(k.domain || 'alarm_control_panel'),
          state: String(k.state || 'disarmed'),
          room: String(k.room || 'Maison'),
        }))
      : [],
    storageConfig: (() => {
      const sc = (raw.storage_config as Record<string, Record<string, unknown>>) || {};
      const local = sc.local || {};
      const webdav = sc.webdav || {};
      const ftp = sc.ftp || {};
      const samba = sc.samba || {};
      const mapRetention = (src: Record<string, unknown>, defaultDeleteOnMediaDelete = false) => ({
        maxFiles: Number(src.max_files ?? src.maxFiles ?? 200),
        maxSizeMb: Number(src.max_size_mb ?? src.maxSizeMb ?? 1024),
        maxTriggerMinutes: Number(src.max_trigger_minutes ?? src.maxTriggerMinutes ?? 10),
        maxRetentionDays: Number(src.max_retention_days ?? src.maxRetentionDays ?? 30),
        deleteOnMediaDelete:
          src.delete_on_media_delete !== undefined || src.deleteOnMediaDelete !== undefined
            ? Boolean(src.delete_on_media_delete ?? src.deleteOnMediaDelete)
            : defaultDeleteOnMediaDelete,
      });
      return {
        local: {
          enabled: Boolean(local.enabled),
          folder: String(local.folder || '/media/sentinelle'),
          ...mapRetention(local, true),
        },
        webdav: {
          enabled: Boolean(webdav.enabled),
          url: String(webdav.url || ''),
          username: String(webdav.username || ''),
          password: '',
          hasPassword: Boolean(webdav.has_password ?? webdav.hasPassword),
          remoteFolder: String(webdav.remote_folder || webdav.remoteFolder || '/sentinelle'),
          verifySsl: webdav.verify_ssl === undefined && webdav.verifySsl === undefined
            ? true
            : Boolean(webdav.verify_ssl ?? webdav.verifySsl),
          ...mapRetention(webdav, false),
        },
        ftp: {
          enabled: Boolean(ftp.enabled),
          host: String(ftp.host || ''),
          port: Number(ftp.port || 21),
          username: String(ftp.username || ''),
          password: '',
          hasPassword: Boolean(ftp.has_password ?? ftp.hasPassword),
          remoteFolder: String(ftp.remote_folder || ftp.remoteFolder || '/sentinelle'),
          ...mapRetention(ftp, false),
        },
        samba: {
          enabled: Boolean(samba.enabled),
          host: String(samba.host || ''),
          port: Number(samba.port || 445),
          share: String(samba.share || ''),
          domain: String(samba.domain || ''),
          username: String(samba.username || ''),
          password: '',
          hasPassword: Boolean(samba.has_password ?? samba.hasPassword),
          remoteFolder: String(samba.remote_folder || samba.remoteFolder || '/sentinelle'),
          ...mapRetention(samba, false),
        },
      };
    })(),
    availableStorageFolders: Array.isArray(raw.available_storage_folders)
      ? raw.available_storage_folders.map(String)
      : ['/media/sentinelle', '/media', '/share/sentinelle', '/share', '/backup'],
    mqttConfig: (() => {
      const m = (raw.mqtt_config && typeof raw.mqtt_config === 'object'
        ? (raw.mqtt_config as Record<string, unknown>)
        : {}) as Record<string, unknown>;
      const base = String(m.base_topic ?? m.baseTopic ?? 'sentinelle/alarm').replace(/^\/+|\/+$/g, '') || 'sentinelle/alarm';
      const q = Number(m.qos ?? 1);
      return {
        enabled: Boolean(m.enabled),
        host: String(m.host || ''),
        port: Number(m.port || (m.use_tls || m.useTls ? 8883 : 1883)),
        useTls: Boolean(m.use_tls ?? m.useTls),
        verifySsl: m.verify_ssl === undefined && m.verifySsl === undefined ? true : Boolean(m.verify_ssl ?? m.verifySsl),
        username: String(m.username || ''),
        password: '',
        hasPassword: Boolean(m.has_password ?? m.hasPassword),
        clientId: String(m.client_id ?? m.clientId ?? 'sentinelle_alarm'),
        baseTopic: base,
        stateTopic: String(m.state_topic ?? m.stateTopic ?? `${base}/state`),
        commandTopic: String(m.command_topic ?? m.commandTopic ?? `${base}/set`),
        availabilityTopic: String(m.availability_topic ?? m.availabilityTopic ?? `${base}/status`),
        retain: m.retain === undefined ? true : Boolean(m.retain),
        qos: (q === 0 || q === 1 || q === 2 ? q : 1) as 0 | 1 | 2,
        publishDetails: m.publish_details === undefined && m.publishDetails === undefined ? true : Boolean(m.publish_details ?? m.publishDetails),
        requirePin: m.require_pin === undefined && m.requirePin === undefined ? true : Boolean(m.require_pin ?? m.requirePin),
        allowArm: m.allow_arm === undefined && m.allowArm === undefined ? true : Boolean(m.allow_arm ?? m.allowArm),
        allowDisarm: m.allow_disarm === undefined && m.allowDisarm === undefined ? true : Boolean(m.allow_disarm ?? m.allowDisarm),
        allowPanic: m.allow_panic === undefined && m.allowPanic === undefined ? true : Boolean(m.allow_panic ?? m.allowPanic),
        homeAssistantDiscovery: Boolean(m.home_assistant_discovery ?? m.homeAssistantDiscovery),
        discoveryPrefix: String(m.discovery_prefix ?? m.discoveryPrefix ?? 'homeassistant'),
        connected: Boolean(m.connected),
        lastError: m.last_error ? String(m.last_error) : null,
        lastPublishedAt: m.last_published_at ? String(m.last_published_at) : null,
      };
    })(),
    zoneEntities: Array.isArray(raw.zone_entities)
      ? (raw.zone_entities as Array<Record<string, unknown>>)
          .map((ze) => ({
            zoneId: String(ze.zone_id || 'global'),
            name: String(ze.name || ze.zone_id || 'Globale'),
            entityId: String(ze.entity_id || 'alarm_control_panel.sentinelle'),
            isGlobal: Boolean(ze.is_global),
          }))
          .filter((ze) => ze.entityId)
      : undefined,
    zonesAndPersons: {
      homeZoneId,
      selectedZones: Array.isArray(raw.zones) ? raw.zones.map(String) : [homeZoneId],
      alarmZones: Array.isArray(raw.alarm_zones)
        ? (raw.alarm_zones as Array<Record<string, unknown>>)
            .map((z) => ({ id: String(z.id || '').trim(), name: String(z.name || '').trim() }))
            .filter((z) => z.id && z.name)
        : [
            { id: 'zone_maison', name: 'Maison' },
            { id: 'zone_garage', name: 'Garage' },
            { id: 'zone_jardin', name: 'Jardin' },
          ],
      selectedPersons: Array.isArray(raw.persons) ? raw.persons.map(String) : [],
    },
    logics: {
      intrusionConfirmationEnabled: Boolean(logicsRaw.intrusion_confirmation_enabled),
      intrusionConfirmationDelaySec: Number(logicsRaw.intrusion_confirmation_delay_sec ?? 30),
      bypassOpenSensors: Boolean(logicsRaw.bypass_open_sensors),
      disarmAfterTrigger: Boolean(logicsRaw.disarm_after_trigger),
      geoAutoArmEnabled: Boolean(logicsRaw.geo_auto_arm_enabled),
      geoReminderDistanceMeters: Number(logicsRaw.geo_reminder_distance_meters ?? 250),
      geoAutoDisarmEnabled: Boolean(logicsRaw.geo_auto_disarm_enabled),
      geoLeaveNotifyEnabled: Boolean(logicsRaw.geo_leave_notify_enabled),
      jammingDetectionEnabled: logicsRaw.jamming_detection_enabled !== false,
      jammingThresholdCount: Number(logicsRaw.jamming_threshold_count ?? 8),
      jammingThresholdPercent: Number(logicsRaw.jamming_threshold_percent ?? 0),
      jammingTriggerAlarmWhenArmed: Boolean(logicsRaw.jamming_trigger_alarm_when_armed),
      powerMonitorEntityId: String(logicsRaw.power_monitor_entity_id || ''),
      powerMonitorBatteryEntityId: String(logicsRaw.power_monitor_battery_entity_id || ''),
      heartbeatEnabled: Boolean(logicsRaw.heartbeat_enabled),
      heartbeatIntervalHours: Number(logicsRaw.heartbeat_interval_hours ?? 24),
      weeklySelftestEnabled: Boolean(logicsRaw.weekly_selftest_enabled),
      weeklySelftestDay: Number(logicsRaw.weekly_selftest_day ?? 0),
      weeklySelftestTime: String(logicsRaw.weekly_selftest_time || '10:00'),
      schedules: (() => {
        const sRaw = (logicsRaw.schedules as Record<string, unknown>) || {};
        const parseSchedList = (m: ArmMode, defArm: string, defDisarm: string, defDays: number[]) => {
          const entry = sRaw[m];
          const toObj = (rawItem: unknown, idx: number) => {
            const item = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as Record<string, unknown>;
            return {
              id: typeof item.id === 'string' && item.id ? item.id : `${m}_${idx + 1}`,
              enabled: Boolean(item.enabled),
              armTime:
                typeof item.armTime === 'string'
                  ? item.armTime
                  : typeof item.arm_time === 'string'
                  ? item.arm_time
                  : defArm,
              disarmTime:
                typeof item.disarmTime === 'string'
                  ? item.disarmTime
                  : typeof item.disarm_time === 'string'
                  ? item.disarm_time
                  : defDisarm,
              days: Array.isArray(item.days)
                ? item.days.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6)
                : [...defDays],
            };
          };
          if (Array.isArray(entry)) {
            return entry.map((it, idx) => toObj(it, idx));
          }
          if (entry && typeof entry === 'object') {
            return [toObj(entry, 0)];
          }
          return [{ id: `${m}_1`, enabled: false, armTime: defArm, disarmTime: defDisarm, days: [...defDays] }];
        };
        return {
          armed_home: parseSchedList('armed_home', '22:00', '07:00', [1, 2, 3, 4, 5, 6, 0]),
          armed_away: parseSchedList('armed_away', '08:30', '18:00', [1, 2, 3, 4, 5]),
          armed_night: parseSchedList('armed_night', '23:00', '06:30', [1, 2, 3, 4, 5]),
        };
      })(),
      triggerActions: Array.isArray(logicsRaw.trigger_actions)
        ? (logicsRaw.trigger_actions as Array<Record<string, unknown>>)
            .map((a, idx) => {
              const eid = String(a.entity_id || a.entityId || '').trim();
              if (!eid.startsWith('automation.') && !eid.startsWith('script.')) return null;
              const rawEvent = String(a.event || 'triggered').trim();
              const validEvents = ['armed', 'disarmed', 'triggered', 'trigger_cleared', 'arm_failed', 'exit_delay', 'entry_delay'];
              const event = (validEvents.includes(rawEvent) ? rawEvent : 'triggered') as
                | 'armed'
                | 'disarmed'
                | 'triggered'
                | 'trigger_cleared'
                | 'arm_failed'
                | 'exit_delay'
                | 'entry_delay';
              const rawZones = a.zone_ids ?? a.zoneIds;
              const zoneIds = Array.isArray(rawZones) ? rawZones.map(String).filter(Boolean) : [];
              const rawModes = a.modes;
              const modes = Array.isArray(rawModes)
                ? rawModes.map(String).filter((m) => m === 'armed_home' || m === 'armed_away' || m === 'armed_night') as ArmMode[]
                : [];
              return {
                id: String(a.id || `act_${idx}`),
                event,
                zoneIds,
                modes,
                entityId: eid,
                name: String(a.name || eid),
                type: (eid.startsWith('automation.') ? 'automation' : 'script') as 'automation' | 'script',
                enabled: a.enabled !== false,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : [],
    },
    haZones,
    haPersons,
    sensors,
    cameras,
    sirens,
    speakers,
    ttsRules,
    pinUsers,
    guestUsers,
    guestAlertRecipients,
    duressConfig: {
      enabled: Boolean(duressRaw.enabled),
      code: '******',
      alertChannels: {
        push: duressChannels.push !== false,
        other: Boolean(duressChannels.other),
      },
      otherNote: String(duressRaw.other_note || ''),
    },
    rfidBadges,
    events,
    diagnosticEvents,
    pendingQueueCount: Number(raw.pending_queue_count ?? 0),
    lastSelftest,
    powerStatus,
    haConfig: {
      url: typeof window !== 'undefined' ? window.location.origin : '',
      hasToken: true,
      alarmEntityId: 'alarm_control_panel.sentinelle',
      connected: true,
      lastSyncAt: String(raw.last_updated_at || new Date().toISOString()),
      haVersion: String(raw.ha_version || hass?.config?.version || 'Home Assistant'),
    },
  };
}

export async function dispatchHaApiCall(
  hass: HassLike,
  url: string,
  body?: unknown,
  method = 'POST'
): Promise<{ ok: boolean; state: AlarmSystemState }> {
  const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  let action = '';
  let payload: Record<string, unknown> = obj;

  if (url === '/api/alarm/pin-action') {
    action = 'pin_action';
  } else if (url === '/api/alarm/panic') {
    action = 'trigger_panic';
  } else if (url === '/api/alarm/rfid-scan') {
    action = 'rfid_scan';
  } else if (url === '/api/alarm/delays') {
    action = 'update_delays';
  } else if (url === '/api/sirens/silence-all') {
    action = 'silence_sirens';
  } else if (url === '/api/sensors/poll') {
    const raw = await hass.callWS<Record<string, unknown>>({ type: 'sentinelle/get_state' });
    return { ok: true, state: mapHaPayloadToAlarmState(raw, hass) };
  } else if (url === '/api/sensors' && method === 'POST') {
    action = 'add_sensor';
  } else if (url.startsWith('/api/sensors/') && method === 'DELETE') {
    action = 'delete_sensor';
    payload = { id: decodeURIComponent(url.replace('/api/sensors/', '')) };
  } else if (url.match(/^\/api\/sensors\/(.+)\/trigger$/)) {
    const m = url.match(/^\/api\/sensors\/(.+)\/trigger$/);
    action = 'trigger_sensor';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/sensors\/(.+)\/bypass$/)) {
    const m = url.match(/^\/api\/sensors\/(.+)\/bypass$/);
    action = 'bypass_sensor';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/sensors\/(.+)\/mode-rules$/)) {
    const m = url.match(/^\/api\/sensors\/(.+)\/mode-rules$/);
    action = 'update_sensor_mode_rules';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/sensors\/(.+)\/zone$/)) {
    const m = url.match(/^\/api\/sensors\/(.+)\/zone$/);
    action = 'update_sensor_zone';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/zones\/([^/]+)\/arm$/)) {
    const m = url.match(/^\/api\/zones\/([^/]+)\/arm$/);
    action = 'arm_zone';
    payload = { zoneId: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/zones\/([^/]+)\/disarm$/)) {
    const m = url.match(/^\/api\/zones\/([^/]+)\/disarm$/);
    action = 'disarm_zone';
    payload = { zoneId: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/sensors\/(.+)\/toggle-online$/)) {
    const raw = await hass.callWS<Record<string, unknown>>({ type: 'sentinelle/get_state' });
    return { ok: true, state: mapHaPayloadToAlarmState(raw, hass) };
  } else if (url.match(/^\/api\/modes\/([^/]+)\/apply-category$/)) {
    const m = url.match(/^\/api\/modes\/([^/]+)\/apply-category$/);
    action = 'apply_category_rule';
    payload = { mode: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/modes\/([^/]+)$/)) {
    const m = url.match(/^\/api\/modes\/([^/]+)$/);
    action = 'update_mode_config';
    payload = { mode: decodeURIComponent(m![1]), ...obj };
  } else if (url === '/api/pins' && method === 'POST') {
    action = 'add_pin';
  } else if (url.match(/^\/api\/pins\/(.+)\/toggle$/)) {
    const m = url.match(/^\/api\/pins\/(.+)\/toggle$/);
    action = 'toggle_pin';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/pins\/([^/]+)$/) && method === 'POST') {
    const m = url.match(/^\/api\/pins\/([^/]+)$/);
    action = 'update_pin';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url.startsWith('/api/pins/') && method === 'DELETE') {
    action = 'delete_pin';
    payload = { id: decodeURIComponent(url.replace('/api/pins/', '')) };
  } else if (url === '/api/guests/recipients') {
    action = 'update_guest_recipients';
  } else if (url === '/api/guests' && method === 'POST') {
    action = 'add_guest';
  } else if (url.match(/^\/api\/guests\/([^/]+)$/) && method === 'DELETE') {
    const m = url.match(/^\/api\/guests\/([^/]+)$/);
    action = 'delete_guest';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/guests\/([^/]+)$/) && method === 'POST') {
    const m = url.match(/^\/api\/guests\/([^/]+)$/);
    action = 'update_guest';
    payload = { id: decodeURIComponent(m![1]), patch: obj };
  } else if (url === '/api/duress') {
    action = 'update_duress';
  } else if (url === '/api/rfid' && method === 'POST') {
    action = 'add_rfid';
  } else if (url.match(/^\/api\/rfid\/(.+)\/toggle$/)) {
    const m = url.match(/^\/api\/rfid\/(.+)\/toggle$/);
    action = 'toggle_rfid';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/rfid\/([^/]+)$/) && method === 'POST') {
    const m = url.match(/^\/api\/rfid\/([^/]+)$/);
    action = 'update_rfid';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url.startsWith('/api/rfid/') && method === 'DELETE') {
    action = 'delete_rfid';
    payload = { id: decodeURIComponent(url.replace('/api/rfid/', '')) };
  } else if (url === '/api/tts/speakers' && method === 'POST') {
    action = 'add_speaker';
  } else if (url.match(/^\/api\/tts\/speakers\/(.+)$/) && method === 'DELETE') {
    const m = url.match(/^\/api\/tts\/speakers\/(.+)$/);
    action = 'delete_speaker';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/tts\/speakers\/(.+)$/)) {
    const m = url.match(/^\/api\/tts\/speakers\/(.+)$/);
    action = 'update_speaker';
    payload = { id: decodeURIComponent(m![1]), patch: obj };
  } else if (url.match(/^\/api\/tts\/rules\/(.+)$/)) {
    const m = url.match(/^\/api\/tts\/rules\/(.+)$/);
    action = 'update_tts_rule';
    payload = { id: decodeURIComponent(m![1]), patch: obj };
  } else if (url === '/api/tts/announce') {
    action = 'announce_tts';
  } else if (url.match(/^\/api\/cameras\/(.+)\/test-recording$/)) {
    const m = url.match(/^\/api\/cameras\/(.+)\/test-recording$/);
    action = 'test_camera_recording';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/cameras\/(.+)\/toggle$/)) {
    const m = url.match(/^\/api\/cameras\/(.+)\/toggle$/);
    action = 'toggle_camera';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url === '/api/cameras' && method === 'POST') {
    action = 'add_camera';
    payload = obj;
  } else if (url.match(/^\/api\/cameras\/([^/]+)$/) && method === 'DELETE') {
    const m = url.match(/^\/api\/cameras\/([^/]+)$/);
    action = 'delete_camera';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/cameras\/([^/]+)$/) && method === 'POST') {
    const m = url.match(/^\/api\/cameras\/([^/]+)$/);
    action = 'update_camera';
    payload = { id: decodeURIComponent(m![1]), patch: obj };
  } else if (url === '/api/sirens' && method === 'POST') {
    action = 'add_siren';
    payload = obj;
  } else if (url.match(/^\/api\/sirens\/([^/]+)$/) && method === 'DELETE') {
    const m = url.match(/^\/api\/sirens\/([^/]+)$/);
    action = 'delete_siren';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/sirens\/([^/]+)$/) && method === 'POST') {
    const m = url.match(/^\/api\/sirens\/([^/]+)$/);
    action = 'update_siren';
    payload = { id: decodeURIComponent(m![1]), patch: obj };
  } else if (url.match(/^\/api\/sirens\/(.+)\/toggle$/)) {
    const m = url.match(/^\/api\/sirens\/(.+)\/toggle$/);
    action = 'toggle_siren';
    payload = { id: decodeURIComponent(m![1]) };
  } else if (url.match(/^\/api\/sirens\/(.+)\/duration$/)) {
    const m = url.match(/^\/api\/sirens\/(.+)\/duration$/);
    action = 'update_siren_duration';
    payload = { id: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/ha\/persons\/([^/?]+)\/simulate\/?(?:\?.*)?$/)) {
    const m = url.match(/^\/api\/ha\/persons\/([^/?]+)\/simulate\/?(?:\?.*)?$/);
    action = 'simulate_person';
    payload = { entityId: decodeURIComponent(m![1]), ...obj };
  } else if (url.match(/^\/api\/ha\/persons\/([^/?]+)\/reset-simulation\/?(?:\?.*)?$/)) {
    const m = url.match(/^\/api\/ha\/persons\/([^/?]+)\/reset-simulation\/?(?:\?.*)?$/);
    action = 'clear_person_simulation';
    payload = { entityId: decodeURIComponent(m![1]) };
  } else if (url === '/api/zones-persons') {
    action = 'update_zones_persons';
  } else if (url === '/api/logics') {
    action = 'update_logics';
  } else if (url === '/api/logics/trigger-actions/test') {
    action = 'test_trigger_action';
  } else if (url === '/api/keypads/config') {
    action = 'update_keypads_config';
  } else if (url === '/api/storage/config') {
    action = 'update_storage_config';
  } else if (url === '/api/storage/test') {
    action = 'test_storage';
  } else if (url === '/api/mqtt/config') {
    action = 'update_mqtt_config';
  } else if (url === '/api/mqtt/test') {
    action = 'test_mqtt';
  } else if (url === '/api/mqtt/publish') {
    action = 'publish_mqtt';
  } else if (url === '/api/push/config') {
    action = 'update_push_config';
  } else if (url === '/api/push/test') {
    action = 'test_push';
  } else if (url === '/api/interface/language') {
    action = 'set_language';
  } else if (url === '/api/events/clear') {
    action = 'clear_events';
  } else if (url === '/api/diagnostics/clear') {
    action = 'clear_diagnostic_events';
  } else if (url === '/api/network-queue/flush') {
    action = 'flush_network_queue';
  } else if (url === '/api/selftest') {
    action = 'run_selftest';
  } else if (url === '/api/journal/export') {
    action = 'export_security_journal';
  } else if (url === '/api/ha/sync') {
    const raw = await hass.callWS<Record<string, unknown>>({ type: 'sentinelle/get_state' });
    return { ok: true, state: mapHaPayloadToAlarmState(raw, hass) };
  }

  try {
    if (!action) {
      const raw = await hass.callWS<Record<string, unknown>>({ type: 'sentinelle/get_state' });
      return { ok: true, state: mapHaPayloadToAlarmState(raw, hass) };
    }

    const raw = await hass.callWS<Record<string, unknown>>({
      type: 'sentinelle/ui_action',
      action,
      payload,
    });
    const message =
      typeof raw._action_message === 'string' ? raw._action_message : undefined;
    return { ok: true, message, state: mapHaPayloadToAlarmState(raw, hass) } as {
      ok: boolean;
      message?: string;
      state: AlarmSystemState;
    };
  } catch (err: unknown) {
    if (err instanceof Error) throw err;
    const msg =
      err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message)
        : 'Erreur WebSocket Home Assistant';
    throw new Error(msg);
  }
}
