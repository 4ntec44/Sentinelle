import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BatteryWarning,
  Bell,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Cpu,
  CreditCard,
  DoorOpen,
  Droplets,
  Flame,
  Footprints,
  Globe,
  KeyRound,
  Layers,
  Lock,
  MapPin,
  Megaphone,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Sliders,
  Trash2,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wind,
  Wrench,
} from 'lucide-react';
import type {
  AlarmSensor,
  AlarmSystemState,
  ArmMode,
  ArmModeConfig,
  DuressConfig,
  HaAvailableEntity,
  LanguageCode,
  LogicsConfig,
  PinUser,
  SensorCategory,
  SensorModeBehavior,
  SirenPolicy,
  TechnicalSubtype,
  TtsRule,
  TtsSpeaker,
  ZonesAndPersonsConfig,
} from '../types/alarm';
import { LANGUAGES, useI18n } from '../translations';
import { useHaBridge } from '../services/haBridge';
import { TtsView } from './TtsView';
import { CamerasSirensView } from './CamerasSirensView';

export type SettingsSection =
  | 'modes'
  | 'sensors'
  | 'broadcasters'
  | 'users'
  | 'cameras'
  | 'zones_persons'
  | 'logics'
  | 'interface';

interface SettingsViewProps {
  system: AlarmSystemState;
  initialSection?: SettingsSection;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  pushPermission: NotificationPermission;
  onRequestPush: () => Promise<NotificationPermission | void>;
  onTogglePushMobile: (enabled: boolean) => Promise<void>;
  onTestPush: () => Promise<void>;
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
    modeRules: Partial<Record<ArmMode, SensorModeBehavior>>
  ) => Promise<void>;
  onAddPin: (name: string, code: string, role: PinUser['role']) => Promise<void>;
  onTogglePin: (id: string) => Promise<void>;
  onDeletePin: (id: string) => Promise<void>;
  onUpdateDuressConfig: (patch: Partial<DuressConfig>) => Promise<void>;
  onAddRfid: (uid: string, label: string, userName: string) => Promise<void>;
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
  onToggleSiren: (id: string) => Promise<void>;
  onUpdateSirenDuration: (id: string, durationSec: number) => Promise<void>;
  onSilenceAllSirens: () => Promise<void>;
  onUpdateZonesPersons: (patch: Partial<ZonesAndPersonsConfig>) => Promise<void>;
  onSimulatePerson: (entityId: string, away: boolean) => Promise<void>;
  onUpdateLogics: (patch: Partial<LogicsConfig>) => Promise<void>;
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
  audioEnabled,
  onToggleAudio,
  pushPermission,
  onRequestPush,
  onTogglePushMobile,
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
  onAddPin,
  onTogglePin,
  onDeletePin,
  onUpdateDuressConfig,
  onAddRfid,
  onToggleRfid,
  onDeleteRfid,
  onAddSpeaker,
  onUpdateSpeaker,
  onDeleteSpeaker,
  onUpdateRule,
  onAnnounce,
  onToggleCamera,
  onToggleSiren,
  onUpdateSirenDuration,
  onSilenceAllSirens,
  onUpdateZonesPersons,
  onSimulatePerson,
  onUpdateLogics,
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
    setExitDelay(system.exitDelaySec);
    setEntryDelay(system.entryDelaySec);
  }, [system.exitDelaySec, system.entryDelaySec]);

  // Available Home Assistant entities for cascading dropdowns (sensors + speakers)
  const [haSensorsCatalog, setHaSensorsCatalog] = useState<HaAvailableEntity[]>([]);
  const [haSpeakersCatalog, setHaSpeakersCatalog] = useState<HaAvailableEntity[]>([]);
  const [loadingEntities, setLoadingEntities] = useState(false);

  const loadHaEntities = useCallback(async () => {
    setLoadingEntities(true);
    try {
      if (haBridge?.isHaEmbedded) {
        const data = haBridge.getCatalogEntities();
        setHaSensorsCatalog(data.sensors);
        setHaSpeakersCatalog(data.speakers);
        return;
      }
      const resp = await fetch('/api/ha/entities');
      if (resp.ok) {
        const data = (await resp.json()) as {
          sensors?: HaAvailableEntity[];
          speakers?: HaAvailableEntity[];
        };
        if (Array.isArray(data.sensors)) setHaSensorsCatalog(data.sensors);
        if (Array.isArray(data.speakers)) setHaSpeakersCatalog(data.speakers);
      }
    } catch {
      // Ignore network error
    } finally {
      setLoadingEntities(false);
    }
  }, [haBridge]);

  useEffect(() => {
    void loadHaEntities();
  }, [loadHaEntities, system.sensors.length, system.speakers.length]);

  // Sensors state
  const [filter, setFilter] = useState<SensorCategory>('opening');
  const [query, setQuery] = useState('');
  const [showAddSensor, setShowAddSensor] = useState(false);
  const [polling, setPolling] = useState(false);
  const [newCat, setNewCat] = useState<SensorCategory>('opening');
  const [selectedSensorEntityId, setSelectedSensorEntityId] = useState('');
  const [newTechType, setNewTechType] = useState<TechnicalSubtype>('smoke');
  const [newModeRules, setNewModeRules] = useState<Record<ArmMode, SensorModeBehavior>>({
    armed_home: 'delayed',
    armed_away: 'instant',
    armed_night: 'instant',
  });

  // Broadcasters / Push status feedback
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [duressNote, setDuressNote] = useState(system.duressConfig?.otherNote || '');

  // Users state (never prefill plaintext duress/user codes)
  const [pinName, setPinName] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [pinRole, setPinRole] = useState<PinUser['role']>('resident');
  const [duressCode, setDuressCode] = useState('');
  const [rfidUid, setRfidUid] = useState('');
  const [rfidLabel, setRfidLabel] = useState('');
  const [rfidUser, setRfidUser] = useState('');

  // Logics numeric inputs
  const [intrusionDelayInput, setIntrusionDelayInput] = useState(
    String(system.logics?.intrusionConfirmationDelaySec ?? 30)
  );
  const [geoDistanceInput, setGeoDistanceInput] = useState(
    String(system.logics?.geoReminderDistanceMeters ?? 250)
  );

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

  const availableSensorsForCategory = useMemo(
    () =>
      haSensorsCatalog.filter(
        (ent) => ent.category === newCat && !configuredSensorEntityIds.has(ent.entityId)
      ),
    [haSensorsCatalog, newCat, configuredSensorEntityIds]
  );

  useEffect(() => {
    if (availableSensorsForCategory.length > 0) {
      const stillValid = availableSensorsForCategory.some(
        (s) => s.entityId === selectedSensorEntityId
      );
      if (!stillValid) {
        const first = availableSensorsForCategory[0];
        setSelectedSensorEntityId(first.entityId);
        if (first.technicalSubtype) setNewTechType(first.technicalSubtype);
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
    const lowBatterySensors = system.sensors.filter((s) => s.battery < 10);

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
    if (cat === 'tamper' || cat === 'technical') {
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
      room: picked.room || t('settings.sensorsSection.defaultRoom'),
      category: newCat,
      technicalSubtype:
        newCat === 'technical' ? picked.technicalSubtype || newTechType : undefined,
      modeRules: newModeRules,
    });
    setSelectedSensorEntityId('');
    setShowAddSensor(false);
  };

  const handleToggleZoneSelection = (zoneEntityId: string) => {
    const current = system.zonesAndPersons?.selectedZones || [];
    const next = current.includes(zoneEntityId)
      ? current.filter((z) => z !== zoneEntityId)
      : [...current, zoneEntityId];
    void onUpdateZonesPersons({ selectedZones: next });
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
  const showZonesPersons = section === 'zones_persons';
  const showLogics = section === 'logics';
  const showInterface = section === 'interface';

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

      {/* Full-Width Section Navigation Bar (8 tabs) */}
      <nav
        aria-label={t('settings.navAria')}
        className="w-full grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5 p-1.5 rounded-2xl bg-white border border-slate-200"
      >
        {(
          [
            ['modes', t('settings.tabs.modes'), <Shield key="m" className="w-3.5 h-3.5 shrink-0" />],
            ['sensors', t('settings.tabs.sensors'), <DoorOpen key="s" className="w-3.5 h-3.5 shrink-0" />],
            ['broadcasters', t('settings.tabs.broadcasters'), <Megaphone key="b" className="w-3.5 h-3.5 shrink-0" />],
            ['users', t('settings.tabs.users'), <Users key="u" className="w-3.5 h-3.5 shrink-0" />],
            ['cameras', t('settings.tabs.cameras'), <Camera key="c" className="w-3.5 h-3.5 shrink-0" />],
            ['zones_persons', t('settings.tabs.zonesPersons'), <MapPin key="z" className="w-3.5 h-3.5 shrink-0" />],
            ['logics', t('settings.tabs.logics'), <Cpu key="l" className="w-3.5 h-3.5 shrink-0" />],
            ['interface', t('settings.tabs.interface'), <Globe key="i" className="w-3.5 h-3.5 shrink-0" />],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            className={`w-full min-h-[40px] px-2.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              section === key
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {icon}
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>

      {/* SECTION 0 : MODES D'ARMEMENT */}
      {showModes && (
        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">
              {t('settings.modesSection.title')}
            </h2>
            <p className="text-xs text-slate-500 mt-1">{t('settings.modesSection.subtitle')}</p>
          </div>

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
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                          {modeIcon(modeKey)}
                        </div>
                        <div>
                          <h3 className="text-base font-semibold text-slate-900">
                            {t('settings.modesSection.modeTitle', { label: modeLabel })}
                          </h3>
                          <div className="text-xs text-slate-500 tabular-nums">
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
                        className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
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

                    {/* Delays (Présent & Absent uniquement) */}
                    {modeKey !== 'armed_night' && (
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
                    )}

                    {/* Siren Policy (visible ONLY if sirens exist) & Auto-Bypass */}
                    <div className="grid grid-cols-1 gap-2.5">
                      {system.sirens.length > 0 && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            {t('settings.modesSection.sirenPolicy')}
                          </label>
                          <select
                            value={cfg.sirenPolicy}
                            onChange={(e) =>
                              void onUpdateModeConfig(modeKey, {
                                sirenPolicy: e.target.value as SirenPolicy,
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                          >
                            <option value="all">{t('settings.modesSection.sirenAll')}</option>
                            <option value="interior_only">
                              {t('settings.modesSection.sirenInterior')}
                            </option>
                            <option value="silent">{t('settings.modesSection.sirenSilent')}</option>
                          </select>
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
                      <select
                        aria-label={t('settings.modesSection.ruleAriaOpening', {
                          label: modeLabel,
                        })}
                        value={cfg.categoryDefaults.opening}
                        onChange={(e) =>
                          void onApplyCategoryRule(
                            modeKey,
                            'opening',
                            e.target.value as SensorModeBehavior
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="off">{t('settings.modesSection.bulkOff')}</option>
                        <option value="delayed">{t('settings.modesSection.bulkDelayed')}</option>
                        <option value="instant">{t('settings.modesSection.bulkInstant')}</option>
                      </select>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-600">
                        {t('settings.modesSection.motions')}
                      </span>
                      <select
                        aria-label={t('settings.modesSection.ruleAriaMotion', {
                          label: modeLabel,
                        })}
                        value={cfg.categoryDefaults.motion}
                        onChange={(e) =>
                          void onApplyCategoryRule(
                            modeKey,
                            'motion',
                            e.target.value as SensorModeBehavior
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="off">{t('settings.modesSection.bulkOff')}</option>
                        <option value="delayed">{t('settings.modesSection.bulkDelayed')}</option>
                        <option value="instant">{t('settings.modesSection.bulkInstant')}</option>
                      </select>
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
        <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">
                {t('settings.sensorsSection.title')}
              </h2>
              <p className="text-xs text-slate-500 mt-1">{t('settings.sensorsSection.subtitle')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
                className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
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
                className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t('settings.sensorsSection.addSensor')}</span>
              </button>
            </div>
          </div>

          {/* Global Equipment Summary Metrics */}
          <div className="my-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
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
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {t('settings.sensorsSection.selectTypeLabel')}
                  </label>
                  <select
                    value={newCat}
                    onChange={(e) => handleCategoryChange(e.target.value as SensorCategory)}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="opening">{t('settings.sensorsSection.catOpeningOption')}</option>
                    <option value="motion">{t('settings.sensorsSection.catMotionOption')}</option>
                    <option value="tamper">{t('settings.sensorsSection.catTamperOption')}</option>
                    <option value="technical">
                      {t('settings.sensorsSection.catTechnicalOption')}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {t('settings.sensorsSection.selectHaSensorLabel')}
                  </label>
                  <select
                    required
                    disabled={loadingEntities || availableSensorsForCategory.length === 0}
                    value={selectedSensorEntityId}
                    onChange={(e) => handlePickSensorEntity(e.target.value)}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    {availableSensorsForCategory.length === 0 ? (
                      <option value="">
                        {loadingEntities
                          ? t('settings.sensorsSection.loadingHaSensors')
                          : t('settings.sensorsSection.noHaSensorsForType')}
                      </option>
                    ) : (
                      availableSensorsForCategory.map((ent) => (
                        <option key={ent.entityId} value={ent.entityId}>
                          {ent.name} ({ent.entityId}
                          {ent.room ? ` · ${ent.room}` : ''})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              {newCat === 'technical' && (
                <div className="max-w-xs">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {t('settings.sensorsSection.techSubtypeLabel')}
                  </label>
                  <select
                    value={newTechType}
                    onChange={(e) => setNewTechType(e.target.value as TechnicalSubtype)}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="smoke">{t('settings.sensorsSection.techSmoke')}</option>
                    <option value="no_co">{t('settings.sensorsSection.techNoCo')}</option>
                    <option value="gas">{t('settings.sensorsSection.techGas')}</option>
                    <option value="flood">{t('settings.sensorsSection.techFlood')}</option>
                  </select>
                </div>
              )}

              {newCat !== 'tamper' && newCat !== 'technical' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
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
                      <select
                        value={newModeRules[m]}
                        onChange={(e) =>
                          setNewModeRules((prev) => ({
                            ...prev,
                            [m]: e.target.value as SensorModeBehavior,
                          }))
                        }
                        className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
                      >
                        <option value="off">{t('settings.sensorsSection.behaviors.off')}</option>
                        <option value="delayed">
                          {t('settings.sensorsSection.behaviors.delayed')}
                        </option>
                        <option value="instant">
                          {t('settings.sensorsSection.behaviors.instant')}
                        </option>
                      </select>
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
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">{sensor.room}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {t('settings.sensorsSection.batteryPct', { pct: sensor.battery })}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums font-mono">{sensor.signalStrength} dBm</span>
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

                    {/* Per-Detector Mode Behavior Controls */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {sensor.always24h ? (
                        <div className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700 flex items-center">
                          {t('settings.sensorsSection.active24hInstant')}
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-1.5">
                          {MODE_ORDER.map((m) => {
                            const val = sensor.modeRules?.[m] || 'off';
                            const label = t(`modes.${m}.label`);
                            return (
                              <div key={m} className="flex flex-col gap-0.5">
                                <span className="text-[10px] font-medium text-slate-500 px-1">
                                  {label}
                                </span>
                                <select
                                  aria-label={t('settings.sensorsSection.sensorModeAria', {
                                    name: sensor.name,
                                    label,
                                  })}
                                  value={val}
                                  onChange={(e) =>
                                    void onUpdateSensorModeRules(sensor.id, {
                                      [m]: e.target.value as SensorModeBehavior,
                                    })
                                  }
                                  className={`min-h-[36px] rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer ${BEHAVIOR_STYLES[val]}`}
                                >
                                  <option value="off" className="bg-white text-slate-900">
                                    {t('settings.sensorsSection.behaviors.off')}
                                  </option>
                                  <option value="delayed" className="bg-white text-slate-900">
                                    {t('settings.sensorsSection.behaviors.delayed')}
                                  </option>
                                  <option value="instant" className="bg-white text-slate-900">
                                    {t('settings.sensorsSection.behaviors.instant')}
                                  </option>
                                </select>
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
                      {!sensor.always24h && (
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
        </section>
      )}

      {/* SECTION 2 : DIFFUSEURS (Enceintes CRUD + TTS + Push Mobile + Paramétrage Alerte Contrainte) */}
      {showBroadcasters && (
        <div className="space-y-6">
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
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.broadcastersSection.title')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.broadcastersSection.subtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onTogglePushMobile(!pushMobileEnabled)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer shrink-0 transition-colors ${
                  pushMobileEnabled
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {pushMobileEnabled
                  ? t('settings.broadcastersSection.pushMobileOn')
                  : t('settings.broadcastersSection.pushMobileOff')}
              </button>
            </div>

            {/* Global Delays */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-slate-700">
                    {t('settings.broadcastersSection.globalExitDelay')}
                  </span>
                  <span className="font-mono text-slate-900 tabular-nums">{exitDelay}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={exitDelay}
                  onChange={(e) => setExitDelay(Number(e.target.value))}
                  onMouseUp={() => void onUpdateDelays(exitDelay, entryDelay)}
                  onTouchEnd={() => void onUpdateDelays(exitDelay, entryDelay)}
                  onKeyUp={() => void onUpdateDelays(exitDelay, entryDelay)}
                  className="w-full accent-slate-900"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-medium text-slate-700">
                    {t('settings.broadcastersSection.globalEntryDelay')}
                  </span>
                  <span className="font-mono text-slate-900 tabular-nums">{entryDelay}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={entryDelay}
                  onChange={(e) => setEntryDelay(Number(e.target.value))}
                  onMouseUp={() => void onUpdateDelays(exitDelay, entryDelay)}
                  onTouchEnd={() => void onUpdateDelays(exitDelay, entryDelay)}
                  onKeyUp={() => void onUpdateDelays(exitDelay, entryDelay)}
                  className="w-full accent-slate-900"
                />
              </div>
            </div>

            {/* Push & Browser Audio Controls */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  {t('settings.broadcastersSection.browserStatusLabel')}
                </span>
                <span className="font-mono text-slate-900">
                  {pushPermission === 'granted'
                    ? t('settings.broadcastersSection.statusGranted')
                    : pushPermission === 'denied'
                    ? t('settings.broadcastersSection.statusDenied')
                    : t('settings.broadcastersSection.statusDefault')}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    setPushFeedback(null);
                    const nextPerm = await onRequestPush();
                    if (!pushMobileEnabled) {
                      await onTogglePushMobile(true);
                    }
                    if (nextPerm === 'denied') {
                      setPushFeedback(t('settings.broadcastersSection.permissionDeniedNote'));
                    } else if (nextPerm === 'granted') {
                      setPushFeedback(t('settings.broadcastersSection.permissionGrantedNote'));
                    } else {
                      setPushFeedback(t('settings.broadcastersSection.pushChannelActivatedNote'));
                    }
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-800 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Bell className="w-4 h-4" />
                  <span>
                    {pushPermission === 'granted'
                      ? t('settings.broadcastersSection.pushActiveBtn')
                      : t('settings.broadcastersSection.allowPushBtn')}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!pushMobileEnabled}
                  onClick={() => void onTestPush()}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
                >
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
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">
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
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* PIN Users */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.usersSection.pinTitle')}
                </h2>
                <p className="text-xs text-slate-500">
                  {t('settings.usersSection.pinSubtitle')}
                </p>
              </div>
            </div>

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
              <input
                type="password"
                inputMode="numeric"
                required
                pattern="\d{4,8}"
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder={t('settings.usersSection.pinPlaceholder')}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
              />
              <select
                value={pinRole}
                onChange={(e) => setPinRole(e.target.value as PinUser['role'])}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              >
                <option value="admin">{t('settings.usersSection.roles.admin')}</option>
                <option value="resident">{t('settings.usersSection.roles.resident')}</option>
                <option value="invite">{t('settings.usersSection.roles.invite')}</option>
              </select>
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
          </section>

          {/* RFID Badges */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.usersSection.rfidTitle')}
                </h2>
                <p className="text-xs text-slate-500">
                  {t('settings.usersSection.rfidSubtitle')}
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!rfidUid.trim() || !rfidLabel.trim()) return;
                void onAddRfid(rfidUid.trim(), rfidLabel.trim(), rfidUser.trim() || rfidLabel.trim());
                setRfidUid('');
                setRfidLabel('');
                setRfidUser('');
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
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
              <button
                type="submit"
                className="min-h-[40px] rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
              >
                {t('settings.usersSection.enrollBadge')}
              </button>
            </form>

            <div className="divide-y divide-slate-100">
              {system.rfidBadges.map((badge) => (
                <div key={badge.id} className="py-3 flex items-center justify-between gap-3">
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
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5 text-red-600" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {t('settings.usersSection.duressTitle')}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t('settings.usersSection.duressSubtitle')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  void onUpdateDuressConfig({
                    enabled: !system.duressConfig?.enabled,
                  })
                }
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer shrink-0 transition-colors ${
                  system.duressConfig?.enabled
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {system.duressConfig?.enabled
                  ? t('settings.usersSection.duressEnabled')
                  : t('settings.usersSection.duressDisabled')}
              </button>
            </div>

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
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    pattern="\d{4,8}"
                    value={duressCode}
                    onChange={(e) => setDuressCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="******"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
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
        </div>
      )}

      {/* SECTION 4 : CAMÉRAS & SIRÈNES */}
      {showCameras && (
        <CamerasSirensView
          system={system}
          onToggleCamera={onToggleCamera}
          onToggleSiren={onToggleSiren}
          onUpdateSirenDuration={onUpdateSirenDuration}
          onSilenceAllSirens={onSilenceAllSirens}
        />
      )}

      {/* SECTION 5 : ZONES & PERSONNES */}
      {showZonesPersons && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Zones HA */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.zonesPersonsSection.zonesTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.zonesPersonsSection.zonesSubtitle')}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.zonesPersonsSection.homeZoneLabel')}
              </label>
              <select
                value={system.zonesAndPersons?.homeZoneId || 'zone.home'}
                onChange={(e) => void onUpdateZonesPersons({ homeZoneId: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                {(system.haZones || []).map((z) => (
                  <option key={z.entityId} value={z.entityId}>
                    {z.name} ({z.entityId})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-medium text-slate-700">
                {t('settings.zonesPersonsSection.monitoredZonesLabel')}
              </div>
              <div className="relative">
                <select
                  aria-label={t('settings.zonesPersonsSection.monitoredZonesLabel')}
                  onChange={(e) => {
                    const zoneId = e.target.value;
                    if (!zoneId) return;
                    const current = system.zonesAndPersons?.selectedZones || [];
                    if (!current.includes(zoneId)) {
                      void onUpdateZonesPersons({ selectedZones: [...current, zoneId] });
                    }
                    e.target.value = '';
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                >
                  <option value="">-- {t('settings.zonesPersonsSection.addZoneOption')} --</option>
                  {(system.haZones || []).map((zone) => {
                    const alreadySelected = (system.zonesAndPersons?.selectedZones || []).includes(zone.entityId);
                    if (alreadySelected) return null;
                    return (
                      <option key={zone.entityId} value={zone.entityId}>
                        {zone.name} ({zone.entityId})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Selected Zones Chips */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {((system.zonesAndPersons?.selectedZones) || []).map((zoneId) => {
                  const zoneMatch = (system.haZones || []).find((z) => z.entityId === zoneId);
                  const zoneName = zoneMatch?.name || zoneId;
                  return (
                    <span
                      key={zoneId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 text-white text-xs font-medium"
                    >
                      <span>{zoneName}</span>
                      <button
                        type="button"
                        onClick={() => handleToggleZoneSelection(zoneId)}
                        className="w-3.5 h-3.5 rounded-full hover:bg-white/20 flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer"
                        title={t('common.remove')}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
                {(!system.zonesAndPersons?.selectedZones || system.zonesAndPersons.selectedZones.length === 0) && (
                  <span className="text-xs text-slate-400 italic">
                    {t('settings.zonesPersonsSection.noZonesSelected')}
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* Personnes HA */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
            <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <UserCheck className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.zonesPersonsSection.personsTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.zonesPersonsSection.personsSubtitle')}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {(system.haPersons || []).map((person) => {
                const checked = (system.zonesAndPersons?.selectedPersons || []).includes(
                  person.entityId
                );
                const isHome = person.state === 'home';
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
                        onClick={() => void onSimulatePerson(person.entityId, false)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                          isHome
                            ? 'bg-emerald-600 border-emerald-700 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {t('settings.zonesPersonsSection.simHome')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onSimulatePerson(person.entityId, true)}
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer ${
                          !isHome
                            ? 'bg-amber-600 border-amber-700 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {t('settings.zonesPersonsSection.simAway')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* SECTION 6 : LOGIQUES (Comportements & détections + Géolocalisation) */}
      {showLogics && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Comportements & détections */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.logicsSection.behaviorsTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.logicsSection.behaviorsSubtitle')}
                </p>
              </div>
            </div>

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
          </section>

          {/* Géolocalisation */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
            <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4 text-slate-700" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('settings.logicsSection.geoTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.logicsSection.geoSubtitle')}
                </p>
              </div>
            </div>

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
          </section>
        </div>
      )}

      {/* SECTION 7 : INTERFACE (Sélection de la langue) */}
      {showInterface && (
        <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Globe className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-slate-900">
                  {t('settings.interfaceSection.title')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('settings.interfaceSection.subtitle')}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-100 border border-slate-200 px-3.5 py-2 text-right">
              <div className="text-[11px] text-slate-500">
                {t('settings.interfaceSection.activeLanguageLabel')}
              </div>
              <div className="text-sm font-semibold text-slate-900">
                {languageMeta.nativeName}{' '}
                <span className="font-mono text-xs text-slate-500">({languageMeta.locale})</span>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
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
      )}
    </div>
  );
};
