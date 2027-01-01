export type AlarmState =
  | 'disarmed'
  | 'arming'
  | 'armed_home'
  | 'armed_away'
  | 'armed_night'
  | 'partially_armed'
  | 'pending'
  | 'triggered';

export type ArmMode = 'armed_home' | 'armed_away' | 'armed_night';

export type SensorCategory = 'opening' | 'motion' | 'tamper' | 'technical';

export type TechnicalSubtype = 'smoke' | 'no_co' | 'gas' | 'flood';

export type SensorModeBehavior = 'off' | 'delayed' | 'instant';

export type SirenPolicy = 'all' | 'interior_only' | 'silent';

export interface ArmModeConfig {
  mode: ArmMode;
  label: string;
  description: string;
  enabled: boolean;
  exitDelaySec: number;
  entryDelaySec: number;
  sirenPolicy: SirenPolicy;
  autoBypassOpen: boolean;
  categoryDefaults: Record<SensorCategory, SensorModeBehavior>;
}

export interface AlarmSensor {
  id: string;
  name: string;
  entityId: string;
  deviceId?: string;
  room: string;
  category: SensorCategory;
  technicalSubtype?: TechnicalSubtype;
  triggered: boolean;
  tampered: boolean;
  bypassed: boolean;
  armedInHome: boolean;
  armedInNight: boolean;
  armedInAway: boolean;
  modeRules: Record<ArmMode, SensorModeBehavior> & { disarmed?: SensorModeBehavior };
  always24h: boolean;
  zoneId?: string;
  battery: number | null;
  signalStrength: number | null;
  signalUnit?: string;
  lastChanged: string;
  lastPolledAt?: string;
  online?: boolean;
}

export interface CameraRecordingModes {
  armed_home: boolean;
  armed_away: boolean;
  armed_night: boolean;
  disarmed: boolean;
}

export type CameraCaptureMode = 'video' | 'snapshot' | 'both';

export interface CameraDevice {
  id: string;
  name: string;
  entityId: string;
  zone: string;
  snapshotUrl: string;
  streamUrl?: string;
  online: boolean;
  motionDetected: boolean;
  recording: boolean;
  nightVision: boolean;
  lastMotionAt: string;
  recordingModes?: CameraRecordingModes;
  captureMode?: CameraCaptureMode;
  motionSensorEntityId?: string;
  fallbackRecordOnZoneAlarm?: boolean;
}

export interface SirenDevice {
  id: string;
  name: string;
  entityId: string;
  location: 'interior' | 'exterior';
  active: boolean;
  strobeActive: boolean;
  volumeDb: number;
  durationSec: number;
  tamperOk: boolean;
  battery: number | null;
}

export type SpeakerPlatform = 'google_home' | 'alexa';

export interface TtsSpeaker {
  id: string;
  name: string;
  entityId: string;
  platform: SpeakerPlatform;
  room: string;
  enabled: boolean;
  volume: number;
  lastMessage?: string;
  lastSpokenAt?: string;
}

export type TtsTriggerEvent =
  | 'arming'
  | 'armed'
  | 'disarmed'
  | 'opening_disarmed'
  | 'entry_delay'
  | 'intrusion'
  | 'tamper'
  | 'technical';

export interface TtsRule {
  id: string;
  event: TtsTriggerEvent;
  label: string;
  enabled: boolean;
  template: string;
  speakerIds: string[];
}

export interface PinUser {
  id: string;
  name: string;
  code: string;
  revealedCode?: string;
  codeEnc?: string;
  role: 'admin' | 'resident' | 'invite';
  active: boolean;
  lastUsedAt?: string;
}

export interface DuressConfig {
  enabled: boolean;
  code: string;
  alertChannels: {
    push: boolean;
    other: boolean;
  };
  otherNote?: string;
}

export interface RfidBadge {
  id: string;
  uid: string;
  label: string;
  userName: string;
  targetMode?: ArmMode;
  active: boolean;
  scanCount: number;
  lastScannedAt?: string;
}

export type EventSeverity = 'info' | 'warning' | 'critical';

export interface AlarmEvent {
  id: string;
  timestamp: string;
  severity: EventSeverity;
  origin?: 'user' | 'system';
  type:
    | 'state_change'
    | 'sensor_trigger'
    | 'tamper_alert'
    | 'technical_alert'
    | 'rfid_scan'
    | 'pin_auth'
    | 'tts_announcement'
    | 'siren'
    | 'push_sent'
    | 'ha_sync'
    | 'diagnostic'
    | 'network_queue'
    | 'heartbeat'
    | 'journal_export'
    | 'selftest';
  title: string;
  detail: string;
  source: string;
}

