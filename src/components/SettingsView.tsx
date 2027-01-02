import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BatteryWarning,
  Bell,
  CalendarClock,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Cpu,
  CreditCard,
  DoorOpen,
  Droplets,
  FileCode2,
  Flame,
  Footprints,
  Globe,
  HardDrive,
  KeyRound,
  Keyboard,
  Layers,
  Lock,
  MapPin,
  Megaphone,
  Moon,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ScrollText,
  Search,
  Shield,
  ShieldAlert,
  Sliders,
  Smartphone,
  Trash2,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wind,
  Workflow,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  AlarmSensor,
  AlarmSystemState,
  ArmMode,
  ArmModeConfig,
  CameraRecordingModes,
  DuressConfig,
  GuestPinUser,
  HaAvailableEntity,
  HaScriptOption,
  LanguageCode,
  LogicsConfig,
  ModeSchedule,
  PinUser,
  PushNotificationMode,
  SensorCategory,
  SensorModeBehavior,
  SirenPolicy,
  MqttConfig,
  StorageConfig,
  TechnicalSubtype,
  TriggerAction,
  TriggerActionEvent,
  TtsRule,
  TtsSpeaker,
  ZonesAndPersonsConfig,
} from '../types/alarm';
import { LANGUAGES, useI18n } from '../translations';
import { useHaBridge } from '../services/haBridge';
import { TtsView } from './TtsView';
import { CamerasSirensView } from './CamerasSirensView';
import { SearchableSelect } from './SearchableSelect';
import { GuestUsersSection } from './GuestUsersSection';
import { StorageSettingsView } from './StorageSettingsView';
import { MqttSettingsView } from './MqttSettingsView';
import { PasswordInput } from './PasswordInput';
import { SettingsCardHeader, SettingsTabHeader } from './SettingsSectionHeader';

export type SettingsSection =
  | 'modes'
  | 'sensors'
  | 'broadcasters'
  | 'users'
  | 'cameras'
  | 'storage'
  | 'mqtt'
  | 'zones_persons'
  | 'logics'
  | 'interface';

