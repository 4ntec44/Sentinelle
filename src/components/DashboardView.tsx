import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Flame,
  Footprints,
  Lock,
  MapPin,
  Maximize2,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AlarmSensor,
  AlarmState,
  AlarmSystemState,
  ArmMode,
  CameraDevice,
  SensorCategory,
} from '../types/alarm';
import { useI18n } from '../translations';
import { CameraLiveFeed } from './CameraLiveFeed';
import { KeypadPanel } from './KeypadPanel';
import type { SettingsSection } from './SettingsView';

interface DashboardViewProps {
  system: AlarmSystemState;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  pushPermission: NotificationPermission;
  onRequestPush: () => void;
  onTogglePushMobile?: (enabled: boolean) => Promise<void>;
  onPinAction: (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => Promise<void>;
  onRfidScan: (uid: string, targetMode?: ArmMode, action?: 'arm' | 'disarm') => Promise<void>;
  onSilenceSirens: () => Promise<void>;
  onPanic: () => Promise<void>;
  onTriggerSensor: (id: string, active: boolean) => Promise<void>;
  onArmZone?: (
    zoneId: string,
    mode: ArmMode,
    auth?: { code?: string; rfidUid?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDisarmZone?: (
    zoneId: string,
    auth?: { code?: string; rfidUid?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onNavigateTab: (
    tab: 'dashboard' | 'equipments' | 'journal' | 'settings' | 'ha',
    section?: SettingsSection,
    sensorCategory?: SensorCategory
  ) => void;
  busy: boolean;
  keypadError: string | null;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  system,
  audioEnabled,
  onToggleAudio,
  pushPermission,
  onRequestPush,
  onTogglePushMobile,
  onPinAction,
  onRfidScan,
  onSilenceSirens,
  onPanic,
  onTriggerSensor,
  onArmZone,
  onDisarmZone,
  onNavigateTab,
  busy,
  keypadError,
}) => {
  const { t, formatTime } = useI18n();
  const [zoneTargetModes, setZoneTargetModes] = useState<Record<string, ArmMode>>({});
  const [zoneAuthModal, setZoneAuthModal] = useState<{
    action: 'arm' | 'disarm';
    zoneId: string;
    zoneName: string;
    mode?: ArmMode;
  } | null>(null);
  const [zoneAuthMethod, setZoneAuthMethod] = useState<'pin' | 'rfid'>('pin');
  const [zoneAuthPin, setZoneAuthPin] = useState('');
  const [zoneAuthRfid, setZoneAuthRfid] = useState('');
  const [zoneAuthError, setZoneAuthError] = useState<string | null>(null);
  const [zoneAuthBusy, setZoneAuthBusy] = useState(false);

  const openZoneAuthModal = (
    action: 'arm' | 'disarm',
    zoneId: string,
    zoneName: string,
    mode?: ArmMode
  ) => {
    setZoneAuthError(null);
    setZoneAuthPin('');
    setZoneAuthRfid('');
    setZoneAuthMethod('pin');
    setZoneAuthModal({ action, zoneId, zoneName, mode });
  };

  const handleSubmitZoneAuth = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!zoneAuthModal) return;
    const code = zoneAuthMethod === 'pin' ? zoneAuthPin.trim() : '';
    const rfidUid = zoneAuthMethod === 'rfid' ? zoneAuthRfid.trim() : '';
    if (!code && !rfidUid) {
      setZoneAuthError(t('dashboard.zoneAuthRequired'));
      return;
    }
    setZoneAuthBusy(true);
    setZoneAuthError(null);
    try {
      const auth = code ? { code } : { rfidUid };
      const res =
        zoneAuthModal.action === 'arm' && zoneAuthModal.mode
          ? await onArmZone?.(zoneAuthModal.zoneId, zoneAuthModal.mode, auth)
          : await onDisarmZone?.(zoneAuthModal.zoneId, auth);
      if (res && !res.ok) {
        setZoneAuthError(res.error || t('nav.actionImpossible'));
        return;
      }
      setZoneAuthModal(null);
      setZoneAuthPin('');
      setZoneAuthRfid('');
    } finally {
      setZoneAuthBusy(false);
    }
  };

  const stateVisuals = (
    state: AlarmState
  ): {
    title: string;
    subtitle: string;
    badgeBg: string;
    icon: React.ReactNode;
  } => {
    switch (state) {
      case 'disarmed':
        return {
          title: t('dashboard.states.disarmedTitle'),
          subtitle: t('dashboard.states.disarmedSubtitle'),
          badgeBg: 'bg-emerald-50 border-emerald-200 text-emerald-900',
          icon: <ShieldCheck className="w-7 h-7 text-emerald-600 shrink-0" />,
        };
      case 'arming':
        return {
          title: t('dashboard.states.armingTitle'),
          subtitle: t('dashboard.states.armingSubtitle'),
          badgeBg: 'bg-amber-50 border-amber-300 text-amber-950',
          icon: <Lock className="w-7 h-7 text-amber-600 shrink-0" />,
        };
      case 'armed_home':
        return {
          title: t('dashboard.states.armedHomeTitle'),
          subtitle: t('dashboard.states.armedHomeSubtitle'),
          badgeBg: 'bg-slate-900 border-slate-800 text-white',
          icon: <Lock className="w-7 h-7 text-emerald-400 shrink-0" />,
        };
      case 'armed_night':
        return {
          title: t('dashboard.states.armedNightTitle'),
          subtitle: t('dashboard.states.armedNightSubtitle'),
          badgeBg: 'bg-slate-900 border-slate-800 text-white',
          icon: <Moon className="w-7 h-7 text-sky-400 shrink-0" />,
        };
      case 'armed_away':
        return {
          title: t('dashboard.states.armedAwayTitle'),
          subtitle: t('dashboard.states.armedAwaySubtitle'),
          badgeBg: 'bg-slate-900 border-slate-800 text-white',
          icon: <ShieldCheck className="w-7 h-7 text-emerald-400 shrink-0" />,
        };
      case 'partially_armed':
        return {
          title: t('dashboard.states.partiallyArmedTitle'),
          subtitle: t('dashboard.states.partiallyArmedSubtitle'),
          badgeBg: 'bg-indigo-950 border-indigo-700 text-white',
          icon: <Lock className="w-7 h-7 text-amber-300 shrink-0" />,
        };
      case 'pending':
        return {
          title: t('dashboard.states.pendingTitle'),
          subtitle: t('dashboard.states.pendingSubtitle'),
          badgeBg: 'bg-amber-100 border-amber-400 text-amber-950',
          icon: <AlertTriangle className="w-7 h-7 text-amber-700 shrink-0" />,
        };
      case 'triggered':
        return {
          title: t('dashboard.states.triggeredTitle'),
          subtitle: t('dashboard.states.triggeredSubtitle'),
          badgeBg: 'bg-red-600 border-red-700 text-white',
          icon: <ShieldAlert className="w-7 h-7 text-white shrink-0" />,
        };
    }
  };

  const sensorErrorReason = (sensor: AlarmSensor): string | null => {
    if (sensor.tampered) return t('dashboard.reasons.tampered');
    if (sensor.online === false) return t('dashboard.reasons.offline');
    if (sensor.triggered) {
      if (sensor.category === 'opening') return t('dashboard.reasons.open');
      if (sensor.category === 'motion') return t('dashboard.reasons.motion');
      if (sensor.category === 'technical') return t('dashboard.reasons.alert24h');
      return t('dashboard.reasons.triggered');
    }
    if (sensor.battery !== null && sensor.battery <= 15) {
      return t('dashboard.reasons.battery', { pct: sensor.battery });
    }
    if (sensor.signalStrength !== null) {
      const isWeak =
        sensor.signalStrength < 0 ? sensor.signalStrength <= -85 : sensor.signalStrength <= 20;
      if (isWeak) return t('dashboard.reasons.weakSignal');
    }
    return null;
  };

  const vis = stateVisuals(system.alarmState);
  const openingSensors = system.sensors.filter((s) => s.category === 'opening');
  const motionSensors = system.sensors.filter((s) => s.category === 'motion');
  const tamperSensors = system.sensors.filter((s) => s.category === 'tamper');
  const techSensors = system.sensors.filter((s) => s.category === 'technical');

  const openCount = openingSensors.filter((s) => s.triggered).length;
  const motionCount = motionSensors.filter((s) => s.triggered).length;
  const tamperCount = tamperSensors.filter((s) => s.triggered).length;
  const techAlertCount = techSensors.filter((s) => s.triggered).length;
  const activeSirens = system.sirens.filter((s) => s.active).length;

  const geoLimit = Math.max(10, system.logics?.geoReminderDistanceMeters ?? 250);
  const selectedPersonIds = system.zonesAndPersons?.selectedPersons || [];
  const trackedPersons = (system.haPersons || []).filter((p) =>
    selectedPersonIds.includes(p.entityId)
  );
  const presentCount = trackedPersons.filter((person) =>
    typeof person.atHome === 'boolean'
      ? person.atHome
      : String(person.state || '').trim().toLowerCase() === 'home' ||
        (typeof person.distanceMeters === 'number' && person.distanceMeters <= geoLimit)
  ).length;

  const quickTestSensors: AlarmSensor[] = [
    openingSensors[0],
    motionSensors[0],
    tamperSensors[0],
    ...techSensors,
  ].filter(Boolean);

  // Camera carousel with automatic rotation & priority lock on motion detection
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [manualPauseUntil, setManualPauseUntil] = useState(0);
  const [expandedCamera, setExpandedCamera] = useState<CameraDevice | null>(null);
  const motionCameras = useMemo(
    () => system.cameras.filter((c) => c.motionDetected),
    [system.cameras]
  );

  useEffect(() => {
    if (!expandedCamera) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandedCamera(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedCamera]);

  const isManuallyPaused = manualPauseUntil > Date.now();

  useEffect(() => {
    if (system.cameras.length <= 1) return;
    const remainingPause = manualPauseUntil - Date.now();
    if (remainingPause > 0) {
      const resumeTimer = window.setTimeout(() => {
        setManualPauseUntil(0);
      }, remainingPause);
      return () => window.clearTimeout(resumeTimer);
    }
    const intervalMs = motionCameras.length > 0 ? 3500 : 5000;
    const timer = window.setInterval(() => {
      setCarouselIndex((prev) => (prev + 1) % system.cameras.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [system.cameras.length, motionCameras.length, manualPauseUntil]);

  const displayedCamera = useMemo(() => {
    if (system.cameras.length === 0) return null;
    if (!isManuallyPaused && motionCameras.length > 0) {
      return motionCameras[carouselIndex % motionCameras.length];
    }
    return system.cameras[((carouselIndex % system.cameras.length) + system.cameras.length) % system.cameras.length];
  }, [system.cameras, motionCameras, carouselIndex, isManuallyPaused]);

  const displayedIndex = displayedCamera
    ? Math.max(0, system.cameras.findIndex((c) => c.id === displayedCamera.id))
    : 0;

  const selectCameraAt = (targetIdx: number) => {
    const count = system.cameras.length;
    if (count === 0) return;
    const wrapped = ((targetIdx % count) + count) % count;
    setCarouselIndex(wrapped);
    setManualPauseUntil(Date.now() + 12000);
  };

  const errorSensors = useMemo(
    () =>
      system.sensors
        .map((sensor) => ({ sensor, reason: sensorErrorReason(sensor) }))
        .filter((entry): entry is { sensor: AlarmSensor; reason: string } => entry.reason !== null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [system.sensors, t]
  );

  const totalSensors = system.sensors.length;
  const healthySensors = totalSensors - errorSensors.length;

  return (
    <div className="flex flex-col lg:grid lg:grid-cols-4 gap-5 items-start">
      {/* COLONNE 1 (1/4) : Carrousel Caméras -> Santé Capteurs -> Journal Temps Réel */}
      <div className="w-full lg:col-span-1 order-4 lg:order-1 flex flex-col gap-5">
        {/* 1. Carte Carrousel des Caméras */}
        <section
          className={`rounded-2xl bg-white border p-4 space-y-3 transition-colors ${
            motionCameras.length > 0
              ? 'border-red-400 ring-2 ring-red-500/15'
              : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                {t('dashboard.liveCameras')}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {motionCameras.length > 0
                  ? t('dashboard.motionActiveCount', { count: motionCameras.length })
                  : t('dashboard.autoRotation', { count: system.cameras.length })}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('settings', 'cameras')}
              className="text-[11px] font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4 shrink-0 cursor-pointer"
            >
              {t('dashboard.manage')}
            </button>
          </div>

          {displayedCamera ? (
            <div className="space-y-2.5">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setExpandedCamera(displayedCamera)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setExpandedCamera(displayedCamera);
                  }
                }}
                aria-label={displayedCamera.name}
                className="group relative rounded-xl overflow-hidden border border-slate-200 bg-slate-900 aspect-video cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 bg-slate-900">
                  <Camera className="w-6 h-6 mb-1" />
                  <span className="text-[11px]">{displayedCamera.name}</span>
                </div>
                <img
                  key={displayedCamera.id}
                  src={displayedCamera.snapshotUrl}
                  alt={displayedCamera.name}
                  referrerPolicy="no-referrer"
                  className="relative z-10 w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/85 via-black/20 to-black/30 p-3 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <span
                      className={`px-2 py-0.5 rounded font-semibold ${
                        displayedCamera.recording
                          ? 'bg-red-600 text-white'
                          : 'bg-black/50 text-slate-200'
                      }`}
                    >
                      {displayedCamera.recording ? t('dashboard.rec') : t('dashboard.standby')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          displayedCamera.motionDetected
                            ? 'bg-red-600 text-white animate-pulse'
                            : 'bg-black/50 text-emerald-300'
                        }`}
                      >
                        {displayedCamera.motionDetected
                          ? t('dashboard.motionBadge')
                          : t('dashboard.calmBadge')}
                      </span>
                      <span className="p-1 rounded bg-black/50 text-white/80 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Maximize2 className="w-3 h-3" />
                      </span>
                    </div>
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">
                        {displayedCamera.name}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">
                        {displayedCamera.zone}
                      </div>
                    </div>
                    {system.cameras.length > 1 && (
                      <div className="flex items-center gap-1 shrink-0 relative z-30 pointer-events-auto">
                        <button
                          type="button"
                          aria-label={t('dashboard.prevCamera')}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectCameraAt(displayedIndex - 1);
                          }}
                          className="p-1.5 rounded-md bg-black/60 hover:bg-black/85 text-white cursor-pointer transition-colors"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={t('dashboard.nextCamera')}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectCameraAt(displayedIndex + 1);
                          }}
                          className="p-1.5 rounded-md bg-black/60 hover:bg-black/85 text-white cursor-pointer transition-colors"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {system.cameras.length > 1 && (
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5">
                    {system.cameras.map((cam, idx) => (
                      <button
                        key={cam.id}
                        type="button"
                        aria-label={t('dashboard.showCamera', { name: cam.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectCameraAt(idx);
                        }}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          idx === displayedIndex
                            ? cam.motionDetected
                              ? 'w-5 bg-red-600'
                              : 'w-5 bg-slate-900'
                            : cam.motionDetected
                            ? 'w-2 bg-red-400'
                            : 'w-2 bg-slate-300 hover:bg-slate-400'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {displayedIndex + 1}/{system.cameras.length}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-slate-100 p-6 text-center text-xs text-slate-500">
              {t('dashboard.noCameras')}
            </div>
          )}
        </section>

        {/* 2. Carte Synthèse Nombre & Santé des Capteurs */}
        <section
          className={`rounded-2xl border p-4 space-y-3 transition-colors ${
            errorSensors.length > 0
              ? 'bg-red-50/70 border-red-300'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              {t('dashboard.sensorStatusTitle')}
            </h2>
            <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
              {t('dashboard.sensorsCount', { count: totalSensors })}
            </span>
          </div>

          {errorSensors.length === 0 ? (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-emerald-950">
                  {t('dashboard.allGood')}
                </div>
                <div className="text-[11px] text-emerald-800 mt-0.5">
                  {t('dashboard.allSensorsHealthy', {
                    healthy: healthySensors,
                    total: totalSensors,
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="rounded-xl bg-red-100/80 border border-red-300 p-3 flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-red-950 tabular-nums">
                    {t('dashboard.sensorsInError', { count: errorSensors.length })}
                  </div>
                  <div className="text-[11px] text-red-800 mt-0.5 tabular-nums">
                    {t('dashboard.healthyRatio', {
                      healthy: healthySensors,
                      total: totalSensors,
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                {errorSensors.slice(0, 3).map(({ sensor, reason }) => (
                  <button
                    key={sensor.id}
                    type="button"
                    onClick={() => onNavigateTab('settings', 'sensors', sensor.category)}
                    className="w-full rounded-lg bg-white border border-red-200 px-2.5 py-2 text-left flex items-center justify-between gap-2 hover:bg-red-50/40 transition-colors cursor-pointer"
                  >
                    <span className="text-xs font-medium text-slate-900 truncate">
                      {sensor.name}
                    </span>
                    <span className="text-[11px] font-semibold text-red-700 shrink-0">
                      {reason}
                    </span>
                  </button>
                ))}
                {errorSensors.length > 3 && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('settings', 'sensors')}
                    className="w-full text-center text-[11px] font-medium text-red-800 hover:underline pt-0.5 cursor-pointer"
                  >
                    {t('dashboard.moreSensors', { count: errorSensors.length - 3 })}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500">
            <span className="tabular-nums">
              {t('dashboard.okAndErrors', {
                healthy: healthySensors,
                errors: errorSensors.length,
              })}
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('settings', 'sensors')}
              className="font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
            >
              {t('dashboard.details')}
            </button>
          </div>
        </section>

        {/* 3. Journal Temps Réel */}
        <section className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900">
                {t('dashboard.realtimeJournal')}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {t('dashboard.journalSubtitle')}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {t('dashboard.eventsShort', { count: system.events.length })}
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('journal')}
                className="text-[11px] font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
              >
                {t('dashboard.viewAll')}
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto max-h-[290px] pr-1">
            {system.events.slice(0, 12).map((evt) => (
              <div key={evt.id} className="py-2.5">
                <div
                  className={`text-xs font-medium ${
                    evt.severity === 'critical'
                      ? 'text-red-600'
                      : evt.severity === 'warning'
                      ? 'text-amber-700'
                      : 'text-slate-900'
                  }`}
                >
                  {evt.title}
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{evt.detail}</p>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  {evt.source} ·{' '}
                  <span className="font-mono tabular-nums">{formatTime(evt.timestamp)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* COLONNE 2 (2/4) : Informations générales du système (mobile: contents pour placer le clavier juste sous l'état) */}
      <div className="contents lg:flex lg:col-span-2 lg:order-2 lg:flex-col lg:gap-5">
        {/* Primary Status Anchor */}
        <div className={`w-full order-1 lg:order-none rounded-2xl border p-6 transition-colors ${vis.badgeBg}`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              <div className="mt-0.5">{vis.icon}</div>
              <div className="min-w-0">
                <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-balance">
                  {vis.title}
                </h1>
                <p
                  className={`mt-1.5 text-sm leading-relaxed ${
                    system.alarmState === 'disarmed' ||
                    system.alarmState === 'arming' ||
                    system.alarmState === 'pending'
                      ? 'opacity-80'
                      : 'text-slate-200'
                  }`}
                >
                  {system.triggerReason
                    ? t('dashboard.reasonPrefix', { reason: system.triggerReason })
                    : vis.subtitle}
                </p>
                {system.alarmState === 'triggered' && system.triggerZoneName && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white/20 border border-white/30 px-2.5 py-1 text-xs font-semibold text-white">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {t('settings.logicsSection.originZoneBadge', {
                        zone: system.triggerZoneName,
                      })}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {(system.alarmState === 'arming' || system.alarmState === 'pending') && (
              <div className="rounded-xl bg-black/15 px-4 py-2 text-right shrink-0">
                <div className="text-xs opacity-80">{t('dashboard.countdown')}</div>
                <div className="text-3xl font-mono font-bold tabular-nums">
                  {system.countdownRemaining}s
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-current/15 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 opacity-85">
              <span>
                {t('dashboard.lastAction', {
                  actor: system.lastAuthBy || t('dashboard.systemActor'),
                })}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatTime(system.lastUpdatedAt)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {system.haConfig.connected
                  ? t('dashboard.haConnected', { version: system.haConfig.haVersion || 'API' })
                  : t('dashboard.simulatorMode')}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeSirens > 0 && (
                <button
                  type="button"
                  onClick={() => void onSilenceSirens()}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white text-red-700 font-semibold text-xs hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {t('dashboard.silenceSirens', { count: activeSirens })}
                </button>
              )}
              <button
                type="button"
                onClick={onToggleAudio}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-black/10 hover:bg-black/20 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                {audioEnabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>{t('dashboard.audioActive')}</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>{t('dashboard.audioMuted')}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onTogglePushMobile) {
                    const nextEnabled = !system.pushMobileEnabled;
                    if (nextEnabled && pushPermission === 'default') {
                      onRequestPush();
                    }
                    void onTogglePushMobile(nextEnabled);
                  } else {
                    onRequestPush();
                  }
                }}
                aria-pressed={Boolean(system.pushMobileEnabled)}
                className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  system.pushMobileEnabled
                    ? 'bg-black/15 hover:bg-black/25'
                    : 'bg-black/10 hover:bg-black/20 opacity-80'
                }`}
              >
                {system.pushMobileEnabled ? (
                  <>
                    <Bell className="w-3.5 h-3.5" />
                    <span>{t('dashboard.pushEnabled')}</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-3.5 h-3.5" />
                    <span>{t('dashboard.pushDisabled')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Multi-Zone Alarm Strip */}
        {(() => {
          const alarmZones = system.zonesAndPersons?.alarmZones || [];
          if (alarmZones.length === 0) return null;
          const zoneStateLabel = (st: AlarmState) => {
            if (st === 'armed_away') return t('modes.armed_away.label');
            if (st === 'armed_home') return t('modes.armed_home.label');
            if (st === 'armed_night') return t('modes.armed_night.label');
            if (st === 'partially_armed') return t('states.partially_armed');
            if (st === 'triggered') return t('states.triggered');
            if (st === 'pending') return t('states.pending');
            if (st === 'arming') return t('states.arming');
            return t('states.disarmed');
          };
          const zoneTone = (st: AlarmState, isOrigin: boolean) => {
            if (st === 'triggered') {
              return isOrigin
                ? 'bg-red-50 border-red-400 ring-1 ring-red-400/60'
                : 'bg-red-50 border-red-300';
            }
            if (st === 'pending' || st === 'arming') return 'bg-amber-50/70 border-amber-300';
            if (st === 'armed_away' || st === 'armed_home' || st === 'armed_night') {
              return 'bg-slate-900 text-white border-slate-800';
            }
            return 'bg-white border-slate-200';
          };
          return (
            <div className="w-full order-3 lg:order-none space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-500" />
                  <span>{t('settings.logicsSection.zonesPanelTitle')}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('settings', 'zones_persons')}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  {t('dashboard.cameras.manage')}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {alarmZones.map((zone) => {
                  const zs = system.zoneStates?.[zone.id];
                  const zState: AlarmState = zs?.alarmState || 'disarmed';
                  const isDark =
                    zState === 'armed_away' || zState === 'armed_home' || zState === 'armed_night';
                  const isOrigin =
                    system.alarmState === 'triggered' && system.triggerZoneId === zone.id;
                  const sensorCount = system.sensors.filter((s) => s.zoneId === zone.id).length;
                  const selectedMode: ArmMode = zoneTargetModes[zone.id] || 'armed_away';
                  return (
                    <div
                      key={zone.id}
                      className={`rounded-xl border p-3 transition-colors flex flex-col gap-2 min-w-0 ${zoneTone(
                        zState,
                        isOrigin
                      )}`}
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold truncate ${
                              isDark ? 'text-white' : 'text-slate-900'
                            }`}
                          >
                            {zone.name}
                          </div>
                          <div
                            className={`text-[11px] mt-0.5 tabular-nums ${
                              isDark
                                ? 'text-slate-300'
                                : zState === 'triggered'
                                ? 'text-red-700 font-medium'
                                : 'text-slate-500'
                            }`}
                          >
                            {zoneStateLabel(zState)}
                            {(zState === 'arming' || zState === 'pending') &&
                              zs?.countdownRemaining
                              ? ` · ${zs.countdownRemaining}s`
                              : ''}
                            {' · '}
                            {t('settings.logicsSection.zoneSensorsCount', {
                              count: sensorCount,
                            })}
                          </div>
                        </div>
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1 ${
                            zState === 'triggered'
                              ? 'bg-red-500 animate-pulse'
                              : zState === 'pending' || zState === 'arming'
                              ? 'bg-amber-500'
                              : isDark
                              ? 'bg-emerald-400'
                              : 'bg-slate-300'
                          }`}
                        />
                      </div>

                      {(onArmZone || onDisarmZone) && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          {zState === 'disarmed' ? (
                            <>
                              <select
                                aria-label={`${zone.name} — mode`}
                                value={selectedMode}
                                onChange={(e) =>
                                  setZoneTargetModes((prev) => ({
                                    ...prev,
                                    [zone.id]: e.target.value as ArmMode,
                                  }))
                                }
                                className="flex-1 min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800"
                              >
                                <option value="armed_away">{t('modes.armed_away.label')}</option>
                                <option value="armed_home">{t('modes.armed_home.label')}</option>
                                <option value="armed_night">{t('modes.armed_night.label')}</option>
                              </select>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  openZoneAuthModal('arm', zone.id, zone.name, selectedMode)
                                }
                                className="px-2.5 py-1 rounded-md bg-slate-900 text-white hover:bg-slate-800 text-[11px] font-medium cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
                              >
                                {t('settings.logicsSection.armZoneBtn')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openZoneAuthModal('disarm', zone.id, zone.name)}
                              className={`w-full px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-50 transition-colors ${
                                zState === 'triggered'
                                  ? 'bg-red-600 text-white hover:bg-red-700'
                                  : isDark
                                  ? 'bg-white/15 text-white hover:bg-white/25'
                                  : 'bg-slate-900 text-white hover:bg-slate-800'
                              }`}
                            >
                              {t('settings.logicsSection.disarmZoneBtn')}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* 5-Column Summary Strip */}
        <div className="w-full order-3 lg:order-none grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigateTab('settings', 'sensors', 'opening')}
            className="rounded-xl bg-white border border-slate-200 p-3.5 text-left hover:border-slate-300 transition-colors cursor-pointer min-w-0"
          >
            <div className="flex items-center justify-between gap-1 text-slate-500">
              <span className="text-xs font-medium truncate">{t('dashboard.strip.openings')}</span>
              <DoorOpen className="w-4 h-4 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
              {openCount}/{openingSensors.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {openCount === 0
                ? t('dashboard.strip.allClosed')
                : t('dashboard.strip.openCount', { count: openCount })}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('settings', 'sensors', 'motion')}
            className="rounded-xl bg-white border border-slate-200 p-3.5 text-left hover:border-slate-300 transition-colors cursor-pointer min-w-0"
          >
            <div className="flex items-center justify-between gap-1 text-slate-500">
              <span className="text-xs font-medium truncate">{t('dashboard.strip.motions')}</span>
              <Footprints className="w-4 h-4 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
              {motionCount}/{motionSensors.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {motionCount === 0
                ? t('dashboard.strip.zonesCalm')
                : t('dashboard.strip.motionCount', { count: motionCount })}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('settings', 'sensors', 'tamper')}
            className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer min-w-0 ${
              tamperCount > 0
                ? 'bg-red-50 border-red-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1 text-slate-500">
              <span className="text-xs font-medium truncate">{t('dashboard.strip.tamper24h')}</span>
              <Wrench className="w-4 h-4 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
              {tamperCount}/{tamperSensors.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {tamperCount === 0
                ? t('dashboard.strip.housingsIntact')
                : t('dashboard.strip.tamperAlert')}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('settings', 'sensors', 'technical')}
            className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer min-w-0 ${
              techAlertCount > 0
                ? 'bg-red-50 border-red-300'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1 text-slate-500">
              <span className="text-xs font-medium truncate">{t('dashboard.strip.tech24h')}</span>
              <Flame className="w-4 h-4 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
              {techAlertCount}/{techSensors.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {techAlertCount === 0
                ? t('dashboard.strip.techTypes')
                : t('dashboard.strip.dangerDetected')}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('settings', 'zones_persons')}
            className="rounded-xl bg-white border border-slate-200 p-3.5 text-left hover:border-slate-300 transition-colors cursor-pointer min-w-0"
          >
            <div className="flex items-center justify-between gap-1 text-slate-500">
              <span className="text-xs font-medium truncate">{t('dashboard.strip.presence')}</span>
              <Users className="w-4 h-4 shrink-0" />
            </div>
            <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
              {presentCount}/{trackedPersons.length}
            </div>
            <div className="mt-1 text-xs text-slate-500 truncate">
              {trackedPersons.length === 0
                ? t('dashboard.strip.noTrackedPersons')
                : presentCount === 0
                ? t('dashboard.strip.nonePresent')
                : presentCount === 1
                ? t('dashboard.strip.presentOne', { count: 1 })
                : t('dashboard.strip.presentCount', { count: presentCount })}
            </div>
          </button>
        </div>

        {/* Arming Modes Coverage & Quick Sensor Test Bar */}
        <div className="w-full order-3 lg:order-none rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {t('dashboard.coverageTitle')}
              </h2>
              <p className="text-xs text-slate-500">{t('dashboard.coverageSubtitle')}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('settings', 'modes')}
              className="text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              {t('dashboard.configureModes')}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(['armed_home', 'armed_away', 'armed_night'] as const).map((m) => {
              const cfg = system.armModeConfigs[m];
              const activeIntrusion = system.sensors.filter(
                (s) => !s.always24h && s.modeRules?.[m] !== 'off'
              ).length;
              const isCurrent = system.alarmState === m;
              const modeLabelText = t(`modes.${m}.label`);
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => onNavigateTab('settings', 'modes')}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-900'
                  }`}
                >
                  <div className="text-xs font-semibold">
                    {t('dashboard.modeCardTitle', { label: modeLabelText })}
                  </div>
                  <div
                    className={`text-xs mt-1 tabular-nums ${
                      isCurrent ? 'text-slate-300' : 'text-slate-600'
                    }`}
                  >
                    {t('dashboard.sensorsPlus24h', { count: activeIntrusion })}
                  </div>
                  <div
                    className={`text-[11px] font-mono mt-0.5 tabular-nums ${
                      isCurrent ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {cfg.exitDelaySec === 0 && cfg.entryDelaySec === 0
                      ? t('dashboard.immediateArming')
                      : t('dashboard.delaysShort', {
                          exit: cfg.exitDelaySec,
                          entry: cfg.entryDelaySec,
                        })}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-2">
            <h3 className="text-xs font-semibold text-slate-900 mb-2">
              {t('dashboard.quickSimulator')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {quickTestSensors.map((sensor) => (
                <button
                  key={sensor.id}
                  type="button"
                  onClick={() => void onTriggerSensor(sensor.id, !sensor.triggered)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    sensor.triggered
                      ? 'bg-red-50 border-red-300 text-red-900'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{sensor.name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {sensor.room} ·{' '}
                      {sensor.always24h
                        ? t('dashboard.always24h')
                        : t('dashboard.modeConfigured')}
                    </div>
                  </div>
                  <span className="text-xs font-medium shrink-0 whitespace-nowrap">
                    {sensor.triggered ? t('dashboard.reset') : t('dashboard.trigger')}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* COLONNE 3 (1/4) : Clavier PIN & Lecteur RFID */}
      <div className="w-full lg:col-span-1 order-2 lg:order-3">
        <KeypadPanel
          alarmState={system.alarmState}
          armModeConfigs={system.armModeConfigs}
          sensors={system.sensors}
          rfidBadges={system.rfidBadges}
          onPinAction={onPinAction}
          onRfidScan={onRfidScan}
          onPanic={onPanic}
          busy={busy}
          errorMessage={keypadError}
        />
      </div>

      {zoneAuthModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!zoneAuthBusy) setZoneAuthModal(null);
          }}
        >
          <form
            onSubmit={handleSubmitZoneAuth}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl p-5 space-y-4 text-white"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold truncate">
                  {zoneAuthModal.action === 'arm'
                    ? t('dashboard.zoneAuthModalTitleArm', { zone: zoneAuthModal.zoneName })
                    : t('dashboard.zoneAuthModalTitleDisarm', { zone: zoneAuthModal.zoneName })}
                </h3>
                {zoneAuthModal.action === 'arm' && zoneAuthModal.mode && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {t(`modes.${zoneAuthModal.mode}.label`)}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={zoneAuthBusy}
                onClick={() => setZoneAuthModal(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-800 border border-slate-700/70">
              <button
                type="button"
                onClick={() => {
                  setZoneAuthMethod('pin');
                  setZoneAuthError(null);
                }}
                className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  zoneAuthMethod === 'pin'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Code PIN
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoneAuthMethod('rfid');
                  setZoneAuthError(null);
                }}
                className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  zoneAuthMethod === 'rfid'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Badge RFID
              </button>
            </div>

            {zoneAuthMethod === 'pin' ? (
              <div className="space-y-2.5">
                <input
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  maxLength={8}
                  value={zoneAuthPin}
                  onChange={(e) => {
                    setZoneAuthPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 8));
                    setZoneAuthError(null);
                  }}
                  placeholder={t('dashboard.zoneAuthPinPlaceholder')}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-center font-mono text-base tracking-[0.25em] text-white placeholder:text-slate-500 placeholder:tracking-normal placeholder:text-xs focus:outline-none focus:border-emerald-500"
                />
                <div className="grid grid-cols-3 gap-1.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '←'].map((k) => (
                    <button
                      key={k}
                      type="button"
                      disabled={zoneAuthBusy}
                      onClick={() => {
                        setZoneAuthError(null);
                        if (k === 'C') setZoneAuthPin('');
                        else if (k === '←') setZoneAuthPin((p) => p.slice(0, -1));
                        else setZoneAuthPin((p) => (p.length < 8 ? p + k : p));
                      }}
                      className="min-h-[42px] rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/70 text-sm font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                <input
                  type="text"
                  autoFocus
                  value={zoneAuthRfid}
                  onChange={(e) => {
                    setZoneAuthRfid(e.target.value.toUpperCase());
                    setZoneAuthError(null);
                  }}
                  placeholder={t('dashboard.zoneAuthRfidPlaceholder')}
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 font-mono text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}

            {zoneAuthError && (
              <div className="rounded-lg bg-red-500/15 border border-red-500/40 px-3 py-2 text-[11px] text-red-200">
                {zoneAuthError}
              </div>
            )}

            <button
              type="submit"
              disabled={zoneAuthBusy}
              className={`w-full min-h-[40px] rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                zoneAuthModal.action === 'arm'
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-white hover:bg-slate-100 text-slate-900'
              }`}
            >
              {t('dashboard.zoneAuthSubmit')}
            </button>
          </form>
        </div>
      )}

      {expandedCamera && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setExpandedCamera(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={expandedCamera.name}
            className="inline-flex flex-col max-w-[95vw] max-h-[92vh] rounded-2xl bg-slate-950 border border-slate-700 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-4 flex items-center justify-between gap-4 border-b border-slate-800 shrink-0">
              <div className="min-w-0 flex items-center gap-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">
                    {expandedCamera.name}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {expandedCamera.zone} · {expandedCamera.entityId}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold shrink-0 ${
                    expandedCamera.recording
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {expandedCamera.recording ? t('dashboard.rec') : t('dashboard.standby')}
                </span>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setExpandedCamera(null)}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-center bg-black overflow-hidden">
              <CameraLiveFeed camera={expandedCamera} forceStream fitToStream />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