export interface HaConfig {
  url: string;
  hasToken: boolean;
  alarmEntityId: string;
  connected: boolean;
  lastSyncAt?: string;
  haVersion?: string;
}

export type LanguageCode = 'fr' | 'en' | 'it' | 'es' | 'zh' | 'ja' | 'pt' | 'de' | 'el' | 'tr' | 'ar';

export interface HaAvailableEntity {
  entityId: string;
  name: string;
  domain: string;
  state: string;
  deviceClass?: string;
  room?: string;
  category?: SensorCategory;
  technicalSubtype?: TechnicalSubtype;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  distanceMeters?: number;
  simulated?: boolean;
  atHome?: boolean;
}

export interface AlarmZone {
  id: string;
  name: string;
}

export interface ZoneAlarmState {
  id: string;
  name: string;
  alarmState: AlarmState;
  targetMode: ArmMode | null;
  countdownRemaining: number;
  triggerReason: string | null;
  lastUpdatedAt: string;
}

export interface ZonesAndPersonsConfig {
  homeZoneId: string;
  selectedZones: string[];
  alarmZones?: AlarmZone[];
  selectedPersons: string[];
}

export interface ModeSchedule {
  id?: string;
  enabled: boolean;
  armTime: string;
  disarmTime: string;
  days: number[];
}

export type GuestCategory = 'friend' | 'cleaner' | 'babysitter' | 'works' | 'family';

export interface GuestPinUser {
  id: string;
  name: string;
  code: string;
  revealedCode?: string;
  codeEnc?: string;
  category: GuestCategory;
  deleteAfterFirstDisarm: boolean;
  validFrom: string;
  validTo: string;
  timeFrom: string;
  timeTo: string;
  days: number[];
  active: boolean;
  createdAt?: string;
  lastUsedAt?: string;
}

export type TriggerActionType = 'automation' | 'script';

export type TriggerActionEvent =
  | 'armed'
  | 'disarmed'
  | 'triggered'
  | 'trigger_cleared'
  | 'arm_failed'
  | 'exit_delay'
  | 'entry_delay';

export interface TriggerAction {
  id: string;
  event: TriggerActionEvent;
  zoneIds: string[];
  modes: ArmMode[];
  entityId: string;
  name: string;
  type: TriggerActionType;
  enabled: boolean;
}

export interface LogicsConfig {
  intrusionConfirmationEnabled: boolean;
  intrusionConfirmationDelaySec: number;
  bypassOpenSensors: boolean;
  disarmAfterTrigger?: boolean;
  geoAutoArmEnabled: boolean;
  geoReminderDistanceMeters: number;
  geoAutoDisarmEnabled: boolean;
  geoLeaveNotifyEnabled?: boolean;
  jammingDetectionEnabled?: boolean;
  jammingThresholdCount?: number;
  jammingThresholdPercent?: number;
  jammingTriggerAlarmWhenArmed?: boolean;
  powerMonitorEntityId?: string;
  powerMonitorBatteryEntityId?: string;
  heartbeatEnabled?: boolean;
  heartbeatIntervalHours?: number;
  weeklySelftestEnabled?: boolean;
  weeklySelftestDay?: number;
  weeklySelftestTime?: string;
  schedules?: Record<ArmMode, ModeSchedule[]>;
  triggerActions?: TriggerAction[];
}

export interface SelftestResult {
  timestamp: string;
  status: 'ok' | 'warning';
  summary: string;
  offlineSensors: string[];
  lowBatteries: string[];
  unreachableCameras: string[];
  unavailableSirens: string[];
  storageIssues: string[];
  pendingQueueCount: number;
}

export interface PowerMonitorStatus {
  entityId: string;
  batteryEntityId: string;
  state: string;
  onBattery: boolean;
  batteryPercent: number | null;
  lastChangedAt?: string | null;
}

export type PushNotificationMode = 'default' | 'custom_script';

export interface HaScriptField {
  name: string;
  label: string;
  description?: string;
  required?: boolean;
  defaultValue?: string;
  options?: string[];
  type?: 'text' | 'boolean' | 'number' | 'select';
}