interface SettingsViewProps {
  system: AlarmSystemState;
  initialSection?: SettingsSection;
  initialSensorCategory?: { category: SensorCategory; seq: number } | null;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  pushPermission?: NotificationPermission;
  onRequestPush?: () => Promise<NotificationPermission | void>;
  onTogglePushMobile: (enabled: boolean) => Promise<void>;
  onUpdateNotifyServices: (notifyServices: string[]) => Promise<void>;
  onUpdatePushConfig?: (patch: {
    pushMobileEnabled?: boolean;
    notifyServices?: string[];
    pushNotificationMode?: PushNotificationMode;
    pushCustomScriptEntityId?: string;
    pushCustomScriptParams?: Record<string, unknown>;
  }) => Promise<void>;
  onTestPush: () => Promise<string | void>;
  onUpdateDelays: (exitDelaySec: number, entryDelaySec: number) => Promise<void>;
  onUpdateModeConfig: (mode: ArmMode, patch: Partial<ArmModeConfig>) => Promise<void>;
  onApplyCategoryRule: (
    mode: ArmMode,
    category: SensorCategory,
    behavior: SensorModeBehavior
  ) => Promise<void>;
  onTriggerSensor: (id: string, active: boolean) => Promise<void>;
  onBypassSensor: (id: string) => Promise<void>;
  onAddSensor: (payload: Partial<AlarmSensor>) => Promise<void>;
  onDeleteSensor: (id: string) => Promise<void>;
  onPollSensors: () => Promise<void>;
  onToggleSensorOnline: (id: string) => Promise<void>;
  onUpdateSensorModeRules: (
    id: string,
    modeRules: Partial<Record<ArmMode | 'disarmed', SensorModeBehavior>>
  ) => Promise<void>;
  onUpdateSensorZone?: (id: string, zoneId: string) => Promise<void>;
  onUpdateKeypadsConfig: (patch: {
    physicalKeypadsEnabled?: boolean;
    selectedKeypads?: string[];
  }) => Promise<void>;
  onAddPin: (name: string, code: string, role: PinUser['role']) => Promise<void>;
  onUpdatePin: (
    id: string,
    patch: { name?: string; code?: string; role?: PinUser['role'] }
  ) => Promise<void>;
  onTogglePin: (id: string) => Promise<void>;
  onDeletePin: (id: string) => Promise<void>;
  onAddGuest: (payload: Omit<GuestPinUser, 'id' | 'active' | 'createdAt' | 'lastUsedAt'>) => Promise<void>;
  onUpdateGuest: (
    id: string,
    patch: Partial<Omit<GuestPinUser, 'id' | 'createdAt' | 'lastUsedAt'>>
  ) => Promise<void>;
  onDeleteGuest: (id: string) => Promise<void>;
  onUpdateGuestRecipients: (recipients: string[]) => Promise<void>;
  onUpdateDuressConfig: (patch: Partial<DuressConfig>) => Promise<void>;
  onAddRfid: (uid: string, label: string, userName: string, targetMode: ArmMode) => Promise<void>;
  onUpdateRfid: (id: string, targetMode: ArmMode) => Promise<void>;
  onToggleRfid: (id: string) => Promise<void>;
  onDeleteRfid: (id: string) => Promise<void>;
  onAddSpeaker: (payload: {
    name: string;
    entityId: string;
    platform: 'google_home' | 'alexa';
    room: string;
    volume?: number;
  }) => Promise<void>;
  onUpdateSpeaker: (
    id: string,
    patch: Partial<Pick<TtsSpeaker, 'enabled' | 'volume' | 'name' | 'entityId' | 'platform' | 'room'>>
  ) => Promise<void>;
  onDeleteSpeaker: (id: string) => Promise<void>;
  onUpdateRule: (id: string, patch: Partial<TtsRule>) => Promise<void>;
  onAnnounce: (message: string, speakerIds: string[]) => Promise<void>;
  onToggleCamera: (id: string, field: 'recording' | 'nightVision' | 'motionDetected') => Promise<void>;
  onAddCamera: (camera: { name: string; entityId: string; zone: string; motionSensorEntityId?: string; recordingModes?: CameraRecordingModes; captureMode?: 'video' | 'snapshot' | 'both'; fallbackRecordOnZoneAlarm?: boolean }) => Promise<void>;
  onUpdateCamera: (id: string, patch: { name?: string; entityId?: string; zone?: string; motionSensorEntityId?: string; recordingModes?: Partial<CameraRecordingModes>; captureMode?: 'video' | 'snapshot' | 'both'; fallbackRecordOnZoneAlarm?: boolean }) => Promise<void>;
  onDeleteCamera: (id: string) => Promise<void>;
  onTestCameraRecording?: (id: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onToggleSiren: (id: string) => Promise<void>;
  onUpdateSirenDuration: (id: string, durationSec: number) => Promise<void>;
  onAddSiren: (siren: {
    name: string;
    entityId: string;
    location: 'interior' | 'exterior';
    durationSec: number;
    volumeDb?: number;
  }) => Promise<void>;
  onUpdateSiren: (
    id: string,
    patch: {
      name?: string;
      entityId?: string;
      location?: 'interior' | 'exterior';
      durationSec?: number;
      volumeDb?: number;
    }
  ) => Promise<void>;
  onDeleteSiren: (id: string) => Promise<void>;
  onSilenceAllSirens: () => Promise<void>;
  onUpdateZonesPersons: (patch: Partial<ZonesAndPersonsConfig>) => Promise<void>;
  onSimulatePerson: (
    entityId: string,
    away: boolean
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onResetPersonSimulation?: (
    entityId: string
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onUpdateLogics: (patch: Partial<LogicsConfig>) => Promise<void>;
  onTestTriggerAction?: (
    entityId: string
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onUpdateStorage?: (patch: Partial<StorageConfig>) => Promise<void>;
  onTestStorage?: (
    target: 'webdav' | 'ftp' | 'samba',
    config: Record<string, unknown>
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onUpdateMqtt?: (config: Partial<MqttConfig>) => Promise<void>;
  onTestMqtt?: (config: Partial<MqttConfig>) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onPublishMqtt?: () => Promise<{ ok: boolean; message?: string; error?: string }>;
  onSelectLanguage: (lang: LanguageCode) => Promise<void>;
}

const MODE_ORDER: ArmMode[] = ['armed_home', 'armed_away', 'armed_night'];

const BEHAVIOR_STYLES: Record<SensorModeBehavior, string> = {
  off: 'bg-slate-100 text-slate-600 border-slate-300',
  delayed: 'bg-amber-50 text-amber-900 border-amber-300',
  instant: 'bg-slate-900 text-white border-slate-900',
};

function modeIcon(mode: ArmMode) {
  if (mode === 'armed_home') return <Lock className="w-4 h-4 text-slate-700" />;
  if (mode === 'armed_night') return <Moon className="w-4 h-4 text-slate-700" />;
  return <Shield className="w-4 h-4 text-slate-700" />;
}

function sensorIcon(sensor: AlarmSensor) {
  if (sensor.category === 'opening') return <DoorOpen className="w-4 h-4 text-slate-600" />;
  if (sensor.category === 'motion') return <Footprints className="w-4 h-4 text-slate-600" />;
  if (sensor.category === 'tamper') return <Wrench className="w-4 h-4 text-amber-600" />;
  if (sensor.technicalSubtype === 'flood') return <Droplets className="w-4 h-4 text-sky-600" />;
  if (sensor.technicalSubtype === 'gas' || sensor.technicalSubtype === 'no_co') {
    return <Wind className="w-4 h-4 text-amber-600" />;
  }
  return <Flame className="w-4 h-4 text-red-600" />;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  system,
  initialSection = 'modes',
  initialSensorCategory = null,
  audioEnabled,
  onToggleAudio,
  onTogglePushMobile,
  onUpdateNotifyServices,
  onUpdatePushConfig,
  onTestPush,
  onUpdateDelays,
  onUpdateModeConfig,
  onApplyCategoryRule,
  onTriggerSensor,
  onBypassSensor,
  onAddSensor,
  onDeleteSensor,
  onPollSensors,
  onToggleSensorOnline,
  onUpdateSensorModeRules,
  onUpdateSensorZone,
  onUpdateKeypadsConfig,
  onAddPin,
  onUpdatePin,
  onTogglePin,
  onDeletePin,
  onAddGuest,
  onUpdateGuest,
  onDeleteGuest,
  onUpdateGuestRecipients,
  onUpdateDuressConfig,
  onAddRfid,
  onUpdateRfid,
  onToggleRfid,
  onDeleteRfid,
  onAddSpeaker,
  onUpdateSpeaker,
  onDeleteSpeaker,
  onUpdateRule,
  onAnnounce,
  onToggleCamera,
  onAddCamera,
  onUpdateCamera,
  onDeleteCamera,
  onTestCameraRecording,
  onToggleSiren,
  onUpdateSirenDuration,
  onAddSiren,
  onUpdateSiren,
  onDeleteSiren,
  onSilenceAllSirens,
  onUpdateZonesPersons,
  onSimulatePerson,
  onResetPersonSimulation,
  onUpdateLogics,
  onTestTriggerAction,
  onUpdateStorage,
  onTestStorage,
  onUpdateMqtt,
  onTestMqtt,
  onPublishMqtt,
  onSelectLanguage,
}) => {
  const { language, languageMeta, t, formatDateTime } = useI18n();
  const haBridge = useHaBridge();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [exitDelay, setExitDelay] = useState(system.exitDelaySec);
  const [entryDelay, setEntryDelay] = useState(system.entryDelaySec);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (initialSensorCategory?.category) {
      setFilter(initialSensorCategory.category);
    }
  }, [initialSensorCategory]);

  useEffect(() => {
    setExitDelay(system.exitDelaySec);
    setEntryDelay(system.entryDelaySec);
  }, [system.exitDelaySec, system.entryDelaySec]);

  // Available Home Assistant entities for cascading dropdowns (sensors, speakers, cameras, sirens, notify.mobile_app, keypads)
  const [haSensorsCatalog, setHaSensorsCatalog] = useState<HaAvailableEntity[]>([]);
  const [haSpeakersCatalog, setHaSpeakersCatalog] = useState<HaAvailableEntity[]>([]);
  const [haCamerasCatalog, setHaCamerasCatalog] = useState<HaAvailableEntity[]>([]);
  const [haSirensCatalog, setHaSirensCatalog] = useState<HaAvailableEntity[]>([]);
  const [haNotifyCatalog, setHaNotifyCatalog] = useState<HaAvailableEntity[]>([]);
  const [haKeypadsCatalog, setHaKeypadsCatalog] = useState<HaAvailableEntity[]>([]);
  const [haScriptsCatalog, setHaScriptsCatalog] = useState<HaScriptOption[]>([]);
  const [haAutomationsCatalog, setHaAutomationsCatalog] = useState<HaAvailableEntity[]>([]);
  const [selectedTriggerActionId, setSelectedTriggerActionId] = useState('');
  const [selectedTriggerActionEvent, setSelectedTriggerActionEvent] =
    useState<TriggerActionEvent>('triggered');
  const [selectedTriggerActionZoneIds, setSelectedTriggerActionZoneIds] = useState<string[]>([]);
  const [selectedTriggerActionModes, setSelectedTriggerActionModes] = useState<ArmMode[]>([]);
  const [testingTriggerActionId, setTestingTriggerActionId] = useState<string | null>(null);
  const [triggerActionFeedback, setTriggerActionFeedback] = useState<{
    id: string;
    ok: boolean;
    text: string;
  } | null>(null);
  const [newSensorZoneId, setNewSensorZoneId] = useState('');
  const [newAlarmZoneName, setNewAlarmZoneName] = useState('');
  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [editingZoneName, setEditingZoneName] = useState('');
  const [loadingEntities, setLoadingEntities] = useState(false);
  const [customKeypadEntity, setCustomKeypadEntity] = useState('');

  const loadHaEntities = useCallback(async () => {
    setLoadingEntities(true);
    try {
      if (haBridge?.isHaEmbedded) {
        const data = haBridge.getCatalogEntities();
        setHaSensorsCatalog(data.sensors);
        setHaSpeakersCatalog(data.speakers);
        setHaCamerasCatalog(data.cameras);
        setHaSirensCatalog(data.sirens);
        setHaNotifyCatalog(data.notifyDevices);
        setHaKeypadsCatalog(data.keypads);
        if (Array.isArray(data.scripts)) {
          setHaScriptsCatalog(data.scripts);
        }
        if (Array.isArray(data.automations)) {
          setHaAutomationsCatalog(data.automations);
        }
        return;
      }
      const resp = await fetch('/api/ha/entities');
      if (resp.ok) {
        const data = (await resp.json()) as {
          sensors?: HaAvailableEntity[];
          speakers?: HaAvailableEntity[];
          cameras?: HaAvailableEntity[];
          sirens?: HaAvailableEntity[];
          notifyDevices?: HaAvailableEntity[];
          keypads?: HaAvailableEntity[];
          scripts?: HaScriptOption[];
          automations?: HaAvailableEntity[];
        };
        if (Array.isArray(data.sensors)) setHaSensorsCatalog(data.sensors);
        if (Array.isArray(data.speakers)) setHaSpeakersCatalog(data.speakers);
        if (Array.isArray(data.cameras)) setHaCamerasCatalog(data.cameras);
        if (Array.isArray(data.sirens)) setHaSirensCatalog(data.sirens);
        if (Array.isArray(data.notifyDevices)) setHaNotifyCatalog(data.notifyDevices);
        if (Array.isArray(data.keypads)) setHaKeypadsCatalog(data.keypads);
        if (Array.isArray(data.scripts)) setHaScriptsCatalog(data.scripts);
        if (Array.isArray(data.automations)) setHaAutomationsCatalog(data.automations);
      }
    } catch {
      // Ignore network error
    } finally {
      setLoadingEntities(false);
    }
  }, [haBridge]);

  useEffect(() => {
    void loadHaEntities();
  }, [
    loadHaEntities,
    section,
    system.sensors.length,
    system.speakers.length,
    system.cameras.length,
    system.sirens.length,
  ]);

  const availableKeypads = useMemo(() => {
    const map = new Map<string, HaAvailableEntity>();
    for (const item of system.availableKeypads || []) {
      map.set(item.entityId, item);
    }
    for (const item of haKeypadsCatalog) {
      if (!map.has(item.entityId)) {
        map.set(item.entityId, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [system.availableKeypads, haKeypadsCatalog]);

  const availableNotifyDevices = useMemo(() => {
    const map = new Map<string, HaAvailableEntity>();
    for (const item of system.availableNotifyServices || []) {
      map.set(item.entityId, item);
    }
    for (const item of haNotifyCatalog) {
      if (!map.has(item.entityId)) {
        map.set(item.entityId, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [system.availableNotifyServices, haNotifyCatalog]);

  const availableScripts = useMemo(() => {
    const map = new Map<string, HaScriptOption>();
    const hasLiveBackendList = Array.isArray(system.availableScripts);
    if (hasLiveBackendList && haBridge?.isHaEmbedded) {
      // Source de vérité : la liste rafraîchie par le backend HA (exclut les scripts supprimés/renommés)
      const catalogById = new Map<string, HaScriptOption>();
      for (const item of haScriptsCatalog) {
        if (item.entityId) catalogById.set(item.entityId, item);
      }
      for (const item of system.availableScripts || []) {
        if (!item.entityId) continue;
        const cat = catalogById.get(item.entityId);
        map.set(
          item.entityId,
          item.fields.length === 0 && cat && cat.fields.length > 0
            ? { ...item, fields: cat.fields }
            : item
        );
      }
    } else if (haScriptsCatalog.length > 0) {
      // Mode serveur compagnon : préférer la liste live retournée par /api/ha/entities
      for (const item of haScriptsCatalog) {
        if (item.entityId) map.set(item.entityId, item);
      }
    } else {
      for (const item of system.availableScripts || []) {
        if (item.entityId) map.set(item.entityId, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [system.availableScripts, haScriptsCatalog, haBridge?.isHaEmbedded]);

  const availableTriggerActionEntities = useMemo(() => {
    const map = new Map<string, { entityId: string; name: string; type: 'automation' | 'script' }>();
    for (const au of system.availableAutomations || []) {
      if (au.entityId.startsWith('automation.')) {
        map.set(au.entityId, { entityId: au.entityId, name: au.name, type: 'automation' });
      }
    }
    for (const au of haAutomationsCatalog) {
      if (au.entityId.startsWith('automation.') && !map.has(au.entityId)) {
        map.set(au.entityId, { entityId: au.entityId, name: au.name, type: 'automation' });
      }
    }
    for (const sc of availableScripts) {
      if (sc.entityId.startsWith('script.') && !map.has(sc.entityId)) {
        map.set(sc.entityId, { entityId: sc.entityId, name: sc.name, type: 'script' });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.type !== b.type) return a.type === 'automation' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [system.availableAutomations, haAutomationsCatalog, availableScripts]);

  const normalizeScriptFieldKey = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

  const isScriptMessageField = (field: { name: string; label?: string }) => {
    const n = normalizeScriptFieldKey(field.name || '');
    const l = normalizeScriptFieldKey(field.label || '');
    return (
      n.includes('message') ||
      n.includes('texte_alerte') ||
      n === 'msg' ||
      l.includes('message')
    );
  };

  const isScriptSpeakerField = (field: { name: string; label?: string }) => {
    const n = normalizeScriptFieldKey(field.name || '');
    const l = normalizeScriptFieldKey(field.label || '');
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
  };

  const pushMode: PushNotificationMode =
    system.pushNotificationMode === 'custom_script' ? 'custom_script' : 'default';
  const selectedScriptObj = useMemo(
    () => availableScripts.find((sc) => sc.entityId === system.pushCustomScriptEntityId) || null,
    [availableScripts, system.pushCustomScriptEntityId]
  );
  const selectedScriptVisibleFields = useMemo(
    () => (selectedScriptObj ? selectedScriptObj.fields.filter((f) => !isScriptMessageField(f)) : []),
    [selectedScriptObj]
  );
  const selectedScriptHasMessageField = useMemo(
    () => (selectedScriptObj ? selectedScriptObj.fields.some((f) => isScriptMessageField(f)) : false),
    [selectedScriptObj]
  );

  const [scriptModalOpen, setScriptModalOpen] = useState(false);
  const [scriptDraft, setScriptDraft] = useState<HaScriptOption | null>(null);
  const [scriptDraftParams, setScriptDraftParams] = useState<Record<string, unknown>>({});

  const openScriptParamsModal = useCallback(
    (script: HaScriptOption, initialValues?: Record<string, unknown>) => {
      const nextParams: Record<string, unknown> = {};
      const visibleFields = script.fields.filter((f) => !isScriptMessageField(f));
      for (const f of visibleFields) {
        if (initialValues && Object.prototype.hasOwnProperty.call(initialValues, f.name)) {
          let initialVal = initialValues[f.name];
          if (
            isScriptSpeakerField(f) &&
            typeof initialVal === 'string' &&
            initialVal.trim() &&
            !initialVal.trim().startsWith('media_player.')
          ) {
            const trimmedVal = initialVal.trim();
            const rawLower = trimmedVal.toLowerCase();
            const matchedSpeaker = system.speakers.find(
              (sp) =>
                sp.entityId === trimmedVal ||
                sp.name.trim().toLowerCase() === rawLower
            );
            if (matchedSpeaker?.entityId) {
              initialVal = matchedSpeaker.entityId;
            }
          }
          nextParams[f.name] = initialVal;
        } else if (f.type === 'boolean') {
          nextParams[f.name] = f.defaultValue === 'true';
        } else {
          nextParams[f.name] = f.defaultValue ?? '';
        }
      }
      setScriptDraft(script);
      setScriptDraftParams(nextParams);
      setScriptModalOpen(true);
    },
    [system.speakers]
  );

  // Sensors state
  const [filter, setFilter] = useState<SensorCategory>(
    initialSensorCategory?.category ?? 'opening'
  );
  const [query, setQuery] = useState('');
  const [showAddSensor, setShowAddSensor] = useState(false);
  const [polling, setPolling] = useState(false);
  const [newCat, setNewCat] = useState<SensorCategory>('opening');
  const [selectedSensorEntityId, setSelectedSensorEntityId] = useState('');
  const [newTechType, setNewTechType] = useState<TechnicalSubtype>('smoke');
  const [newModeRules, setNewModeRules] = useState<
    Record<ArmMode, SensorModeBehavior> & { disarmed?: SensorModeBehavior }
  >({
    armed_home: 'delayed',
    armed_away: 'instant',
    armed_night: 'instant',
    disarmed: 'off',
  });

  // Broadcasters / notify.mobile_app state
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [pushFeedbackIsError, setPushFeedbackIsError] = useState(false);
  const [customNotifyService, setCustomNotifyService] = useState('');
  const [duressNote, setDuressNote] = useState(system.duressConfig?.otherNote || '');

  // Users state (never prefill plaintext duress/user codes on creation)
  const [pinName, setPinName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [pinRole, setPinRole] = useState<PinUser['role']>('resident');
  const [editingPinUser, setEditingPinUser] = useState<PinUser | null>(null);
  const [editPinName, setEditPinName] = useState('');
  const [editPinCode, setEditPinCode] = useState('');
  const [editPinRole, setEditPinRole] = useState<PinUser['role']>('resident');
  const [editPinError, setEditPinError] = useState<string | null>(null);
  const [savingPinEdit, setSavingPinEdit] = useState(false);
  const [duressCode, setDuressCode] = useState('');
  const [rfidUid, setRfidUid] = useState('');
  const [rfidLabel, setRfidLabel] = useState('');
  const [rfidUser, setRfidUser] = useState('');
  const [rfidTargetMode, setRfidTargetMode] = useState<ArmMode>('armed_away');

  const openEditPinModal = (user: PinUser) => {
    setEditingPinUser(user);
    setEditPinName(user.name);
    setEditPinCode(user.revealedCode || '');
    setEditPinRole(user.role);
    setEditPinError(null);
  };

  const handleSavePinEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPinUser) return;
    setEditPinError(null);
    const trimmedName = editPinName.trim();
    const trimmedCode = editPinCode.trim();
    if (!trimmedName) {
      setEditPinError(t('settings.guestsSection.errNameRequired'));
      return;
    }
    if (trimmedCode && !/^\d{4,8}$/.test(trimmedCode)) {
      setEditPinError(t('settings.guestsSection.errPinInvalid'));
      return;
    }
    setSavingPinEdit(true);
    try {
      const patch: { name: string; code?: string; role: PinUser['role'] } = {
        name: trimmedName,
        role: editPinRole,
      };
      if (trimmedCode) {
        patch.code = trimmedCode;
      }
      await onUpdatePin(editingPinUser.id, patch);
      setEditingPinUser(null);
    } catch (err) {
      setEditPinError(err instanceof Error ? err.message : t('nav.actionImpossible'));
    } finally {
      setSavingPinEdit(false);
    }
  };

  // Logics numeric inputs
  const [intrusionDelayInput, setIntrusionDelayInput] = useState(
    String(system.logics?.intrusionConfirmationDelaySec ?? 30)
  );
  const [geoDistanceInput, setGeoDistanceInput] = useState(
    String(system.logics?.geoReminderDistanceMeters ?? 250)
  );
  const [simFeedback, setSimFeedback] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (system.duressConfig) {
      setDuressNote(system.duressConfig.otherNote || '');
    }
  }, [system.duressConfig]);

  useEffect(() => {
    if (system.logics) {
      setIntrusionDelayInput(String(system.logics.intrusionConfirmationDelaySec ?? 30));
      setGeoDistanceInput(String(system.logics.geoReminderDistanceMeters ?? 250));
    }
  }, [system.logics]);

  const configuredSensorEntityIds = useMemo(
    () => new Set(system.sensors.map((s) => s.entityId)),
    [system.sensors]
  );

  const inferTechSubtypeFromEntity = (
    deviceClass?: string,
    entityId?: string
  ): TechnicalSubtype | undefined => {
    const dc = (deviceClass || '').toLowerCase();
    const id = (entityId || '').toLowerCase();
    if (dc === 'smoke' || id.includes('smoke') || id.includes('fumee')) return 'smoke';
    if (dc === 'carbon_monoxide' || id.includes('_co') || id.includes('monoxyde')) return 'no_co';
    if (dc === 'gas' || id.includes('gas') || id.includes('gaz')) return 'gas';
    if (dc === 'moisture' || id.includes('flood') || id.includes('water') || id.includes('fuite')) return 'flood';
    return undefined;
  };

  const availableSensorsForCategory = useMemo(
    () =>
      haSensorsCatalog.filter((ent) => {
        if (configuredSensorEntityIds.has(ent.entityId)) return false;
        if (ent.category !== newCat) return false;
        if (newCat === 'technical') {
          const sub = ent.technicalSubtype || inferTechSubtypeFromEntity(ent.deviceClass, ent.entityId);
          return sub === newTechType;
        }
        return true;
      }),
    [haSensorsCatalog, newCat, newTechType, configuredSensorEntityIds]
  );

  useEffect(() => {
    if (availableSensorsForCategory.length > 0) {
      const stillValid = availableSensorsForCategory.some(
        (s) => s.entityId === selectedSensorEntityId
      );
      if (!stillValid) {
        const first = availableSensorsForCategory[0];
        setSelectedSensorEntityId(first.entityId);
      }
    } else {
      setSelectedSensorEntityId('');
    }
  }, [availableSensorsForCategory, selectedSensorEntityId]);

  const sensorStats = useMemo(() => {
    const totalSensors = system.sensors.length;
    const availableSensors = system.sensors.filter((s) => s.online !== false).length;
    const availabilityPct =
      totalSensors > 0 ? Math.round((availableSensors / totalSensors) * 100) : 100;
    const totalEquipments =
      system.sensors.length +
      system.cameras.length +
      system.sirens.length +
      system.speakers.length;
    const lowBatteryByDevice = new Map<string, (typeof system.sensors)[number]>();
    for (const s of system.sensors) {
      if (s.battery === null || s.battery > 20) continue;
      const physicalKey = s.deviceId ? `dev:${s.deviceId}` : `ent:${s.entityId}`;
      const existing = lowBatteryByDevice.get(physicalKey);
      if (!existing) {
        lowBatteryByDevice.set(physicalKey, s);
      } else {
        const preferCandidate =
          (existing.category === 'tamper' && s.category !== 'tamper') ||
          ((s.battery ?? 100) < (existing.battery ?? 100));
        if (preferCandidate) {
          lowBatteryByDevice.set(physicalKey, s);
        }
      }
    }
    const lowBatterySensors = Array.from(lowBatteryByDevice.values());

    return {
      totalSensors,
      availableSensors,
      availabilityPct,
      totalEquipments,
      lowBatterySensors,
    };
  }, [system.sensors, system.cameras.length, system.sirens.length, system.speakers.length]);

  const filteredSensors = useMemo(() => {
    return system.sensors.filter((s) => {
      if (s.category !== filter) return false;
      if (query.trim()) {
        const q = query.toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.room.toLowerCase().includes(q) ||
          s.entityId.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [system.sensors, filter, query]);

  const handleCategoryChange = (cat: SensorCategory) => {
    setNewCat(cat);
    setSelectedSensorEntityId('');
    if (cat === 'technical' || cat === 'tamper') {
      setNewModeRules({ armed_home: 'instant', armed_away: 'instant', armed_night: 'instant' });
    } else {
      setNewModeRules({
        armed_home: system.armModeConfigs.armed_home.categoryDefaults[cat],
        armed_away: system.armModeConfigs.armed_away.categoryDefaults[cat],
        armed_night: system.armModeConfigs.armed_night.categoryDefaults[cat],
      });
    }
  };

  const handlePickSensorEntity = (entityId: string) => {
    setSelectedSensorEntityId(entityId);
    const picked = availableSensorsForCategory.find((s) => s.entityId === entityId);
    if (picked?.technicalSubtype) {
      setNewTechType(picked.technicalSubtype);
    }
  };

  const handleCancelAddSensor = () => {
    setShowAddSensor(false);
    setSelectedSensorEntityId('');
  };

  const handleCreateSensor = async (e: React.FormEvent) => {
    e.preventDefault();
    const picked = availableSensorsForCategory.find((s) => s.entityId === selectedSensorEntityId);
    if (!picked) return;
    await onAddSensor({
      name: picked.name,
      entityId: picked.entityId,
      room:
        picked.room && picked.room.toLowerCase() !== 'home assistant'
          ? picked.room
          : '',
      category: newCat,
      technicalSubtype:
        newCat === 'technical' ? newTechType : undefined,
      modeRules: newModeRules,
      zoneId: newSensorZoneId || undefined,
    });
    setSelectedSensorEntityId('');
    setNewSensorZoneId('');
    setShowAddSensor(false);
  };

  const alarmZones = system.zonesAndPersons?.alarmZones && system.zonesAndPersons.alarmZones.length > 0
    ? system.zonesAndPersons.alarmZones
    : [
        { id: 'zone_maison', name: 'Maison' },
        { id: 'zone_garage', name: 'Garage' },
        { id: 'zone_jardin', name: 'Jardin' },
      ];

  const handleAddAlarmZone = () => {
    const cleanName = newAlarmZoneName.trim();
    if (!cleanName) return;
    const slug = cleanName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    let nextId = `zone_${slug || Date.now()}`;
    let counter = 2;
    while (alarmZones.some((z) => z.id === nextId)) {
      nextId = `zone_${slug}_${counter}`;
      counter += 1;
    }
    void onUpdateZonesPersons({
      alarmZones: [...alarmZones, { id: nextId, name: cleanName }],
    });
    setNewAlarmZoneName('');
  };

  const handleRenameAlarmZone = (zoneId: string) => {
    const cleanName = editingZoneName.trim();
    if (!cleanName) return;
    void onUpdateZonesPersons({
      alarmZones: alarmZones.map((z) => (z.id === zoneId ? { ...z, name: cleanName } : z)),
    });
    setEditingZoneId(null);
    setEditingZoneName('');
  };

  const handleDeleteAlarmZone = (zoneId: string) => {
    if (alarmZones.length <= 1) return;
    void onUpdateZonesPersons({
      alarmZones: alarmZones.filter((z) => z.id !== zoneId),
    });
  };

  const handleTogglePersonSelection = (personEntityId: string) => {
    const current = system.zonesAndPersons?.selectedPersons || [];
    const next = current.includes(personEntityId)
      ? current.filter((p) => p !== personEntityId)
      : [...current, personEntityId];
    void onUpdateZonesPersons({ selectedPersons: next });
  };

  const pushMobileEnabled = system.pushMobileEnabled !== false;

  const showModes = section === 'modes';
  const showSensors = section === 'sensors';
  const showBroadcasters = section === 'broadcasters';
  const showUsers = section === 'users';
  const showCameras = section === 'cameras';
  const showStorage = section === 'storage';
  const showMqtt = section === 'mqtt';
  const showZonesPersons = section === 'zones_persons';
  const showLogics = section === 'logics';
  const showInterface = section === 'interface';

  const forceCompactSettingsNav = Boolean(
    haBridge?.isHaEmbedded && haBridge.mode === 'panel' && haBridge.narrow === true
  );
  const compactIconClass = forceCompactSettingsNav
    ? 'w-4 h-4 shrink-0'
    : 'w-4 h-4 md:w-3.5 md:h-3.5 shrink-0';

  return (
    <div className="space-y-6">
      {/* Settings Header */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 flex items-start gap-3">
        <Sliders className="w-5 h-5 text-slate-800 mt-0.5 shrink-0" />
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t('settings.title')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">{t('settings.subtitle')}</p>
        </div>
      </section>

      {/* Full-Width Section Navigation Bar (10 tabs: single compact icon-only row on mobile / Companion, icons + labels on desktop) */}
      <nav
        aria-label={t('settings.navAria')}
        className={`w-full grid rounded-2xl bg-white border border-slate-200 overflow-x-auto ${
          forceCompactSettingsNav
            ? 'grid-cols-10 gap-0.5 p-1'
            : 'grid-cols-10 gap-0.5 p-1 md:grid-cols-5 md:gap-1.5 md:p-1.5 xl:grid-cols-10'
        }`}
      >
        {(
          [
            ['modes', t('settings.tabs.modes'), <Shield key="m" className={compactIconClass} />],
            ['sensors', t('settings.tabs.sensors'), <DoorOpen key="s" className={compactIconClass} />],
            ['cameras', t('settings.tabs.cameras'), <Camera key="c" className={compactIconClass} />],
            ['broadcasters', t('settings.tabs.broadcasters'), <Megaphone key="b" className={compactIconClass} />],
            ['storage', t('settings.tabs.storage'), <HardDrive key="st" className={compactIconClass} />],
            ['mqtt', t('settings.tabs.mqtt'), <Radio key="mq" className={compactIconClass} />],
            ['users', t('settings.tabs.users'), <Users key="u" className={compactIconClass} />],
            ['zones_persons', t('settings.tabs.zonesPersons'), <MapPin key="z" className={compactIconClass} />],
            ['logics', t('settings.tabs.logics'), <Cpu key="l" className={compactIconClass} />],
            ['interface', t('settings.tabs.interface'), <Globe key="i" className={compactIconClass} />],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            aria-label={label}
            aria-current={section === key ? 'page' : undefined}
            title={label}
            className={`w-full min-w-0 min-h-[38px] md:min-h-[40px] ${
              forceCompactSettingsNav ? 'px-0 py-1.5' : 'px-0 py-1.5 md:px-2.5 md:py-2'
            } rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              section === key
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {icon}
            <span className={forceCompactSettingsNav ? 'hidden' : 'hidden md:inline truncate'}>
              {label}
            </span>
          </button>
        ))}
      </nav>

      {/* SECTION 0 : MODES D'ARMEMENT */}
      {showModes && (
        <section className="space-y-4">
          <SettingsTabHeader
            title={t('settings.modesSection.title')}
            subtitle={t('settings.modesSection.subtitle')}
            icon={<Shield className="w-5 h-5" />}
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {MODE_ORDER.map((modeKey) => {
              const cfg = system.armModeConfigs[modeKey];
              const activeCount = system.sensors.filter(
                (s) => !s.always24h && s.modeRules?.[modeKey] !== 'off'
              ).length;
              const totalConfigurable = system.sensors.filter((s) => !s.always24h).length;
              const modeLabel = t(`modes.${modeKey}.label`);
              const modeDesc = t(`modes.${modeKey}.description`);

              return (
                <div
                  key={modeKey}
                  className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                    cfg.enabled
                      ? 'bg-white border-slate-200'
                      : 'bg-slate-100 border-slate-200 opacity-80'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="-mx-5 -mt-5 px-5 py-3.5 mb-3 rounded-t-2xl border-b border-l-4 border-l-slate-900 bg-slate-100/80 border-slate-200 flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0">
                          {modeIcon(modeKey)}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900 leading-snug truncate">
                            {t('settings.modesSection.modeTitle', { label: modeLabel })}
                          </h3>
                          <div className="text-xs text-slate-600 tabular-nums">
                            {t('settings.modesSection.activeIntrusion', {
                              active: activeCount,
                              total: totalConfigurable,
                            })}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateModeConfig(modeKey, { enabled: !cfg.enabled })
                        }
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                          cfg.enabled
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : 'bg-white border-slate-300 text-slate-600'
                        }`}
                      >
                        {cfg.enabled
                          ? t('settings.modesSection.enabled')
                          : t('settings.modesSection.hidden')}
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{modeDesc}</p>

                    {/* Delays (Présent, Absent & Nuit) */}
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {t('settings.modesSection.exitDelaySec')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          value={cfg.exitDelaySec}
                          onChange={(e) =>
                            void onUpdateModeConfig(modeKey, {
                              exitDelaySec: Math.max(
                                0,
                                Math.min(120, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {t('settings.modesSection.entryDelaySec')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          value={cfg.entryDelaySec}
                          onChange={(e) =>
                            void onUpdateModeConfig(modeKey, {
                              entryDelaySec: Math.max(
                                0,
                                Math.min(120, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900"
                        />
                      </div>
                    </div>

                    {/* Siren Policy (visible ONLY if sirens exist) & Auto-Bypass */}
                    <div className="grid grid-cols-1 gap-2.5">
                      {system.sirens.length > 0 && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {t('settings.modesSection.sirenPolicy')}
                          </label>
                          <SearchableSelect
                            value={cfg.sirenPolicy}
                            onChange={(val) =>
                              void onUpdateModeConfig(modeKey, {
                                sirenPolicy: val as SirenPolicy,
                              })
                            }
                            searchPlaceholder={t('common.searchPlaceholder')}
                            emptyText={t('common.noResults')}
                            options={[
                              { value: 'all', label: t('settings.modesSection.sirenAll') },
                              { value: 'interior_only', label: t('settings.modesSection.sirenInterior') },
                              { value: 'silent', label: t('settings.modesSection.sirenSilent') },
                            ]}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                          />
                        </div>
                      )}

                      <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer">
                        <span className="text-xs text-slate-700">
                          {t('settings.modesSection.autoBypassOpen')}
                        </span>
                        <input
                          type="checkbox"
                          checked={cfg.autoBypassOpen}
                          onChange={(e) =>
                            void onUpdateModeConfig(modeKey, { autoBypassOpen: e.target.checked })
                          }
                          className="w-4 h-4 accent-slate-900"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Category Bulk Rules */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="text-[11px] font-semibold text-slate-700">
                      {t('settings.modesSection.rulesByType')}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-600">
                        {t('settings.modesSection.openings')}
                      </span>
                      <div className="min-w-[145px]">
                        <SearchableSelect
                          ariaLabel={t('settings.modesSection.ruleAriaOpening', {
                            label: modeLabel,
                          })}
                          value={cfg.categoryDefaults.opening}
                          onChange={(val) =>
                            void onApplyCategoryRule(
                              modeKey,
                              'opening',
                              val as SensorModeBehavior
                            )
                          }
                          searchPlaceholder={t('common.searchPlaceholder')}
                          emptyText={t('common.noResults')}
                          options={[
                            { value: 'off', label: t('settings.modesSection.bulkOff') },
                            { value: 'delayed', label: t('settings.modesSection.bulkDelayed') },
                            { value: 'instant', label: t('settings.modesSection.bulkInstant') },
                          ]}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-600">
                        {t('settings.modesSection.motions')}
                      </span>
                      <div className="min-w-[145px]">
                        <SearchableSelect
                          ariaLabel={t('settings.modesSection.ruleAriaMotion', {
                            label: modeLabel,
                          })}
                          value={cfg.categoryDefaults.motion}
                          onChange={(val) =>
                            void onApplyCategoryRule(
                              modeKey,
                              'motion',
                              val as SensorModeBehavior
                            )
                          }
                          searchPlaceholder={t('common.searchPlaceholder')}
                          emptyText={t('common.noResults')}
                          options={[
                            { value: 'off', label: t('settings.modesSection.bulkOff') },
                            { value: 'delayed', label: t('settings.modesSection.bulkDelayed') },
                            { value: 'instant', label: t('settings.modesSection.bulkInstant') },
                          ]}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{t('settings.modesSection.tamperTech')}</span>
                      <span className="font-mono text-slate-700">
                        {t('settings.modesSection.instant24h')}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* SECTION 1 : CAPTEURS */}
      {showSensors && (
        <div className="space-y-6">
          <SettingsTabHeader
            title={t('settings.sensorsSection.title')}
            subtitle={t('settings.sensorsSection.subtitle')}
            icon={<DoorOpen className="w-5 h-5" />}
            actions={
              <>
                <button
                  type="button"
                  disabled={polling}
                  onClick={async () => {
                    setPolling(true);
                    try {
                      await onPollSensors();
                    } finally {
                      setPolling(false);
                    }
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-4 h-4 ${polling ? 'animate-spin' : ''}`} />
                  <span>
                    {polling
                      ? t('settings.sensorsSection.polling')
                      : t('settings.sensorsSection.pollNetwork')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!showAddSensor) {
                      void loadHaEntities();
                    }
                    setShowAddSensor((v) => !v);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('settings.sensorsSection.addSensor')}</span>
                </button>
              </>
            }
          />
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6">
            {/* Global Equipment Summary Metrics */}
            <div className="mb-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-500">
                  {t('settings.sensorsSection.availableDetectors')}
                </div>
                <div className="mt-1.5 text-2xl font-semibold text-slate-900 tabular-nums">
                  {sensorStats.availabilityPct}%
                </div>
                <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  {t('settings.sensorsSection.reachableCount', {
                    available: sensorStats.availableSensors,
                    total: sensorStats.totalSensors,
                  })}
                </div>
              </div>
              <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                <Wifi
                  className={`w-4 h-4 ${
                    sensorStats.availabilityPct === 100 ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-500">
                  {t('settings.sensorsSection.totalEquipments')}
                </div>
                <div className="mt-1.5 text-2xl font-semibold text-slate-900 tabular-nums">
                  {sensorStats.totalEquipments}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  {t('settings.sensorsSection.equipmentsBreakdown', {
                    sensors: sensorStats.totalSensors,
                    cameras: system.cameras.length,
                    sirens: system.sirens.length,
                    speakers: system.speakers.length,
                  })}
                </div>
              </div>
              <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                <Layers className="w-4 h-4 text-slate-700" />
              </div>
            </div>

            <div
              className={`rounded-xl border p-4 flex items-start justify-between gap-3 ${
                sensorStats.lowBatterySensors.length > 0
                  ? 'border-red-300 bg-red-50/70'
                  : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-500">
                  {t('settings.sensorsSection.lowBattery')}
                </div>
                <div
                  className={`mt-1.5 text-2xl font-semibold tabular-nums ${
                    sensorStats.lowBatterySensors.length > 0 ? 'text-red-700' : 'text-slate-900'
                  }`}
                >
                  {sensorStats.lowBatterySensors.length}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 truncate">
                  {sensorStats.lowBatterySensors.length === 0
                    ? t('settings.sensorsSection.noLowBattery')
                    : sensorStats.lowBatterySensors.map((s) => s.name).join(', ')}
                </div>
              </div>
              <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                <BatteryWarning
                  className={`w-4 h-4 ${
                    sensorStats.lowBatterySensors.length > 0 ? 'text-red-600' : 'text-emerald-600'
                  }`}
                />
              </div>
            </div>
          </div>

          {/* Add Sensor Form: Cascading Dropdowns (Type -> Available HA Sensors) + Cancel Button */}
          {showAddSensor && (
            <form
              onSubmit={(e) => void handleCreateSensor(e)}
              className="my-5 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
            >
              <div
                className={`grid grid-cols-1 gap-3 ${
                  newCat === 'technical' ? 'md:grid-cols-3' : 'md:grid-cols-2'
                }`}
              >
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {t('settings.sensorsSection.selectTypeLabel')}
                  </label>
                  <SearchableSelect
                    value={newCat}
                    onChange={(val) => handleCategoryChange(val as SensorCategory)}
                    searchPlaceholder={t('common.searchPlaceholder')}
                    emptyText={t('common.noResults')}
                    options={[
                      { value: 'opening', label: t('settings.sensorsSection.catOpeningOption') },
                      { value: 'motion', label: t('settings.sensorsSection.catMotionOption') },
                      { value: 'tamper', label: t('settings.sensorsSection.catTamperOption') },
                      { value: 'technical', label: t('settings.sensorsSection.catTechnicalOption') },
                    ]}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>

                {newCat === 'technical' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {t('settings.sensorsSection.techSubtypeLabel')}
                    </label>
                    <SearchableSelect
                      value={newTechType}
                      onChange={(val) => {
                        setNewTechType(val as TechnicalSubtype);
                        setSelectedSensorEntityId('');
                      }}
                      searchPlaceholder={t('common.searchPlaceholder')}
                      emptyText={t('common.noResults')}
                      options={[
                        { value: 'smoke', label: t('settings.sensorsSection.techSmoke') },
                        { value: 'no_co', label: t('settings.sensorsSection.techNoCo') },
                        { value: 'gas', label: t('settings.sensorsSection.techGas') },
                        { value: 'flood', label: t('settings.sensorsSection.techFlood') },
                      ]}
                      className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {t('settings.sensorsSection.selectHaSensorLabel')}
                  </label>
                  <SearchableSelect
                    required
                    disabled={loadingEntities || availableSensorsForCategory.length === 0}
                    value={selectedSensorEntityId}
                    onChange={(val) => handlePickSensorEntity(val)}
                    placeholder={
                      availableSensorsForCategory.length === 0
                        ? loadingEntities
                          ? t('settings.sensorsSection.loadingHaSensors')
                          : t('settings.sensorsSection.noHaSensorsForType')
                        : undefined
                    }
                    searchPlaceholder={t('common.searchPlaceholder')}
                    emptyText={t('common.noResults')}
                    options={availableSensorsForCategory.map((ent) => ({
                      value: ent.entityId,
                      label: `${ent.name} (${ent.entityId}${
                        ent.room && ent.room.toLowerCase() !== 'home assistant'
                          ? ` · ${ent.room}`
                          : ''
                      })`,
                    }))}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              <div className="max-w-xs">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {t('settings.logicsSection.sensorZoneLabel')}
                </label>
                <SearchableSelect
                  value={newSensorZoneId}
                  onChange={setNewSensorZoneId}
                  searchPlaceholder={t('common.searchPlaceholder')}
                  emptyText={t('common.noResults')}
                  options={[
                    { value: '', label: t('settings.logicsSection.unassignedZone') },
                    ...alarmZones.map((z) => ({ value: z.id, label: z.name })),
                  ]}
                  className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>

              {newCat === 'technical' || newCat === 'tamper' ? (
                <div className="pt-1">
                  <div className="inline-flex items-center px-3 py-2 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
                    {t('settings.sensorsSection.active24hInstant')}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                  {MODE_ORDER.map((m) => (
                    <div
                      key={m}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2"
                    >
                      <span className="text-xs font-medium text-slate-700">
                        {t('settings.modesSection.modeTitle', {
                          label: t(`modes.${m}.label`),
                        })}
                      </span>
                      <div className="min-w-[115px]">
                        <SearchableSelect
                          value={newModeRules[m]}
                          onChange={(val) =>
                            setNewModeRules((prev) => ({
                              ...prev,
                              [m]: val as SensorModeBehavior,
                            }))
                          }
                          searchPlaceholder={t('common.searchPlaceholder')}
                          emptyText={t('common.noResults')}
                          options={[
                            { value: 'off', label: t('settings.sensorsSection.behaviors.off') },
                            { value: 'delayed', label: t('settings.sensorsSection.behaviors.delayed') },
                            { value: 'instant', label: t('settings.sensorsSection.behaviors.instant') },
                          ]}
                          className="w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 bg-white"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={!selectedSensorEntityId}
                  className="min-h-[40px] px-5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  {t('settings.sensorsSection.saveSensor')}
                </button>
                <button
                  type="button"
                  onClick={handleCancelAddSensor}
                  className="min-h-[40px] px-5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                >
                  {t('settings.sensorsSection.cancelAddSensor')}
                </button>
              </div>
            </form>
          )}

          {/* Filter & Search Bar */}
          <div className="my-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100">
              {(['opening', 'motion', 'tamper', 'technical'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setFilter(cat)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    filter === cat
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(`settings.sensorsSection.categories.${cat}`)}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('settings.sensorsSection.searchPlaceholder')}
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>
          </div>

          {/* Sensors List */}
          {filteredSensors.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              {t('settings.sensorsSection.empty')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredSensors.map((sensor) => {
                const isOnline = sensor.online !== false;
                return (
                  <div
                    key={sensor.id}
                    className={`py-4 px-2 flex flex-col xl:flex-row xl:items-center justify-between gap-4 rounded-lg transition-colors ${
                      sensor.triggered
                        ? 'bg-red-50/70'
                        : !isOnline
                        ? 'bg-amber-50/60'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="mt-0.5 w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                        {sensorIcon(sensor)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-slate-900 truncate">
                            {sensor.name}
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              sensor.triggered
                                ? 'text-red-700'
                                : sensor.bypassed
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {sensor.triggered
                              ? t('settings.sensorsSection.triggered')
                              : sensor.bypassed
                              ? t('settings.sensorsSection.bypassed')
                              : t('settings.sensorsSection.normal')}
                          </span>
                          <button
                            type="button"
                            onClick={() => void onToggleSensorOnline(sensor.id)}
                            title={t('settings.sensorsSection.toggleOnlineTitle')}
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border cursor-pointer transition-colors ${
                              isOnline
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                                : 'bg-red-50 border-red-300 text-red-800 hover:bg-red-100'
                            }`}
                          >
                            {isOnline ? (
                              <>
                                <Wifi className="w-3 h-3" />
                                <span>{t('settings.sensorsSection.networkReachable')}</span>
                              </>
                            ) : (
                              <>
                                <WifiOff className="w-3 h-3" />
                                <span>{t('settings.sensorsSection.networkUnreachable')}</span>
                              </>
                            )}
                          </button>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono">{sensor.entityId}</span>
                          {sensor.room && sensor.room.toLowerCase() !== 'home assistant' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-slate-700">{sensor.room}</span>
                            </>
                          )}
                          {sensor.battery !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  sensor.battery <= 20
                                    ? 'tabular-nums font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md px-1.5 py-0.5'
                                    : 'tabular-nums'
                                }
                              >
                                {t('settings.sensorsSection.batteryPct', { pct: sensor.battery })}
                              </span>
                            </>
                          )}
                          {sensor.signalStrength !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums font-mono">
                                {sensor.signalStrength}{' '}
                                {sensor.signalUnit ?? (sensor.signalStrength < 0 ? 'dBm' : 'lqi')}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-1.5 tabular-nums">
                          <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {t('settings.sensorsSection.lastPolled')}{' '}
                            <span className="font-mono text-slate-700">
                              {formatDateTime(sensor.lastPolledAt || sensor.lastChanged)}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Per-Detector Zone & Mode Behavior Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {onUpdateSensorZone && (
                        <div className="flex flex-col gap-0.5 min-w-[130px]">
                          <span className="text-[10px] font-medium text-slate-500 px-1">
                            {t('settings.logicsSection.sensorZoneLabel')}
                          </span>
                          <SearchableSelect
                            ariaLabel={`${sensor.name} — ${t('settings.logicsSection.sensorZoneLabel')}`}
                            value={sensor.zoneId || ''}
                            onChange={(nextZoneId) =>
                              void onUpdateSensorZone(sensor.id, nextZoneId)
                            }
                            searchPlaceholder={t('common.searchPlaceholder')}
                            emptyText={t('common.noResults')}
                            options={[
                              { value: '', label: t('settings.logicsSection.unassignedZone') },
                              ...alarmZones.map((z) => ({ value: z.id, label: z.name })),
                            ]}
                            className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                      )}
                      {sensor.category === 'technical' ||
                      sensor.category === 'tamper' ||
                      sensor.always24h ? (
                        <div className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 flex items-center">
                          {t('settings.sensorsSection.active24hInstant')}
                        </div>
                      ) : (
                        <div className="grid gap-1.5 grid-cols-3">
                          {MODE_ORDER.map((m) => {
                            const val = sensor.modeRules?.[m] || 'off';
                            const label = t(`modes.${m}.label`);
                            return (
                              <div key={m} className="flex flex-col gap-0.5">
                                <span className="text-[10px] font-medium text-slate-500 px-1">
                                  {label}
                                </span>
                                <SearchableSelect
                                  ariaLabel={t('settings.sensorsSection.sensorModeAria', {
                                    name: sensor.name,
                                    label,
                                  })}
                                  value={val}
                                  onChange={(nextVal) =>
                                    void onUpdateSensorModeRules(sensor.id, {
                                      [m]: nextVal as SensorModeBehavior,
                                    })
                                  }
                                  searchPlaceholder={t('common.searchPlaceholder')}
                                  emptyText={t('common.noResults')}
                                  options={[
                                    {
                                      value: 'off',
                                      label: t('settings.sensorsSection.behaviors.off'),
                                      className: 'bg-white text-slate-900',
                                    },
                                    {
                                      value: 'delayed',
                                      label: t('settings.sensorsSection.behaviors.delayed'),
                                      className: 'bg-white text-slate-900',
                                    },
                                    {
                                      value: 'instant',
                                      label: t('settings.sensorsSection.behaviors.instant'),
                                      className: 'bg-white text-slate-900',
                                    },
                                  ]}
                                  className={`w-full min-h-[36px] rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${BEHAVIOR_STYLES[val]}`}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Sensor Actions */}
                    <div className="flex items-center gap-2 shrink-0 self-end xl:self-center">
                      <button
                        type="button"
                        onClick={() => void onTriggerSensor(sensor.id, !sensor.triggered)}
                        className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          sensor.triggered
                            ? 'bg-red-600 border-red-700 text-white hover:bg-red-700'
                            : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        {sensor.triggered
                          ? t('settings.sensorsSection.closeNormal')
                          : t('settings.sensorsSection.simulate')}
                      </button>
                      {!sensor.always24h &&
                        sensor.category !== 'tamper' &&
                        sensor.category !== 'technical' && (
                        <button
                          type="button"
                          onClick={() => void onBypassSensor(sensor.id)}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {sensor.bypassed
                            ? t('settings.sensorsSection.reintegrate')
                            : t('settings.sensorsSection.bypass')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void onDeleteSensor(sensor.id)}
                        aria-label={t('settings.sensorsSection.deleteAria', { name: sensor.name })}
                        className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Claviers Physiques déportés */}
          <div className="mt-6 pt-6 border-t border-slate-200 space-y-4">
            <div className="rounded-xl bg-slate-100/80 border border-slate-200 border-l-4 border-l-slate-900 px-4 py-3 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0">
                  <Keyboard className="w-4 h-4 text-slate-800" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900 leading-snug">
                    {t('settings.sensorsSection.physicalKeypadsTitle')}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 leading-snug">
                    {t('settings.sensorsSection.physicalKeypadsSubtitle')}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void loadHaEntities()}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingEntities ? 'animate-spin' : ''}`} />
                  <span>{t('settings.broadcastersSection.refreshDevices')}</span>
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(system.physicalKeypadsEnabled)}
                  onClick={() =>
                    void onUpdateKeypadsConfig({
                      physicalKeypadsEnabled: !system.physicalKeypadsEnabled,
                    })
                  }
                  className={`min-h-[34px] px-3 py-1 rounded-lg border flex items-center gap-2 text-xs font-medium cursor-pointer transition-colors ${
                    system.physicalKeypadsEnabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  <span>{system.physicalKeypadsEnabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <SearchableSelect
                ariaLabel={t('settings.sensorsSection.physicalKeypadsTitle')}
                value=""
                onChange={(entityId) => {
                  if (!entityId) return;
                  const current = system.selectedKeypads || [];
                  if (!current.includes(entityId)) {
                    void onUpdateKeypadsConfig({ selectedKeypads: [...current, entityId] });
                  }
                }}
                placeholder={
                  availableKeypads.length === 0
                    ? t('settings.sensorsSection.noKeypadsAvailable')
                    : `-- ${t('settings.sensorsSection.addKeypadOption')} --`
                }
                searchPlaceholder={t('common.searchPlaceholder')}
                emptyText={t('common.noResults')}
                options={availableKeypads
                  .filter((kp) => !(system.selectedKeypads || []).includes(kp.entityId))
                  .map((kp) => ({
                    value: kp.entityId,
                    label: `${kp.name} (${kp.entityId}${kp.room ? ` · ${kp.room}` : ''})`,
                  }))}
                disabled={availableKeypads.length === 0}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
              />

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = customKeypadEntity.trim();
                  if (!val) return;
                  const current = system.selectedKeypads || [];
                  if (!current.includes(val)) {
                    void onUpdateKeypadsConfig({ selectedKeypads: [...current, val] });
                  }
                  setCustomKeypadEntity('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={customKeypadEntity}
                  onChange={(e) => setCustomKeypadEntity(e.target.value)}
                  placeholder={t('settings.sensorsSection.keypadCustomPlaceholder')}
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer shrink-0"
                >
                  {t('settings.broadcastersSection.addCustomBtn')}
                </button>
              </form>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(system.selectedKeypads || []).map((entityId) => {
                const match = availableKeypads.find((k) => k.entityId === entityId);
                return (
                  <span
                    key={entityId}
                    title={entityId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 text-white text-xs font-medium"
                  >
                    <Keyboard className="w-3 h-3 text-slate-300 shrink-0" />
                    <span>{match ? match.name : entityId}</span>
                    {match && (
                      <span className="text-[10px] font-mono text-slate-300 hidden sm:inline">
                        ({entityId})
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const next = (system.selectedKeypads || []).filter((id) => id !== entityId);
                        void onUpdateKeypadsConfig({ selectedKeypads: next });
                      }}
                      className="w-3.5 h-3.5 rounded-full hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer"
                      title={t('common.remove')}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
              {(!system.selectedKeypads || system.selectedKeypads.length === 0) && (
                <span className="text-xs text-slate-400 italic">
                  {t('settings.sensorsSection.noKeypadsSelected')}
                </span>
              )}
            </div>
          </div>
        </section>
        </div>
      )}

      {/* SECTION 2 : DIFFUSEURS (Enceintes CRUD + TTS + Push Mobile + Paramétrage Alerte Contrainte) */}
      {showBroadcasters && (
        <div className="space-y-6">
          <SettingsTabHeader
            title={t('settings.broadcastersTab.title')}
            subtitle={t('settings.broadcastersTab.subtitle')}
            icon={<Megaphone className="w-5 h-5" />}
          />

          <TtsView
            system={system}
            availableSpeakers={haSpeakersCatalog}
            onAddSpeaker={onAddSpeaker}
            onUpdateSpeaker={onUpdateSpeaker}
            onDeleteSpeaker={onDeleteSpeaker}
            onUpdateRule={onUpdateRule}
            onAnnounce={onAnnounce}
          />

          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <SettingsCardHeader
              title={t('settings.broadcastersSection.title')}
              subtitle={t('settings.broadcastersSection.subtitle')}
              icon={<Smartphone className="w-4 h-4" />}
              actions={
                <button
                  type="button"
                  onClick={() => void onTogglePushMobile(!pushMobileEnabled)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer shrink-0 transition-colors ${
                    pushMobileEnabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {pushMobileEnabled
                    ? t('settings.broadcastersSection.pushMobileOn')
                    : t('settings.broadcastersSection.pushMobileOff')}
                </button>
              }
            />

            {/* Home Assistant notify.mobile_app Controls */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                    <Smartphone className="w-4 h-4 text-slate-700" />
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      {t('settings.broadcastersSection.mobileAppLabel')}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t('settings.broadcastersSection.mobileAppHint')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadHaEntities()}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingEntities ? 'animate-spin' : ''}`} />
                  <span>{t('settings.broadcastersSection.refreshDevices')}</span>
                </button>
              </div>

              {/* Push Notification Mode Choice: Default vs Custom Script */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setPushFeedback(null);
                    void onUpdatePushConfig?.({ pushNotificationMode: 'default' });
                  }}
                  className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
                    pushMode === 'default'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <span
                      className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                        pushMode === 'default' ? 'border-white' : 'border-slate-400'
                      }`}
                    >
                      {pushMode === 'default' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                    </span>
                    <span>{t('settings.broadcastersSection.pushModeDefault')}</span>
                  </div>
                  <p
                    className={`text-[11px] mt-1 pl-5 ${
                      pushMode === 'default' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {t('settings.broadcastersSection.pushModeDefaultHint')}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPushFeedback(null);
                    void onUpdatePushConfig?.({ pushNotificationMode: 'custom_script' });
                  }}
                  className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
                    pushMode === 'custom_script'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <span
                      className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                        pushMode === 'custom_script' ? 'border-white' : 'border-slate-400'
                      }`}
                    >
                      {pushMode === 'custom_script' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      )}
                    </span>
                    <span>{t('settings.broadcastersSection.pushModeCustomScript')}</span>
                  </div>
                  <p
                    className={`text-[11px] mt-1 pl-5 ${
                      pushMode === 'custom_script' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    {t('settings.broadcastersSection.pushModeCustomScriptHint')}
                  </p>
                </button>
              </div>

              {pushMode === 'default' ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <SearchableSelect
                      ariaLabel={t('settings.broadcastersSection.mobileAppLabel')}
                      value=""
                      onChange={(serviceId) => {
                        if (!serviceId) return;
                        setPushFeedback(null);
                        const current = system.notifyServices || [];
                        if (!current.includes(serviceId)) {
                          void onUpdateNotifyServices([...current, serviceId]);
                        }
                      }}
                      placeholder={
                        availableNotifyDevices.length === 0
                          ? t('settings.broadcastersSection.noMobileAppAvailable')
                          : `-- ${t('settings.broadcastersSection.addMobileAppOption')} --`
                      }
                      searchPlaceholder={t('common.searchPlaceholder')}
                      emptyText={t('common.noResults')}
                      options={availableNotifyDevices
                        .filter((dev) => !(system.notifyServices || []).includes(dev.entityId))
                        .map((dev) => ({
                          value: dev.entityId,
                          label: `${dev.name} (${dev.entityId})`,
                        }))}
                      disabled={availableNotifyDevices.length === 0}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                    />

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const raw = customNotifyService.trim().toLowerCase();
                        if (!raw) return;
                        const normalized = raw.startsWith('notify.') ? raw : `notify.${raw}`;
                        if (!normalized.startsWith('notify.mobile_app_')) {
                          setPushFeedback(t('settings.broadcastersSection.mobileAppInvalidService'));
                          return;
                        }
                        setPushFeedback(null);
                        const current = system.notifyServices || [];
                        if (!current.includes(normalized)) {
                          void onUpdateNotifyServices([...current, normalized]);
                        }
                        setCustomNotifyService('');
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={customNotifyService}
                        onChange={(e) => setCustomNotifyService(e.target.value)}
                        placeholder={t('settings.broadcastersSection.mobileAppCustomPlaceholder')}
                        className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400"
                      />
                      <button
                        type="submit"
                        className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 cursor-pointer shrink-0"
                      >
                        {t('settings.broadcastersSection.addCustomBtn')}
                      </button>
                    </form>
                  </div>

                  {/* Selected notify.mobile_app devices chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {(system.notifyServices || []).map((serviceId) => {
                      const devMatch = availableNotifyDevices.find((d) => d.entityId === serviceId);
                      const displayName = devMatch
                        ? `${devMatch.name}`
                        : serviceId.replace(/^notify\.mobile_app_/, '');
                      return (
                        <span
                          key={serviceId}
                          title={serviceId}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 text-white text-xs font-medium"
                        >
                          <Smartphone className="w-3 h-3 text-slate-300 shrink-0" />
                          <span>{displayName}</span>
                          <span className="text-[10px] font-mono text-slate-300 hidden sm:inline">
                            ({serviceId})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const next = (system.notifyServices || []).filter(
                                (id) => id !== serviceId
                              );
                              void onUpdateNotifyServices(next);
                            }}
                            className="w-3.5 h-3.5 rounded-full hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer"
                            title={t('common.remove')}
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                    {(!system.notifyServices || system.notifyServices.length === 0) && (
                      <span className="text-xs text-slate-400 italic">
                        {t('settings.broadcastersSection.noMobileAppSelected')}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <FileCode2 className="w-4 h-4 text-slate-700" />
                    <span>{t('settings.broadcastersSection.customScriptSelectLabel')}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[220px]">
                      <SearchableSelect
                        ariaLabel={t('settings.broadcastersSection.customScriptSelectLabel')}
                        value={system.pushCustomScriptEntityId || ''}
                        onChange={(scriptId) => {
                          if (!scriptId) return;
                          setPushFeedback(null);
                          const chosen = availableScripts.find((sc) => sc.entityId === scriptId);
                          const visibleFields = chosen
                            ? chosen.fields.filter((f) => !isScriptMessageField(f))
                            : [];
                          if (chosen && visibleFields.length > 0) {
                            const existingParams =
                              system.pushCustomScriptEntityId === scriptId
                                ? system.pushCustomScriptParams
                                : undefined;
                            openScriptParamsModal(chosen, existingParams);
                          } else {
                            void onUpdatePushConfig?.({
                              pushNotificationMode: 'custom_script',
                              pushCustomScriptEntityId: scriptId,
                              pushCustomScriptParams: {},
                            });
                          }
                        }}
                        placeholder={
                          availableScripts.length === 0
                            ? t('settings.broadcastersSection.noScriptsAvailable')
                            : t('settings.broadcastersSection.customScriptPlaceholder')
                        }
                        searchPlaceholder={t('common.searchPlaceholder')}
                        emptyText={t('common.noResults')}
                        options={availableScripts.map((sc) => ({
                          value: sc.entityId,
                          label: `${sc.name} (${sc.entityId})`,
                        }))}
                        disabled={availableScripts.length === 0}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>

                    {selectedScriptObj && selectedScriptVisibleFields.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          openScriptParamsModal(selectedScriptObj, system.pushCustomScriptParams)
                        }
                        className="min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>{t('settings.broadcastersSection.customScriptConfigureBtn')}</span>
                      </button>
                    )}
                  </div>

                  {selectedScriptObj && selectedScriptVisibleFields.length === 0 && (
                    <p className="text-[11px] text-slate-500">
                      {t('settings.broadcastersSection.customScriptNoParams')}
                    </p>
                  )}

                  {selectedScriptHasMessageField && (
                    <p className="text-[11px] text-slate-500">
                      {t('settings.broadcastersSection.customScriptAutoMessageNote')}
                    </p>
                  )}

                  {selectedScriptObj &&
                    selectedScriptVisibleFields.length > 0 &&
                    system.pushCustomScriptParams &&
                    Object.keys(system.pushCustomScriptParams).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {Object.entries(system.pushCustomScriptParams)
                          .filter(([k]) => {
                            const fMeta = selectedScriptObj.fields.find((f) => f.name === k);
                            return !isScriptMessageField({ name: k, label: fMeta?.label });
                          })
                          .map(([k, v]) => (
                            <span
                              key={k}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] text-slate-700 font-mono"
                            >
                              <span className="text-slate-500">{k}:</span>
                              <span>{String(v)}</span>
                            </span>
                          ))}
                      </div>
                    )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={!pushMobileEnabled}
                  onClick={async () => {
                    setPushFeedback(null);
                    setPushFeedbackIsError(false);
                    try {
                      const msg = await onTestPush();
                      setPushFeedback(
                        msg ||
                          (pushMode === 'custom_script'
                            ? t('settings.broadcastersSection.customScriptTestSent')
                            : t('settings.broadcastersSection.mobileAppTestSent'))
                      );
                    } catch (err) {
                      setPushFeedbackIsError(true);
                      setPushFeedback(
                        err instanceof Error && err.message
                          ? err.message
                          : t('settings.broadcastersSection.mobileAppTestError')
                      );
                    }
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
                >
                  <Bell className="w-4 h-4" />
                  <span>{t('settings.broadcastersSection.testPushBtn')}</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleAudio}
                  className={`min-h-[42px] px-4 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-2 cursor-pointer ${
                    audioEnabled
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  {audioEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                  <span>
                    {audioEnabled
                      ? t('settings.broadcastersSection.voiceOnBtn')
                      : t('settings.broadcastersSection.voiceOffBtn')}
                  </span>
                </button>
              </div>

              {pushFeedback && (
                <div
                  role={pushFeedbackIsError ? 'alert' : 'status'}
                  className={`rounded-lg border px-3 py-2 text-xs ${
                    pushFeedbackIsError
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  {pushFeedback}
                </div>
              )}
            </div>

            {/* Alert Channel Settings (moved from Users tab to Diffuseurs) */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-800">
                  {t('settings.usersSection.alertConfigTitle')}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t('settings.broadcastersSection.duressAlertHint')}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 cursor-pointer hover:bg-slate-100/70 transition-colors">
                  <div>
                    <div className="text-xs font-medium text-slate-900">
                      {t('settings.usersSection.alertPushTitle')}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {t('settings.usersSection.alertPushDesc')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(system.duressConfig?.alertChannels?.push)}
                    onChange={(e) =>
                      void onUpdateDuressConfig({
                        alertChannels: {
                          push: e.target.checked,
                          other: Boolean(system.duressConfig?.alertChannels?.other),
                        },
                      })
                    }
                    className="w-4 h-4 mt-0.5 accent-slate-900 shrink-0"
                  />
                </label>

                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                  <label className="flex items-start justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="text-xs font-medium text-slate-900">
                        {t('settings.usersSection.alertOtherTitle')}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {t('settings.usersSection.alertOtherDesc')}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(system.duressConfig?.alertChannels?.other)}
                      onChange={(e) =>
                        void onUpdateDuressConfig({
                          alertChannels: {
                            push: Boolean(system.duressConfig?.alertChannels?.push),
                            other: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 mt-0.5 accent-slate-900 shrink-0"
                    />
                  </label>

                  {system.duressConfig?.alertChannels?.other && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void onUpdateDuressConfig({ otherNote: duressNote });
                      }}
                      className="flex gap-2 pt-1"
                    >
                      <input
                        type="text"
                        value={duressNote}
                        onChange={(e) => setDuressNote(e.target.value)}
                        placeholder={t('settings.usersSection.alertOtherPlaceholder')}
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer shrink-0"
                      >
                        {t('settings.usersSection.ok')}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* SECTION 3 : UTILISATEURS (Codes PIN masqués ****** + Badges RFID/NFC + Code sous contrainte) */}
      {showUsers && (
        <div className="space-y-6">
          <SettingsTabHeader
            title={t('settings.usersTab.title')}
            subtitle={t('settings.usersTab.subtitle')}
            icon={<Users className="w-5 h-5" />}
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* PIN Users */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.usersSection.pinTitle')}
              subtitle={t('settings.usersSection.pinSubtitle')}
              icon={<KeyRound className="w-4 h-4" />}
            />

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!pinName.trim() || !/^\d{4,8}$/.test(pinCode.trim())) return;
                void onAddPin(pinName.trim(), pinCode.trim(), pinRole);
                setPinName('');
                setPinCode('');
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input
                type="text"
                required
                value={pinName}
                onChange={(e) => setPinName(e.target.value)}
                placeholder={t('settings.usersSection.namePlaceholder')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <PasswordInput
                inputMode="numeric"
                required
                pattern="\d{4,8}"
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder={t('settings.usersSection.pinPlaceholder')}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
              />
              <SearchableSelect
                value={pinRole}
                onChange={(val) => setPinRole(val as PinUser['role'])}
                searchPlaceholder={t('common.searchPlaceholder')}
                emptyText={t('common.noResults')}
                options={[
                  { value: 'admin', label: t('settings.usersSection.roles.admin') },
                  { value: 'resident', label: t('settings.usersSection.roles.resident') },
                  { value: 'invite', label: t('settings.usersSection.roles.invite') },
                ]}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
              <button
                type="submit"
                className="min-h-[40px] rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
              >
                {t('settings.usersSection.addPin')}
              </button>
            </form>

            <div className="divide-y divide-slate-100">
              {system.pinUsers.map((user) => (
                <div key={user.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{user.name}</div>
                    <div className="text-xs text-slate-500 font-mono">
                      {t('settings.usersSection.codePrefix', { code: '******' })} ·{' '}
                      {t(`settings.usersSection.roles.${user.role}`)} ·{' '}
                      {user.active
                        ? t('settings.usersSection.active')
                        : t('settings.usersSection.disabled')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditPinModal(user)}
                      aria-label={t('settings.usersSection.editAria', { name: user.name })}
                      title={t('settings.usersSection.editPin')}
                      className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onTogglePin(user.id)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      {user.active
                        ? t('settings.usersSection.suspend')
                        : t('settings.usersSection.activate')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeletePin(user.id)}
                      aria-label={t('settings.usersSection.deleteAria', { name: user.name })}
                      className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {editingPinUser && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
                <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
                  <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                        <KeyRound className="w-4 h-4" />
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {t('settings.usersSection.editPin')}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingPinUser(null)}
                      className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <form onSubmit={(e) => void handleSavePinEdit(e)} className="p-5 space-y-4">
                    {editPinError && (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                        {editPinError}
                      </div>
                    )}

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('settings.guestsSection.nameLabel')} *
                      </label>
                      <input
                        type="text"
                        required
                        value={editPinName}
                        onChange={(e) => setEditPinName(e.target.value)}
                        placeholder={t('settings.usersSection.namePlaceholder')}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('settings.guestsSection.pinLabel')}
                      </label>
                      <PasswordInput
                        inputMode="numeric"
                        value={editPinCode}
                        onChange={(e) => setEditPinCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        placeholder={t('settings.guestsSection.pinKeepPlaceholder')}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('settings.usersSection.roleLabel')}
                      </label>
                      <SearchableSelect
                        value={editPinRole}
                        onChange={(val) => setEditPinRole(val as PinUser['role'])}
                        searchPlaceholder={t('common.searchPlaceholder')}
                        emptyText={t('common.noResults')}
                        options={[
                          { value: 'admin', label: t('settings.usersSection.roles.admin') },
                          { value: 'resident', label: t('settings.usersSection.roles.resident') },
                          { value: 'invite', label: t('settings.usersSection.roles.invite') },
                        ]}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setEditingPinUser(null)}
                        className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="submit"
                        disabled={savingPinEdit}
                        className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{savingPinEdit ? t('common.saving') : t('common.save')}</span>
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </section>

          {/* RFID Badges */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.usersSection.rfidTitle')}
              subtitle={t('settings.usersSection.rfidSubtitle')}
              icon={<CreditCard className="w-4 h-4" />}
            />

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!rfidUid.trim() || !rfidLabel.trim()) return;
                void onAddRfid(
                  rfidUid.trim(),
                  rfidLabel.trim(),
                  rfidUser.trim() || rfidLabel.trim(),
                  rfidTargetMode
                );
                setRfidUid('');
                setRfidLabel('');
                setRfidUser('');
                setRfidTargetMode('armed_away');
              }}
              className="grid grid-cols-1 sm:grid-cols-5 gap-2"
            >
              <input
                type="text"
                required
                value={rfidUid}
                onChange={(e) => setRfidUid(e.target.value)}
                placeholder={t('settings.usersSection.uidPlaceholder')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
              />
              <input
                type="text"
                required
                value={rfidLabel}
                onChange={(e) => setRfidLabel(e.target.value)}
                placeholder={t('settings.usersSection.badgeLabelPlaceholder')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <input
                type="text"
                value={rfidUser}
                onChange={(e) => setRfidUser(e.target.value)}
                placeholder={t('settings.usersSection.holderPlaceholder')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <select
                aria-label={t('settings.usersSection.rfidModeLabel')}
                value={rfidTargetMode}
                onChange={(e) => setRfidTargetMode(e.target.value as ArmMode)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                <option value="armed_away">{t('modes.armed_away.label')}</option>
                <option value="armed_home">{t('modes.armed_home.label')}</option>
                <option value="armed_night">{t('modes.armed_night.label')}</option>
              </select>
              <button
                type="submit"
                className="min-h-[40px] rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
              >
                {t('settings.usersSection.enrollBadge')}
              </button>
            </form>

            <div className="divide-y divide-slate-100">
              {system.rfidBadges.map((badge) => (
                <div key={badge.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{badge.label}</div>
                    <div className="text-xs text-slate-500 font-mono truncate">
                      {badge.uid} · {badge.userName} ·{' '}
                      {t('settings.usersSection.scansCount', { count: badge.scanCount })} ·{' '}
                      {badge.active
                        ? t('settings.usersSection.authorized')
                        : t('settings.usersSection.revoked')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label={`${t('settings.usersSection.rfidModeLabel')} — ${badge.label}`}
                      value={badge.targetMode || 'armed_away'}
                      onChange={(e) => void onUpdateRfid(badge.id, e.target.value as ArmMode)}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                    >
                      <option value="armed_away">{t('modes.armed_away.label')}</option>
                      <option value="armed_home">{t('modes.armed_home.label')}</option>
                      <option value="armed_night">{t('modes.armed_night.label')}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void onToggleRfid(badge.id)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      {badge.active
                        ? t('settings.usersSection.revoke')
                        : t('settings.usersSection.authorize')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteRfid(badge.id)}
                      aria-label={t('settings.usersSection.deleteAria', { name: badge.label })}
                      className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Duress Disarm Code Configuration */}
          <section className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <SettingsCardHeader
              title={t('settings.usersSection.duressTitle')}
              subtitle={t('settings.usersSection.duressSubtitle')}
              icon={<ShieldAlert className="w-4 h-4" />}
              accent="red"
              actions={
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateDuressConfig({
                      enabled: !system.duressConfig?.enabled,
                    })
                  }
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer shrink-0 transition-colors ${
                    system.duressConfig?.enabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {system.duressConfig?.enabled
                    ? t('settings.usersSection.duressEnabled')
                    : t('settings.usersSection.duressDisabled')}
                </button>
              }
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!/^\d{4,8}$/.test(duressCode.trim())) return;
                  void onUpdateDuressConfig({
                    enabled: true,
                    code: duressCode.trim(),
                  });
                  setDuressCode('');
                }}
                className="space-y-2"
              >
                <label className="block text-xs font-medium text-slate-700">
                  {t('settings.usersSection.duressCodeLabel')}
                </label>
                <div className="flex gap-2">
                  <PasswordInput
                    inputMode="numeric"
                    required
                    pattern="\d{4,8}"
                    value={duressCode}
                    onChange={(e) => setDuressCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="******"
                    wrapperClassName="flex-1"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    {t('settings.usersSection.saveCode')}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  {t('settings.usersSection.duressAlertMovedHint')}
                </p>
              </form>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  {t('settings.usersSection.duressActionsTitle')}
                </div>
                <ul className="space-y-1.5 text-xs text-slate-600">
                  <li className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-900 shrink-0" />
                    <span>{t('settings.usersSection.duressActionDisarm')}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-600 shrink-0" />
                    <span>{t('settings.usersSection.duressActionAlert')}</span>
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* Guest PIN Management (Invités) */}
          <GuestUsersSection
            guests={system.guestUsers || []}
            recipients={system.guestAlertRecipients || []}
            availableRecipients={availableNotifyDevices}
            onAddGuest={onAddGuest}
            onUpdateGuest={onUpdateGuest}
            onDeleteGuest={onDeleteGuest}
            onUpdateRecipients={onUpdateGuestRecipients}
          />
          </div>
        </div>
      )}

      {/* SECTION 4 : CAMÉRAS & SIRÈNES */}
      {showCameras && (
        <CamerasSirensView
          system={system}
          onToggleCamera={onToggleCamera}
          onAddCamera={onAddCamera}
          onUpdateCamera={onUpdateCamera}
          onDeleteCamera={onDeleteCamera}
          onTestCameraRecording={onTestCameraRecording}
          onToggleSiren={onToggleSiren}
          onUpdateSirenDuration={onUpdateSirenDuration}
          onAddSiren={onAddSiren}
          onUpdateSiren={onUpdateSiren}
          onDeleteSiren={onDeleteSiren}
          onSilenceAllSirens={onSilenceAllSirens}
          availableCameras={haCamerasCatalog}
          availableSirens={haSirensCatalog}
          availableMotionSensors={haSensorsCatalog.filter(
            (s) =>
              s.category === 'motion' ||
              s.deviceClass === 'motion' ||
              s.deviceClass === 'occupancy' ||
              s.deviceClass === 'presence' ||
              s.entityId.toLowerCase().includes('motion') ||
              s.entityId.toLowerCase().includes('mouvement')
          )}
        />
      )}

      {/* SECTION 5 : ZONES & PERSONNES */}
      {showZonesPersons && (
        <div className="space-y-6">
          <SettingsTabHeader
            title={t('settings.zonesTab.title')}
            subtitle={t('settings.zonesTab.subtitle')}
            icon={<MapPin className="w-5 h-5" />}
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Zones HA */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.zonesPersonsSection.zonesTitle')}
              subtitle={t('settings.zonesPersonsSection.zonesSubtitle')}
              icon={<MapPin className="w-4 h-4" />}
            />

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.zonesPersonsSection.homeZoneLabel')}
              </label>
              <SearchableSelect
                value={system.zonesAndPersons?.homeZoneId || 'zone.home'}
                onChange={(val) => void onUpdateZonesPersons({ homeZoneId: val })}
                searchPlaceholder={t('common.searchPlaceholder')}
                emptyText={t('common.noResults')}
                options={(system.haZones || []).map((z) => ({
                  value: z.entityId,
                  label: `${z.name} (${z.entityId})`,
                }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  {t('settings.logicsSection.customZonesTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t('settings.logicsSection.customZonesHint')}
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newAlarmZoneName}
                  onChange={(e) => setNewAlarmZoneName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddAlarmZone();
                    }
                  }}
                  placeholder={t('settings.logicsSection.addZonePlaceholder')}
                  className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
                <button
                  type="button"
                  disabled={!newAlarmZoneName.trim()}
                  onClick={handleAddAlarmZone}
                  className="min-h-[36px] px-3.5 py-2 rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('settings.logicsSection.addZoneBtn')}</span>
                </button>
              </div>

              <div className="space-y-1.5 pt-1">
                {alarmZones.map((zone) => {
                  const sensorCount = (system.sensors || []).filter(
                    (s) => s.zoneId === zone.id
                  ).length;
                  const isEditing = editingZoneId === zone.id;
                  return (
                    <div
                      key={zone.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2"
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <input
                            type="text"
                            autoFocus
                            value={editingZoneName}
                            onChange={(e) => setEditingZoneName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRenameAlarmZone(zone.id);
                              } else if (e.key === 'Escape') {
                                setEditingZoneId(null);
                                setEditingZoneName('');
                              }
                            }}
                            className="flex-1 min-w-0 rounded border border-slate-400 bg-white px-2 py-1 text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => handleRenameAlarmZone(zone.id)}
                            className="px-2 py-1 rounded bg-slate-900 text-white text-[11px] font-medium cursor-pointer"
                          >
                            {t('common.save')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingZoneId(null);
                              setEditingZoneName('');
                            }}
                            className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-600 text-[11px] cursor-pointer"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {zone.name}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                              {t('settings.logicsSection.zoneSensorsCount', {
                                count: sensorCount,
                              })}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label={t('settings.logicsSection.renameZoneAria')}
                              title={t('settings.logicsSection.renameZoneAria')}
                              onClick={() => {
                                setEditingZoneId(zone.id);
                                setEditingZoneName(zone.name);
                              }}
                              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={alarmZones.length <= 1}
                              aria-label={t('settings.logicsSection.deleteZoneAria', {
                                name: zone.name,
                              })}
                              title={t('settings.logicsSection.deleteZoneAria', {
                                name: zone.name,
                              })}
                              onClick={() => handleDeleteAlarmZone(zone.id)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Personnes HA */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.zonesPersonsSection.personsTitle')}
              subtitle={t('settings.zonesPersonsSection.personsSubtitle')}
              icon={<UserCheck className="w-4 h-4" />}
            />

            {(() => {
              const geoLimit = Math.max(10, system.logics?.geoReminderDistanceMeters ?? 250);
              const selectedIds = system.zonesAndPersons?.selectedPersons || [];
              const trackedPersons = (system.haPersons || []).filter((p) =>
                selectedIds.includes(p.entityId)
              );
              const awayCount = trackedPersons.filter((p) => {
                const isPHome =
                  typeof p.atHome === 'boolean'
                    ? p.atHome
                    : String(p.state || '').trim().toLowerCase() === 'home' ||
                      (typeof p.distanceMeters === 'number' && p.distanceMeters <= geoLimit);
                return !isPHome;
              }).length;
              const alarmLabelMap: Record<string, string> = {
                disarmed: 'Désarmé',
                arming: 'Armement en cours',
                armed_home: 'Armé Présent',
                armed_away: 'Armé Absent',
                armed_night: 'Armé Nuit',
                pending: 'Délai d’entrée',
                triggered: 'Déclenchée',
              };
              const curAlarmLabel = alarmLabelMap[system.alarmState] || system.alarmState;
              return (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    État alarme : <strong>{curAlarmLabel}</strong> · Armement auto :{' '}
                    <strong className={system.logics?.geoAutoArmEnabled ? 'text-emerald-700' : 'text-amber-700'}>
                      {system.logics?.geoAutoArmEnabled ? `ON (${geoLimit} m)` : 'OFF'}
                    </strong>
                  </span>
                  <span className="font-mono text-slate-600">
                    {awayCount}/{trackedPersons.length} absente(s)
                  </span>
                </div>
              );
            })()}

            {simFeedback && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start justify-between gap-2 ${
                  simFeedback.tone === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : simFeedback.tone === 'err'
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-amber-50 border-amber-200 text-amber-950'
                }`}
              >
                <span>{simFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setSimFeedback(null)}
                  className="text-current/70 hover:text-current cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="space-y-2.5">
              {(system.haPersons || []).map((person) => {
                const checked = (system.zonesAndPersons?.selectedPersons || []).includes(
                  person.entityId
                );
                const geoLimit = Math.max(10, system.logics?.geoReminderDistanceMeters ?? 250);
                const isHome =
                  typeof person.atHome === 'boolean'
                    ? person.atHome
                    : String(person.state || '').trim().toLowerCase() === 'home' ||
                      (typeof person.distanceMeters === 'number' &&
                        person.distanceMeters <= geoLimit);
                const applyFeedback = (res: { ok: boolean; message?: string; error?: string }) => {
                  if (!res.ok) {
                    setSimFeedback({ tone: 'err', text: res.error || t('nav.actionImpossible') });
                    return;
                  }
                  const msg = (res.message || '').trim();
                  if (!msg) return;
                  const low = msg.toLowerCase();
                  const isSuccess =
                    low.includes('armement automatique lancé') ||
                    low.includes('armement automatique réorienté') ||
                    low.includes('armement automatique en mode absent déjà en cours') ||
                    low.includes('alarme armée automatiquement') ||
                    low.includes('déjà armée en mode absent') ||
                    low.includes('bascule automatique') ||
                    low.includes('désarmement automatique effectué');
                  setSimFeedback({ tone: isSuccess ? 'ok' : 'warn', text: msg });
                };
                return (
                  <div
                    key={person.entityId}
                    className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                      checked
                        ? 'bg-slate-50 border-slate-900'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {person.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {person.entityId} ·{' '}
                          <span className={isHome ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                            {isHome
                              ? t('settings.zonesPersonsSection.personHome')
                              : t('settings.zonesPersonsSection.personAway')}
                          </span>
                          {typeof person.distanceMeters === 'number'
                            ? ` (${person.distanceMeters} m)`
                            : ''}
                          {person.simulated ? ' · simulé' : ''}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleTogglePersonSelection(person.entityId)}
                        className="w-4 h-4 accent-slate-900 shrink-0"
                      />
                    </label>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isHome}
                        onClick={async (e) => {
                          e.stopPropagation();
                          applyFeedback(await onSimulatePerson(person.entityId, false));
                        }}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                          isHome
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 cursor-pointer'
                        }`}
                      >
                        {t('settings.zonesPersonsSection.simHome')}
                      </button>
                      <button
                        type="button"
                        disabled={!isHome}
                        onClick={async (e) => {
                          e.stopPropagation();
                          applyFeedback(await onSimulatePerson(person.entityId, true));
                        }}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                          !isHome
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-amber-50 hover:border-amber-300 hover:text-amber-800 cursor-pointer'
                        }`}
                      >
                        {t('settings.zonesPersonsSection.simAway')}
                      </button>
                      {person.simulated && onResetPersonSimulation && (
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            applyFeedback(await onResetPersonSimulation(person.entityId));
                          }}
                          className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer transition-colors"
                        >
                          État réel
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          </div>
        </div>
      )}

      {/* SECTION 6 : LOGIQUES (Comportements & détections + Géolocalisation) */}
      {showLogics && (
        <div className="space-y-6">
          <SettingsTabHeader
            title={t('settings.logicsTab.title')}
            subtitle={t('settings.logicsTab.subtitle')}
            icon={<Cpu className="w-5 h-5" />}
          />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Comportements & détections */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <SettingsCardHeader
              title={t('settings.logicsSection.behaviorsTitle')}
              subtitle={t('settings.logicsSection.behaviorsSubtitle')}
              icon={<ShieldAlert className="w-4 h-4" />}
            />

            {/* Confirmation d'intrusion switch */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {t('settings.logicsSection.intrusionConfirmTitle')}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    {t('settings.logicsSection.intrusionConfirmDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(system.logics?.intrusionConfirmationEnabled)}
                  onClick={() =>
                    void onUpdateLogics({
                      intrusionConfirmationEnabled: !system.logics?.intrusionConfirmationEnabled,
                    })
                  }
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                    system.logics?.intrusionConfirmationEnabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  {system.logics?.intrusionConfirmationEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {t('settings.logicsSection.intrusionDelayLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={intrusionDelayInput}
                    onChange={(e) => setIntrusionDelayInput(e.target.value.replace(/\D/g, ''))}
                    onBlur={() =>
                      void onUpdateLogics({
                        intrusionConfirmationDelaySec: Math.max(
                          1,
                          Math.min(300, Number(intrusionDelayInput) || 30)
                        ),
                      })
                    }
                    className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900"
                  />
                  <span className="text-xs text-slate-500">
                    {t('settings.logicsSection.secondsUnit')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateLogics({
                        intrusionConfirmationDelaySec: Math.max(
                          1,
                          Math.min(300, Number(intrusionDelayInput) || 30)
                        ),
                      })
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t('settings.logicsSection.applyBtn')}
                  </button>
                </div>
              </div>
            </div>

            {/* Contournement switch */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.bypassTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.logicsSection.bypassDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(system.logics?.bypassOpenSensors)}
                onClick={() =>
                  void onUpdateLogics({
                    bypassOpenSensors: !system.logics?.bypassOpenSensors,
                  })
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                  system.logics?.bypassOpenSensors
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {system.logics?.bypassOpenSensors ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Désactivation après déclenchement */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.disarmAfterTriggerTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.logicsSection.disarmAfterTriggerDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(system.logics?.disarmAfterTrigger)}
                onClick={() =>
                  void onUpdateLogics({
                    disarmAfterTrigger: !system.logics?.disarmAfterTrigger,
                  })
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                  system.logics?.disarmAfterTrigger
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {system.logics?.disarmAfterTrigger ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* Géolocalisation */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <SettingsCardHeader
              title={t('settings.logicsSection.geoTitle')}
              subtitle={t('settings.logicsSection.geoSubtitle')}
              icon={<MapPin className="w-4 h-4" />}
            />

            {/* Armement automatique géolocalisé */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {t('settings.logicsSection.geoAutoArmTitle')}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    {t('settings.logicsSection.geoAutoArmDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(system.logics?.geoAutoArmEnabled)}
                  onClick={() =>
                    void onUpdateLogics({
                      geoAutoArmEnabled: !system.logics?.geoAutoArmEnabled,
                    })
                  }
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                    system.logics?.geoAutoArmEnabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  {system.logics?.geoAutoArmEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {t('settings.logicsSection.geoDistanceLabel')}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={geoDistanceInput}
                    onChange={(e) => setGeoDistanceInput(e.target.value.replace(/\D/g, ''))}
                    onBlur={() =>
                      void onUpdateLogics({
                        geoReminderDistanceMeters: Math.max(
                          10,
                          Math.min(50000, Number(geoDistanceInput) || 250)
                        ),
                      })
                    }
                    className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900"
                  />
                  <span className="text-xs text-slate-500">
                    {t('settings.logicsSection.metersUnit')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateLogics({
                        geoReminderDistanceMeters: Math.max(
                          10,
                          Math.min(50000, Number(geoDistanceInput) || 250)
                        ),
                      })
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    {t('settings.logicsSection.applyBtn')}
                  </button>
                </div>
              </div>
            </div>

            {/* Désarmement automatique géolocalisé */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.geoAutoDisarmTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.logicsSection.geoAutoDisarmDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(system.logics?.geoAutoDisarmEnabled)}
                onClick={() =>
                  void onUpdateLogics({
                    geoAutoDisarmEnabled: !system.logics?.geoAutoDisarmEnabled,
                  })
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                  system.logics?.geoAutoDisarmEnabled
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {system.logics?.geoAutoDisarmEnabled ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Notification mobile lors de sortie de zone (alarme désarmée) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.geoLeaveNotifyTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.logicsSection.geoLeaveNotifyDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(system.logics?.geoLeaveNotifyEnabled)}
                onClick={() =>
                  void onUpdateLogics({
                    geoLeaveNotifyEnabled: !system.logics?.geoLeaveNotifyEnabled,
                  })
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                  system.logics?.geoLeaveNotifyEnabled
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {system.logics?.geoLeaveNotifyEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* Planification (Armement / Désarmement automatique par mode) */}
          <section className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <SettingsCardHeader
              title={t('settings.logicsSection.scheduleTitle')}
              subtitle={t('settings.logicsSection.scheduleSubtitle')}
              icon={<CalendarClock className="w-4 h-4" />}
            />

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
              {MODE_ORDER.map((modeKey) => {
                const defaultTimes: Record<ArmMode, { armTime: string; disarmTime: string; days: number[] }> = {
                  armed_home: { armTime: '22:00', disarmTime: '07:00', days: [1, 2, 3, 4, 5, 6, 0] },
                  armed_away: { armTime: '08:30', disarmTime: '18:00', days: [1, 2, 3, 4, 5] },
                  armed_night: { armTime: '23:00', disarmTime: '06:30', days: [1, 2, 3, 4, 5] },
                };
                const normalizeModeList = (raw: unknown, m: ArmMode): ModeSchedule[] => {
                  if (Array.isArray(raw)) {
                    return raw.map((item, idx) => {
                      const obj = (item && typeof item === 'object' ? item : {}) as Partial<ModeSchedule>;
                      return {
                        id: typeof obj.id === 'string' && obj.id ? obj.id : `${m}_${idx + 1}`,
                        enabled: Boolean(obj.enabled),
                        armTime: typeof obj.armTime === 'string' && /^\d{2}:\d{2}$/.test(obj.armTime) ? obj.armTime : defaultTimes[m].armTime,
                        disarmTime: typeof obj.disarmTime === 'string' && /^\d{2}:\d{2}$/.test(obj.disarmTime) ? obj.disarmTime : defaultTimes[m].disarmTime,
                        days: Array.isArray(obj.days)
                          ? obj.days.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
                          : [...defaultTimes[m].days],
                      };
                    });
                  }
                  if (raw && typeof raw === 'object') {
                    const obj = raw as Partial<ModeSchedule>;
                    return [
                      {
                        id: typeof obj.id === 'string' && obj.id ? obj.id : `${m}_1`,
                        enabled: Boolean(obj.enabled),
                        armTime: typeof obj.armTime === 'string' && /^\d{2}:\d{2}$/.test(obj.armTime) ? obj.armTime : defaultTimes[m].armTime,
                        disarmTime: typeof obj.disarmTime === 'string' && /^\d{2}:\d{2}$/.test(obj.disarmTime) ? obj.disarmTime : defaultTimes[m].disarmTime,
                        days: Array.isArray(obj.days)
                          ? obj.days.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
                          : [...defaultTimes[m].days],
                      },
                    ];
                  }
                  return [
                    {
                      id: `${m}_1`,
                      enabled: false,
                      ...defaultTimes[m],
                    },
                  ];
                };

                const schedList = normalizeModeList(system.logics?.schedules?.[modeKey], modeKey);
                const saveListForMode = (nextList: ModeSchedule[]) => {
                  const baseAll: Record<ArmMode, ModeSchedule[]> = {
                    armed_home: normalizeModeList(system.logics?.schedules?.armed_home, 'armed_home'),
                    armed_away: normalizeModeList(system.logics?.schedules?.armed_away, 'armed_away'),
                    armed_night: normalizeModeList(system.logics?.schedules?.armed_night, 'armed_night'),
                  };
                  void onUpdateLogics({
                    schedules: {
                      ...baseAll,
                      [modeKey]: nextList,
                    },
                  });
                };

                const patchScheduleAt = (index: number, patch: Partial<ModeSchedule>) => {
                  const nextList = schedList.map((entry, i) =>
                    i === index ? { ...entry, ...patch } : entry
                  );
                  saveListForMode(nextList);
                };

                const handleAddSchedule = () => {
                  const isSecondNight = modeKey === 'armed_night' && schedList.length === 1;
                  const newRule: ModeSchedule = {
                    id: `${modeKey}_${Date.now()}`,
                    enabled: true,
                    armTime: isSecondNight ? '00:00' : defaultTimes[modeKey].armTime,
                    disarmTime: isSecondNight ? '08:00' : defaultTimes[modeKey].disarmTime,
                    days: schedList.some((s) => s.days.includes(1) && !s.days.includes(6))
                      ? [6, 0]
                      : [1, 2, 3, 4, 5, 6, 0],
                  };
                  saveListForMode([...schedList, newRule]);
                };

                const handleDeleteSchedule = (index: number) => {
                  saveListForMode(schedList.filter((_, i) => i !== index));
                };

                const dayButtons: Array<{ day: number; label: string }> = [
                  { day: 1, label: t('settings.logicsSection.days.mon') },
                  { day: 2, label: t('settings.logicsSection.days.tue') },
                  { day: 3, label: t('settings.logicsSection.days.wed') },
                  { day: 4, label: t('settings.logicsSection.days.thu') },
                  { day: 5, label: t('settings.logicsSection.days.fri') },
                  { day: 6, label: t('settings.logicsSection.days.sat') },
                  { day: 0, label: t('settings.logicsSection.days.sun') },
                ];

                const anyEnabled = schedList.some((s) => s.enabled);

                return (
                  <div
                    key={modeKey}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      anyEnabled
                        ? 'bg-white border-slate-900/20 shadow-xs'
                        : 'bg-slate-50/80 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                          {modeIcon(modeKey)}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {t('settings.modesSection.modeTitle', { label: t(`modes.${modeKey}.label`) })}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddSchedule}
                        className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-800 inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('settings.logicsSection.scheduleAddBtn')}</span>
                      </button>
                    </div>

                    {schedList.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-[11px] text-slate-500">
                        {t('settings.logicsSection.scheduleEmpty')}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {schedList.map((sched, index) => (
                          <div
                            key={sched.id || `${modeKey}_${index}`}
                            className={`rounded-lg border p-3 space-y-3 transition-colors ${
                              sched.enabled
                                ? 'bg-slate-50/60 border-slate-300'
                                : 'bg-white border-slate-200 opacity-80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-700">
                                {t('settings.logicsSection.scheduleItemTitle', { index: index + 1 })}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={sched.enabled}
                                  onClick={() => patchScheduleAt(index, { enabled: !sched.enabled })}
                                  className={`min-h-[26px] px-2 py-0.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                                    sched.enabled
                                      ? 'bg-emerald-600 border-emerald-700 text-white'
                                      : 'bg-white border-slate-300 text-slate-600'
                                  }`}
                                >
                                  {sched.enabled ? 'ON' : 'OFF'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={t('settings.logicsSection.scheduleDeleteAria', { index: index + 1 })}
                                  title={t('settings.logicsSection.scheduleDeleteAria', { index: index + 1 })}
                                  onClick={() => handleDeleteSchedule(index)}
                                  className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  {t('settings.logicsSection.scheduleArmTime')}
                                </label>
                                <input
                                  type="time"
                                  value={sched.armTime}
                                  disabled={!sched.enabled}
                                  onChange={(e) => patchScheduleAt(index, { armTime: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                  {t('settings.logicsSection.scheduleDisarmTime')}
                                </label>
                                <input
                                  type="time"
                                  value={sched.disarmTime}
                                  disabled={!sched.enabled}
                                  onChange={(e) => patchScheduleAt(index, { disarmTime: e.target.value })}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                                />
                              </div>
                            </div>

                            <div>
                              <div className="text-[11px] font-medium text-slate-600 mb-1.5">
                                {t('settings.logicsSection.scheduleDaysLabel')}
                              </div>
                              <div className="grid grid-cols-7 gap-1">
                                {dayButtons.map(({ day, label }) => {
                                  const active = sched.days.includes(day);
                                  return (
                                    <button
                                      key={day}
                                      type="button"
                                      disabled={!sched.enabled}
                                      onClick={() => {
                                        const nextDays = active
                                          ? sched.days.filter((d) => d !== day)
                                          : [...sched.days, day];
                                        patchScheduleAt(index, { days: nextDays });
                                      }}
                                      className={`min-h-[28px] rounded-md text-[10px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                        active
                                          ? 'bg-slate-900 border-slate-900 text-white'
                                          : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
                                      }`}
                                    >
                                      {label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Actions automatiques (Évènement + Zones + Modes -> Automatisation/Script HA) */}
          <section className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            {(() => {
              const ALL_EVENTS: TriggerActionEvent[] = [
                'armed',
                'disarmed',
                'triggered',
                'trigger_cleared',
                'arm_failed',
                'exit_delay',
                'entry_delay',
              ];
              const currentActions: TriggerAction[] = Array.isArray(system.logics?.triggerActions)
                ? system.logics.triggerActions
                : [];
              const selectableOptions = availableTriggerActionEntities.map((opt) => ({
                value: opt.entityId,
                label: `[${
                  opt.type === 'automation'
                    ? t('settings.logicsSection.triggerActionsTypeAutomation')
                    : t('settings.logicsSection.triggerActionsTypeScript')
                }] ${opt.name} (${opt.entityId})`,
              }));

              const saveActions = (nextActions: TriggerAction[]) => {
                void onUpdateLogics({ triggerActions: nextActions });
              };

              const toggleDraftZone = (zid: string) => {
                setSelectedTriggerActionZoneIds((prev) =>
                  prev.includes(zid) ? prev.filter((z) => z !== zid) : [...prev, zid]
                );
              };

              const toggleDraftMode = (m: ArmMode) => {
                setSelectedTriggerActionModes((prev) =>
                  prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]
                );
              };

              const handleAddAction = () => {
                const picked = availableTriggerActionEntities.find(
                  (opt) => opt.entityId === selectedTriggerActionId
                );
                if (!picked) return;
                saveActions([
                  ...currentActions,
                  {
                    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    event: selectedTriggerActionEvent,
                    zoneIds: [...selectedTriggerActionZoneIds].sort(),
                    modes: [...selectedTriggerActionModes].sort() as ArmMode[],
                    entityId: picked.entityId,
                    name: picked.name,
                    type: picked.type,
                    enabled: true,
                  },
                ]);
                setSelectedTriggerActionId('');
              };

              const handleTestAction = async (ruleId: string, entityId: string) => {
                if (!onTestTriggerAction) return;
                setTestingTriggerActionId(ruleId);
                setTriggerActionFeedback(null);
                try {
                  const res = await onTestTriggerAction(entityId);
                  setTriggerActionFeedback({
                    id: ruleId,
                    ok: res.ok,
                    text: res.ok
                      ? res.message || 'OK'
                      : res.error || t('nav.actionImpossible'),
                  });
                } finally {
                  setTestingTriggerActionId(null);
                }
              };

              const zoneDisplayName = (zid: string) => {
                if (zid === 'global') return t('settings.logicsSection.triggerActionsGlobalZone');
                return alarmZones.find((z) => z.id === zid)?.name || zid;
              };

              return (
                <div className="space-y-4">
                  <SettingsCardHeader
                    title={t('settings.logicsSection.triggerActionsTitle')}
                    subtitle={t('settings.logicsSection.triggerActionsSubtitle')}
                    icon={<Zap className="w-4 h-4" />}
                  />

                  {/* Rule Builder */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {t('settings.logicsSection.triggerActionsEventLabel')}
                        </label>
                        <SearchableSelect
                          value={selectedTriggerActionEvent}
                          onChange={(val) =>
                            setSelectedTriggerActionEvent(val as TriggerActionEvent)
                          }
                          searchPlaceholder={t('common.searchPlaceholder')}
                          emptyText={t('common.noResults')}
                          options={ALL_EVENTS.map((ev) => ({
                            value: ev,
                            label: t(`settings.logicsSection.triggerActionsEvents.${ev}`),
                          }))}
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {t('settings.logicsSection.triggerActionsPlaceholder')}
                        </label>
                        <SearchableSelect
                          value={selectedTriggerActionId}
                          onChange={setSelectedTriggerActionId}
                          placeholder={
                            selectableOptions.length === 0
                              ? t('settings.logicsSection.triggerActionsNoOptions')
                              : t('settings.logicsSection.triggerActionsPlaceholder')
                          }
                          searchPlaceholder={t('common.searchPlaceholder')}
                          emptyText={t('common.noResults')}
                          options={selectableOptions}
                          disabled={selectableOptions.length === 0}
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* Zones selection */}
                      <div>
                        <span className="block text-[11px] font-medium text-slate-700 mb-1.5">
                          {t('settings.logicsSection.triggerActionsZonesLabel')}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedTriggerActionZoneIds([])}
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                              selectedTriggerActionZoneIds.length === 0
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {t('settings.logicsSection.triggerActionsAllZones')}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleDraftZone('global')}
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                              selectedTriggerActionZoneIds.includes('global')
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {t('settings.logicsSection.triggerActionsGlobalZone')}
                          </button>
                          {alarmZones.map((z) => {
                            const active = selectedTriggerActionZoneIds.includes(z.id);
                            return (
                              <button
                                key={z.id}
                                type="button"
                                onClick={() => toggleDraftZone(z.id)}
                                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                {z.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Modes selection */}
                      <div>
                        <span className="block text-[11px] font-medium text-slate-700 mb-1.5">
                          {t('settings.logicsSection.triggerActionsModesLabel')}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedTriggerActionModes([])}
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                              selectedTriggerActionModes.length === 0
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {t('settings.logicsSection.triggerActionsAllModes')}
                          </button>
                          {(['armed_away', 'armed_home', 'armed_night'] as ArmMode[]).map((m) => {
                            const active = selectedTriggerActionModes.includes(m);
                            return (
                              <button
                                key={m}
                                type="button"
                                onClick={() => toggleDraftMode(m)}
                                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                                  active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                {t(`modes.${m}.label`)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={!selectedTriggerActionId}
                        onClick={handleAddAction}
                        className="min-h-[36px] px-4 py-2 rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('settings.logicsSection.triggerActionsAddBtn')}</span>
                      </button>
                    </div>
                  </div>

                  {currentActions.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
                      {t('settings.logicsSection.triggerActionsEmpty')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {currentActions.map((act) => {
                        const isAuto = act.type === 'automation';
                        const ruleId = act.id || act.entityId;
                        const fb =
                          triggerActionFeedback?.id === ruleId
                            ? triggerActionFeedback
                            : null;
                        const actEvent = act.event || 'triggered';
                        const actZones = Array.isArray(act.zoneIds) ? act.zoneIds : [];
                        const actModes = Array.isArray(act.modes) ? act.modes : [];
                        return (
                          <div
                            key={ruleId}
                            className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
                              act.enabled
                                ? 'bg-white border-slate-200'
                                : 'bg-slate-50/70 border-slate-200 opacity-80'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                    isAuto
                                      ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                                  }`}
                                >
                                  {isAuto ? (
                                    <Workflow className="w-4 h-4" />
                                  ) : (
                                    <ScrollText className="w-4 h-4" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-semibold text-slate-900 truncate">
                                      {act.name}
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                        isAuto
                                          ? 'bg-sky-100 text-sky-800'
                                          : 'bg-amber-100 text-amber-800'
                                      }`}
                                    >
                                      {isAuto
                                        ? t('settings.logicsSection.triggerActionsTypeAutomation')
                                        : t('settings.logicsSection.triggerActionsTypeScript')}
                                    </span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                    <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-medium">
                                      {t(`settings.logicsSection.triggerActionsEvents.${actEvent}`)}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                      {actZones.length === 0
                                        ? t('settings.logicsSection.triggerActionsAllZones')
                                        : actZones.map(zoneDisplayName).join(', ')}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                      {actModes.length === 0
                                        ? t('settings.logicsSection.triggerActionsAllModes')
                                        : actModes.map((m) => t(`modes.${m}.label`)).join(', ')}
                                    </span>
                                    <span className="font-mono text-slate-400 truncate">
                                      {act.entityId}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {onTestTriggerAction && (
                                  <button
                                    type="button"
                                    disabled={testingTriggerActionId === ruleId}
                                    onClick={() => void handleTestAction(ruleId, act.entityId)}
                                    className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                                  >
                                    <Play className="w-3 h-3" />
                                    <span>{t('settings.logicsSection.triggerActionsTestBtn')}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={act.enabled}
                                  onClick={() =>
                                    saveActions(
                                      currentActions.map((it) =>
                                        (it.id || it.entityId) === ruleId
                                          ? { ...it, enabled: !it.enabled }
                                          : it
                                      )
                                    )
                                  }
                                  className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                                    act.enabled
                                      ? 'bg-emerald-600 border-emerald-700 text-white'
                                      : 'bg-white border-slate-300 text-slate-600'
                                  }`}
                                >
                                  {act.enabled ? 'ON' : 'OFF'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={t('settings.logicsSection.triggerActionsDeleteAria', {
                                    name: act.name,
                                  })}
                                  title={t('settings.logicsSection.triggerActionsDeleteAria', {
                                    name: act.name,
                                  })}
                                  onClick={() =>
                                    saveActions(
                                      currentActions.filter(
                                        (it) => (it.id || it.entityId) !== ruleId
                                      )
                                    )
                                  }
                                  className="min-h-[30px] min-w-[30px] rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            {fb && (
                              <div
                                className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                                  fb.ok
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                                }`}
                              >
                                {fb.text}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </section>

          {/* Résilience : Brouillage radio */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.logicsSection.jammingTitle')}
              subtitle={t('settings.logicsSection.jammingSubtitle')}
              icon={<Radio className="w-4 h-4" />}
            />

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.jammingEnableTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.logicsSection.jammingEnableDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={system.logics?.jammingDetectionEnabled !== false}
                onClick={() =>
                  void onUpdateLogics({
                    jammingDetectionEnabled: !(system.logics?.jammingDetectionEnabled !== false),
                  })
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                  system.logics?.jammingDetectionEnabled !== false
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {system.logics?.jammingDetectionEnabled !== false ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700">
                  {t('settings.logicsSection.jammingCountLabel')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={system.logics?.jammingThresholdCount ?? 8}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    const next = Number.isNaN(parsed)
                      ? 0
                      : parsed <= 0
                      ? 0
                      : Math.max(2, Math.min(100, Math.round(parsed)));
                    void onUpdateLogics({ jammingThresholdCount: next });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 tabular-nums"
                />
                <p className="text-[11px] text-slate-500 leading-snug">
                  {t('settings.logicsSection.jammingCountHint')}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700">
                  {t('settings.logicsSection.jammingPercentLabel')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={system.logics?.jammingThresholdPercent ?? 0}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    const next = Number.isNaN(parsed)
                      ? 0
                      : Math.max(0, Math.min(100, Math.round(parsed)));
                    void onUpdateLogics({ jammingThresholdPercent: next });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 tabular-nums"
                />
                <p className="text-[11px] text-slate-500 leading-snug">
                  {t('settings.logicsSection.jammingPercentHint')}
                </p>
              </div>
            </div>
            {(system.logics?.jammingDetectionEnabled !== false) &&
              (system.logics?.jammingThresholdCount ?? 8) === 0 &&
              (system.logics?.jammingThresholdPercent ?? 0) === 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  {t('settings.logicsSection.jammingBothDisabledNote')}
                </div>
              )}

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.jammingTriggerTitle')}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                  {t('settings.logicsSection.jammingTriggerDesc')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(system.logics?.jammingTriggerAlarmWhenArmed)}
                onClick={() =>
                  void onUpdateLogics({
                    jammingTriggerAlarmWhenArmed: !system.logics?.jammingTriggerAlarmWhenArmed,
                  })
                }
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                  system.logics?.jammingTriggerAlarmWhenArmed
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-600'
                }`}
              >
                {system.logics?.jammingTriggerAlarmWhenArmed ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          {/* Résilience : Alimentation / Onduleur & Battement de cœur */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.logicsSection.powerTitle')}
              subtitle={t('settings.logicsSection.powerSubtitle')}
              icon={<Zap className="w-4 h-4" />}
            />

            <div className="grid grid-cols-1 gap-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700">
                  {t('settings.logicsSection.powerEntityLabel')}
                </label>
                <input
                  type="text"
                  value={system.logics?.powerMonitorEntityId || ''}
                  onChange={(e) =>
                    void onUpdateLogics({ powerMonitorEntityId: e.target.value })
                  }
                  placeholder="binary_sensor.onduleur_secteur"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700">
                  {t('settings.logicsSection.powerBatteryEntityLabel')}
                </label>
                <input
                  type="text"
                  value={system.logics?.powerMonitorBatteryEntityId || ''}
                  onChange={(e) =>
                    void onUpdateLogics({ powerMonitorBatteryEntityId: e.target.value })
                  }
                  placeholder="sensor.onduleur_batterie"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {t('settings.logicsSection.heartbeatTitle')}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    {t('settings.logicsSection.heartbeatDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(system.logics?.heartbeatEnabled)}
                  onClick={() =>
                    void onUpdateLogics({
                      heartbeatEnabled: !system.logics?.heartbeatEnabled,
                    })
                  }
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                    system.logics?.heartbeatEnabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  {system.logics?.heartbeatEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              {system.logics?.heartbeatEnabled && (
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-medium text-slate-600 shrink-0">
                    {t('settings.logicsSection.heartbeatIntervalLabel')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={system.logics?.heartbeatIntervalHours ?? 24}
                    onChange={(e) =>
                      void onUpdateLogics({
                        heartbeatIntervalHours: Math.max(1, Math.min(168, Number(e.target.value) || 24)),
                      })
                    }
                    className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-900 tabular-nums"
                  />
                  <span className="text-[11px] text-slate-500">h</span>
                </div>
              )}
            </div>
          </section>

          {/* Résilience : Auto-test matériel hebdomadaire */}
          <section className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <SettingsCardHeader
              title={t('settings.logicsSection.selftestTitle')}
              subtitle={t('settings.logicsSection.selftestSubtitle')}
              icon={<Wrench className="w-4 h-4" />}
            />

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 flex items-center justify-between gap-3">
                <div className="text-xs font-semibold text-slate-900">
                  {t('settings.logicsSection.selftestEnableLabel')}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(system.logics?.weeklySelftestEnabled)}
                  onClick={() =>
                    void onUpdateLogics({
                      weeklySelftestEnabled: !system.logics?.weeklySelftestEnabled,
                    })
                  }
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                    system.logics?.weeklySelftestEnabled
                      ? 'bg-emerald-600 border-emerald-700 text-white'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  {system.logics?.weeklySelftestEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700">
                  {t('settings.logicsSection.selftestDayLabel')}
                </label>
                <select
                  value={system.logics?.weeklySelftestDay ?? 0}
                  onChange={(e) =>
                    void onUpdateLogics({ weeklySelftestDay: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 bg-white"
                >
                  <option value={0}>{t('settings.logicsSection.days.mon')}</option>
                  <option value={1}>{t('settings.logicsSection.days.tue')}</option>
                  <option value={2}>{t('settings.logicsSection.days.wed')}</option>
                  <option value={3}>{t('settings.logicsSection.days.thu')}</option>
                  <option value={4}>{t('settings.logicsSection.days.fri')}</option>
                  <option value={5}>{t('settings.logicsSection.days.sat')}</option>
                  <option value={6}>{t('settings.logicsSection.days.sun')}</option>
                </select>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-700">
                  {t('settings.logicsSection.selftestTimeLabel')}
                </label>
                <input
                  type="time"
                  value={system.logics?.weeklySelftestTime || '10:00'}
                  onChange={(e) =>
                    void onUpdateLogics({ weeklySelftestTime: e.target.value || '10:00' })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 tabular-nums"
                />
              </div>
            </div>
          </section>
          </div>
        </div>
      )}

      {/* SECTION 7 : INTERFACE (Sélection de la langue) */}
      {showInterface && (
        <div className="space-y-6">
          <SettingsTabHeader
            title={t('settings.interfaceSection.title')}
            subtitle={t('settings.interfaceSection.subtitle')}
            icon={<Globe className="w-5 h-5" />}
            actions={
              <div className="rounded-xl bg-slate-100 border border-slate-200 px-3.5 py-2 text-right">
                <div className="text-[11px] text-slate-500">
                  {t('settings.interfaceSection.activeLanguageLabel')}
                </div>
                <div className="text-sm font-semibold text-slate-900">
                  {languageMeta.nativeName}{' '}
                  <span className="font-mono text-xs text-slate-500">({languageMeta.locale})</span>
                </div>
              </div>
            }
          />
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-6">
            <div className="space-y-3">
              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900">
                {t('settings.interfaceSection.languagesHeading')}
              </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {LANGUAGES.map((lang) => {
                const isSelected = lang.code === language;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => void onSelectLanguage(lang.code)}
                    className={`rounded-xl border p-4 text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-slate-900 border-slate-900 text-white shadow-sm'
                        : 'bg-slate-50/80 border-slate-200 text-slate-900 hover:bg-slate-100 hover:border-slate-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{lang.nativeName}</div>
                      <div
                        className={`text-xs mt-0.5 flex items-center gap-2 ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        <span>{lang.englishName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{lang.locale}</span>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border ${
                        isSelected
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      {isSelected ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>{t('settings.interfaceSection.currentBadge')}</span>
                        </>
                      ) : (
                        <span>{t('settings.interfaceSection.selectButton')}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-1.5 text-xs text-slate-600">
            <p>{t('settings.interfaceSection.ttsHint')}</p>
            <p>{t('settings.interfaceSection.haHint')}</p>
          </div>
          </section>
        </div>
      )}

      {scriptModalOpen && scriptDraft && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setScriptModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 md:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {t('settings.broadcastersSection.customScriptParamsTitle')} — {scriptDraft.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.broadcastersSection.customScriptParamsSubtitle')}
                </p>
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                  {scriptDraft.entityId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScriptModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                aria-label={t('settings.broadcastersSection.customScriptCancelBtn')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onUpdatePushConfig?.({
                  pushNotificationMode: 'custom_script',
                  pushCustomScriptEntityId: scriptDraft.entityId,
                  pushCustomScriptParams: scriptDraftParams,
                });
                setScriptModalOpen(false);
              }}
              className="space-y-3.5"
            >
              {scriptDraft.fields.some((f) => isScriptMessageField(f)) && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
                  {t('settings.broadcastersSection.customScriptAutoMessageNote')}
                </div>
              )}

              {scriptDraft.fields
                .filter((field) => !isScriptMessageField(field))
                .map((field) => {
                  const val = scriptDraftParams[field.name];
                  const isSpeaker = isScriptSpeakerField(field);
                  return (
                    <div key={field.name} className="space-y-1">
                      <label className="flex items-center justify-between text-xs font-medium text-slate-700">
                        <span>
                          {field.label}
                          {field.required && <span className="text-red-600 ml-1">*</span>}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{field.name}</span>
                      </label>

                      {isSpeaker ? (
                        system.speakers.length > 0 ? (
                          <SearchableSelect
                            ariaLabel={field.label}
                            value={String(val ?? '')}
                            onChange={(nextVal) =>
                              setScriptDraftParams((prev) => ({
                                ...prev,
                                [field.name]: nextVal,
                              }))
                            }
                            placeholder="--"
                            searchPlaceholder={t('common.searchPlaceholder')}
                            emptyText={t('common.noResults')}
                            options={system.speakers.map((sp) => ({
                              value: sp.entityId,
                              label: `${sp.name} (${sp.entityId})`,
                            }))}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                          />
                        ) : (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                            {t('settings.broadcastersSection.customScriptNoSpeakers')}
                          </div>
                        )
                      ) : field.type === 'boolean' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setScriptDraftParams((prev) => ({
                              ...prev,
                              [field.name]: !Boolean(prev[field.name]),
                            }))
                          }
                          className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                            Boolean(val)
                              ? 'bg-emerald-600 border-emerald-700 text-white'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span>{Boolean(val) ? 'ON' : 'OFF'}</span>
                        </button>
                      ) : field.type === 'select' && field.options && field.options.length > 0 ? (
                        <SearchableSelect
                          ariaLabel={field.label}
                          value={String(val ?? '')}
                          onChange={(nextVal) =>
                            setScriptDraftParams((prev) => ({
                              ...prev,
                              [field.name]: nextVal,
                            }))
                          }
                          placeholder="--"
                          searchPlaceholder={t('common.searchPlaceholder')}
                          emptyText={t('common.noResults')}
                          options={field.options.map((opt) => ({ value: opt, label: opt }))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      ) : field.type === 'number' ? (
                        <input
                          type="number"
                          value={val !== undefined && val !== null ? String(val) : ''}
                          onChange={(e) =>
                            setScriptDraftParams((prev) => ({
                              ...prev,
                              [field.name]: e.target.value === '' ? '' : Number(e.target.value),
                            }))
                          }
                          required={Boolean(field.required)}
                          placeholder={field.defaultValue || ''}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      ) : (
                        <input
                          type="text"
                          value={String(val ?? '')}
                          onChange={(e) =>
                            setScriptDraftParams((prev) => ({
                              ...prev,
                              [field.name]: e.target.value,
                            }))
                          }
                          required={Boolean(field.required)}
                          placeholder={field.defaultValue || ''}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      )}

                      {field.description && (
                        <p className="text-[11px] text-slate-500">{field.description}</p>
                      )}
                    </div>
                  );
                })}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setScriptModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  {t('settings.broadcastersSection.customScriptCancelBtn')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
                >
                  {t('settings.broadcastersSection.customScriptSaveBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* SECTION STOCKAGE : Local, WebDAV & FTP */}
      {showStorage && (
        <StorageSettingsView
          system={system}
          onSaveStorage={async (patch) => {
            if (onUpdateStorage) {
              await onUpdateStorage(patch);
            }
          }}
          onTestStorage={async (target, config) => {
            if (onTestStorage) {
              return onTestStorage(target, config);
            }
            return { ok: false, error: t('settings.storageSection.testError') };
          }}
        />
      )}
      {/* SECTION MQTT : Broker, publication d'état & commandes PIN */}
      {showMqtt && (
        <MqttSettingsView
          system={system}
          onSaveMqtt={async (config) => {
            if (onUpdateMqtt) {
              await onUpdateMqtt(config);
            }
          }}
          onTestMqtt={async (config) => {
            if (onTestMqtt) {
              return onTestMqtt(config);
            }
            return { ok: false, error: t('settings.mqttSection.testError') };
          }}
          onPublishMqtt={async () => {
            if (onPublishMqtt) {
              return onPublishMqtt();
            }
            return { ok: false, error: t('settings.mqttSection.testError') };
          }}
        />
      )}
    </div>
  );
};