export interface HaScriptOption {
  entityId: string;
  name: string;
  fields: HaScriptField[];
}

export type StorageProviderId = 'local' | 'webdav' | 'ftp' | 'samba';

export interface StorageRetentionFields {
  maxFiles?: number;
  maxSizeMb?: number;
  maxTriggerMinutes?: number;
  maxRetentionDays?: number;
  deleteOnMediaDelete?: boolean;
}

export interface StorageLocalConfig extends StorageRetentionFields {
  enabled: boolean;
  folder: string;
}

export interface StorageWebDavConfig extends StorageRetentionFields {
  enabled: boolean;
  url: string;
  username: string;
  password?: string;
  hasPassword?: boolean;
  remoteFolder: string;
  verifySsl?: boolean;
}

export interface StorageFtpConfig extends StorageRetentionFields {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  password?: string;
  hasPassword?: boolean;
  remoteFolder: string;
}

export interface StorageSambaConfig extends StorageRetentionFields {
  enabled: boolean;
  host: string;
  port: number;
  share: string;
  domain?: string;
  username: string;
  password?: string;
  hasPassword?: boolean;
  remoteFolder: string;
}

export interface StorageConfig {
  local: StorageLocalConfig;
  webdav: StorageWebDavConfig;
  ftp: StorageFtpConfig;
  samba: StorageSambaConfig;
}

export interface MqttConfig {
  enabled: boolean;
  host: string;
  port: number;
  useTls: boolean;
  verifySsl: boolean;
  username: string;
  password?: string;
  hasPassword?: boolean;
  clientId: string;
  baseTopic: string;
  stateTopic: string;
  commandTopic: string;
  availabilityTopic: string;
  retain: boolean;
  qos: 0 | 1 | 2;
  publishDetails: boolean;
  requirePin: boolean;
  allowArm: boolean;
  allowDisarm: boolean;
  allowPanic: boolean;
  homeAssistantDiscovery: boolean;
  discoveryPrefix: string;
  connected?: boolean;
  lastError?: string | null;
  lastPublishedAt?: string | null;
}

export type MediaType = 'video' | 'snapshot';

export interface MediaItem {
  id: string;
  name: string;
  type: MediaType;
  size: number;
  createdAt: string;
  url: string;
  mimeType: string;
}

export interface AlarmSystemState {
  alarmState: AlarmState;
  targetMode: ArmMode | null;
  countdownRemaining: number;
  exitDelaySec: number;
  entryDelaySec: number;
  armModeConfigs: Record<ArmMode, ArmModeConfig>;
  triggerReason: string | null;
  triggerZoneId?: string | null;
  triggerZoneName?: string | null;
  zoneStates?: Record<string, ZoneAlarmState>;
  zoneEntities?: Array<{ zoneId: string; name: string; entityId: string; isGlobal?: boolean }>;
  lastUpdatedAt: string;
  lastAuthBy: string | null;
  isAdmin?: boolean;
  language?: LanguageCode;
  pushMobileEnabled: boolean;
  pushNotificationMode?: PushNotificationMode;
  pushCustomScriptEntityId?: string;
  pushCustomScriptParams?: Record<string, unknown>;
  availableScripts?: HaScriptOption[];
  availableAutomations?: HaAvailableEntity[];
  notifyServices?: string[];
  availableNotifyServices?: HaAvailableEntity[];
  physicalKeypadsEnabled?: boolean;
  selectedKeypads?: string[];
  availableKeypads?: HaAvailableEntity[];
  storageConfig?: StorageConfig;
  availableStorageFolders?: string[];
  mqttConfig?: MqttConfig;
  zonesAndPersons: ZonesAndPersonsConfig;
  logics: LogicsConfig;
  haZones: HaAvailableEntity[];
  haPersons: HaAvailableEntity[];
  sensors: AlarmSensor[];
  cameras: CameraDevice[];
  sirens: SirenDevice[];
  speakers: TtsSpeaker[];
  ttsRules: TtsRule[];
  pinUsers: PinUser[];
  guestUsers?: GuestPinUser[];
  guestAlertRecipients?: string[];
  duressConfig: DuressConfig;
  rfidBadges: RfidBadge[];
  events: AlarmEvent[];
  diagnosticEvents?: AlarmEvent[];
  pendingQueueCount?: number;
  lastSelftest?: SelftestResult | null;
  powerStatus?: PowerMonitorStatus;
  haConfig: HaConfig;
}
