import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Pencil,
  Plus,
  Siren,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AlarmSystemState,
  CameraCaptureMode,
  CameraDevice,
  CameraRecordingModes,
  HaAvailableEntity,
  SirenDevice,
} from '../types/alarm';
import { useI18n } from '../translations';
import { SearchableSelect } from './SearchableSelect';
import { SettingsCardHeader, SettingsTabHeader } from './SettingsSectionHeader';
import { CameraLiveFeed } from './CameraLiveFeed';

interface CamerasSirensViewProps {
  system: AlarmSystemState;
  onToggleCamera?: (id: string, field: 'recording' | 'nightVision' | 'motionDetected') => Promise<void>;
  onToggleSiren: (id: string) => Promise<void>;
  onUpdateSirenDuration: (id: string, durationSec: number) => Promise<void>;
  onSilenceAllSirens: () => Promise<void>;
  onAddCamera?: (camera: { name: string; entityId: string; zone: string; motionSensorEntityId?: string; recordingModes?: CameraRecordingModes; captureMode?: CameraCaptureMode; fallbackRecordOnZoneAlarm?: boolean }) => Promise<void>;
  onUpdateCamera?: (id: string, patch: { name?: string; entityId?: string; zone?: string; motionSensorEntityId?: string; recordingModes?: Partial<CameraRecordingModes>; captureMode?: CameraCaptureMode; fallbackRecordOnZoneAlarm?: boolean }) => Promise<void>;
  onDeleteCamera?: (id: string) => Promise<void>;
  onTestCameraRecording?: (id: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onAddSiren?: (siren: {
    name: string;
    entityId: string;
    location: 'interior' | 'exterior';
    durationSec: number;
    volumeDb?: number;
  }) => Promise<void>;
  onUpdateSiren?: (
    id: string,
    patch: {
      name?: string;
      entityId?: string;
      location?: 'interior' | 'exterior';
      durationSec?: number;
      volumeDb?: number;
    }
  ) => Promise<void>;
  onDeleteSiren?: (id: string) => Promise<void>;
  availableCameras?: HaAvailableEntity[];
  availableSirens?: HaAvailableEntity[];
  availableMotionSensors?: HaAvailableEntity[];
}

const SIREN_DURATION_PRESETS = [30, 60, 120, 180, 300] as const;

export const CamerasSirensView: React.FC<CamerasSirensViewProps> = ({
  system,
  onToggleSiren,
  onUpdateSirenDuration,
  onSilenceAllSirens,
  onAddCamera,
  onUpdateCamera,
  onDeleteCamera,
  onTestCameraRecording,
  onAddSiren,
  onUpdateSiren,
  onDeleteSiren,
  availableCameras = [],
  availableSirens = [],
  availableMotionSensors = [],
}) => {
  const { t } = useI18n();
  const anySirenActive = system.sirens.some((s) => s.active);

  // Camera modal state
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [editingCameraId, setEditingCameraId] = useState<string | null>(null);
  const [camName, setCamName] = useState('');
  const [camEntityId, setCamEntityId] = useState('');
  const [camZone, setCamZone] = useState('Domicile');
  const [camMotionSensor, setCamMotionSensor] = useState('');
  const [camCaptureMode, setCamCaptureMode] = useState<CameraCaptureMode>('both');
  const [camFallbackRecord, setCamFallbackRecord] = useState(false);
  const [savingCamera, setSavingCamera] = useState(false);
  const [testingCamId, setTestingCamId] = useState<string | null>(null);
  const [camTestResults, setCamTestResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [expandedCamera, setExpandedCamera] = useState<CameraDevice | null>(null);

  // Siren modal state
  const [showSirenModal, setShowSirenModal] = useState(false);
  const [editingSirenId, setEditingSirenId] = useState<string | null>(null);
  const [sirenName, setSirenName] = useState('');
  const [sirenEntityId, setSirenEntityId] = useState('');
  const [sirenLocation, setSirenLocation] = useState<'interior' | 'exterior'>('interior');
  const [sirenDuration, setSirenDuration] = useState(180);
  const [sirenVolume, setSirenVolume] = useState(95);
  const [savingSiren, setSavingSiren] = useState(false);

  // Filter unused HA entities
  const configuredCameraEntityIds = useMemo(
    () => new Set(system.cameras.map((c) => c.entityId)),
    [system.cameras]
  );
  const selectableAvailableCameras = useMemo(
    () => availableCameras.filter((c) => !configuredCameraEntityIds.has(c.entityId)),
    [availableCameras, configuredCameraEntityIds]
  );

  const configuredSirenEntityIds = useMemo(
    () => new Set(system.sirens.map((s) => s.entityId)),
    [system.sirens]
  );
  const selectableAvailableSirens = useMemo(
    () => availableSirens.filter((s) => !configuredSirenEntityIds.has(s.entityId)),
    [availableSirens, configuredSirenEntityIds]
  );

  // Build Home Assistant zones / areas dropdown options for camera modal
  const zoneOptions = useMemo(() => {
    const names = new Set<string>();
    for (const z of system.haZones || []) {
      if (z.name?.trim()) names.add(z.name.trim());
    }
    for (const s of system.sensors || []) {
      if (s.room?.trim()) names.add(s.room.trim());
    }
    for (const sp of system.speakers || []) {
      if (sp.room?.trim()) names.add(sp.room.trim());
    }
    for (const c of availableCameras) {
      if (c.room?.trim()) names.add(c.room.trim());
    }
    for (const c of system.cameras || []) {
      if (c.zone?.trim()) names.add(c.zone.trim());
    }
    if (camZone.trim()) names.add(camZone.trim());
    if (names.size === 0) names.add('Domicile');
    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name }));
  }, [system.haZones, system.sensors, system.speakers, system.cameras, availableCameras, camZone]);

  const motionSensorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of system.sensors || []) {
      if (s.category === 'motion' || s.entityId.toLowerCase().includes('motion') || s.entityId.toLowerCase().includes('mouvement')) {
        map.set(s.entityId, `${s.name} (${s.entityId}${s.room ? ` · ${s.room}` : ''})`);
      }
    }
    for (const ent of availableMotionSensors) {
      if (!map.has(ent.entityId)) {
        map.set(ent.entityId, `${ent.name} (${ent.entityId}${ent.room ? ` · ${ent.room}` : ''})`);
      }
    }
    if (camMotionSensor && !map.has(camMotionSensor)) {
      map.set(camMotionSensor, camMotionSensor);
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [system.sensors, availableMotionSensors, camMotionSensor]);

  const recordingModeItems: Array<{ key: keyof CameraRecordingModes; label: string }> = [
    { key: 'armed_home', label: t('camerasSirens.recModeArmed') },
    { key: 'armed_away', label: t('camerasSirens.recModeAway') },
    { key: 'armed_night', label: t('camerasSirens.recModeNight') },
  ];

  const handleToggleRecordingMode = async (
    cam: CameraDevice,
    modeKey: keyof CameraRecordingModes
  ) => {
    if (!onUpdateCamera) return;
    const current: CameraRecordingModes = cam.recordingModes || {
      armed_home: false,
      armed_away: true,
      armed_night: true,
      disarmed: false,
    };
    await onUpdateCamera(cam.id, {
      recordingModes: {
        ...current,
        [modeKey]: !current[modeKey],
      },
    });
  };

  const handleTestCameraRecording = async (cam: CameraDevice) => {
    if (!onTestCameraRecording || testingCamId) return;
    setTestingCamId(cam.id);
    setCamTestResults((prev) => {
      const next = { ...prev };
      delete next[cam.id];
      return next;
    });
    try {
      const res = await onTestCameraRecording(cam.id);
      setCamTestResults((prev) => ({
        ...prev,
        [cam.id]: {
          ok: res.ok,
          text:
            res.ok
              ? res.message || t('camerasSirens.testRecording')
              : res.error || res.message || 'Erreur lors du test.',
        },
      }));
    } catch (err: unknown) {
      setCamTestResults((prev) => ({
        ...prev,
        [cam.id]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Erreur lors du test.',
        },
      }));
    } finally {
      setTestingCamId(null);
    }
  };

  // Open add camera
  const handleOpenAddCamera = () => {
    setEditingCameraId(null);
    if (selectableAvailableCameras.length > 0) {
      const first = selectableAvailableCameras[0];
      setCamEntityId(first.entityId);
      setCamName(first.name || first.entityId);
      setCamZone(first.room || 'Domicile');
    } else {
      setCamEntityId('');
      setCamName('');
      setCamZone('Domicile');
    }
    setCamMotionSensor('');
    setCamCaptureMode('both');
    setCamFallbackRecord(false);
    setShowCameraModal(true);
  };

  // Open edit camera
  const handleOpenEditCamera = (cam: CameraDevice) => {
    setEditingCameraId(cam.id);
    setCamName(cam.name);
    setCamEntityId(cam.entityId);
    setCamZone(cam.zone || 'Domicile');
    setCamMotionSensor(cam.motionSensorEntityId || '');
    setCamCaptureMode(cam.captureMode || 'both');
    setCamFallbackRecord(Boolean(cam.fallbackRecordOnZoneAlarm));
    setShowCameraModal(true);
  };

  // Save camera
  const handleSaveCamera = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!camEntityId.trim()) return;
    setSavingCamera(true);
    try {
      if (editingCameraId) {
        if (onUpdateCamera) {
          await onUpdateCamera(editingCameraId, {
            name: camName.trim() || camEntityId.trim(),
            entityId: camEntityId.trim(),
            zone: camZone.trim() || 'Domicile',
            motionSensorEntityId: camMotionSensor.trim(),
            captureMode: camCaptureMode,
            fallbackRecordOnZoneAlarm: camFallbackRecord,
          });
        }
      } else {
        if (onAddCamera) {
          await onAddCamera({
            name: camName.trim() || camEntityId.trim(),
            entityId: camEntityId.trim(),
            zone: camZone.trim() || 'Domicile',
            motionSensorEntityId: camMotionSensor.trim() || undefined,
            captureMode: camCaptureMode,
            fallbackRecordOnZoneAlarm: camFallbackRecord,
          });
        }
      }
      setShowCameraModal(false);
    } finally {
      setSavingCamera(false);
    }
  };

  // Delete camera
  const handleDeleteCamera = async (id: string) => {
    if (onDeleteCamera) {
      await onDeleteCamera(id);
    }
  };

  // Open add siren
  const handleOpenAddSiren = () => {
    setEditingSirenId(null);
    if (selectableAvailableSirens.length > 0) {
      const first = selectableAvailableSirens[0];
      setSirenEntityId(first.entityId);
      setSirenName(first.name || first.entityId);
    } else {
      setSirenEntityId('');
      setSirenName('');
    }
    setSirenLocation('interior');
    setSirenDuration(180);
    setSirenVolume(95);
    setShowSirenModal(true);
  };

  // Open edit siren
  const handleOpenEditSiren = (siren: SirenDevice) => {
    setEditingSirenId(siren.id);
    setSirenName(siren.name);
    setSirenEntityId(siren.entityId);
    setSirenLocation(siren.location);
    setSirenDuration(siren.durationSec || 180);
    setSirenVolume(siren.volumeDb || (siren.location === 'interior' ? 95 : 110));
    setShowSirenModal(true);
  };

  // Save siren
  const handleSaveSiren = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sirenEntityId.trim()) return;
    setSavingSiren(true);
    try {
      if (editingSirenId) {
        if (onUpdateSiren) {
          await onUpdateSiren(editingSirenId, {
            name: sirenName.trim() || sirenEntityId.trim(),
            entityId: sirenEntityId.trim(),
            location: sirenLocation,
            durationSec: sirenDuration,
            volumeDb: sirenVolume,
          });
        }
      } else {
        if (onAddSiren) {
          await onAddSiren({
            name: sirenName.trim() || sirenEntityId.trim(),
            entityId: sirenEntityId.trim(),
            location: sirenLocation,
            durationSec: sirenDuration,
            volumeDb: sirenVolume,
          });
        }
      }
      setShowSirenModal(false);
    } finally {
      setSavingSiren(false);
    }
  };

  // Delete siren
  const handleDeleteSiren = async (id: string) => {
    if (onDeleteSiren) {
      await onDeleteSiren(id);
    }
  };

  return (
    <div className="space-y-8">
      {/* Cameras Section */}
      <section className="space-y-4">
        <SettingsTabHeader
          title={t('camerasSirens.camerasTitle')}
          subtitle={t('camerasSirens.camerasSubtitle')}
          icon={<Camera className="w-5 h-5" />}
          actions={
            onAddCamera ? (
              <button
                type="button"
                onClick={handleOpenAddCamera}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>{t('camerasSirens.addCamera')}</span>
              </button>
            ) : undefined
          }
        />

        {system.cameras.length === 0 ? (
          <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center mx-auto text-slate-600">
              <Camera className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-800">
                {t('camerasSirens.noCameras')}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('camerasSirens.camerasSubtitle')}
              </p>
            </div>
            {onAddCamera && (
              <button
                type="button"
                onClick={handleOpenAddCamera}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('camerasSirens.addCamera')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {system.cameras.map((cam) => (
              <div
                key={cam.id}
                className="rounded-2xl bg-white border border-slate-200 overflow-hidden flex flex-col group relative"
              >
                <div className="relative aspect-video bg-slate-900">
                  <CameraLiveFeed camera={cam} concurrentCount={system.cameras.length} />
                  <div className="pointer-events-none absolute inset-0 z-20 bg-gradient-to-t from-black/80 via-black/20 to-transparent p-3.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between text-[11px] font-mono text-white">
                      <span>
                        {cam.online ? t('camerasSirens.online') : t('camerasSirens.offline')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={cam.motionDetected ? 'text-amber-300 font-semibold' : ''}>
                          {cam.motionDetected
                            ? t('camerasSirens.motionDetected')
                            : cam.recording
                            ? t('camerasSirens.recActive')
                            : t('camerasSirens.standby')}
                        </span>
                        {/* Expand / Edit / Delete quick buttons */}
                        <div className="pointer-events-auto flex items-center gap-1 ml-2 bg-black/40 backdrop-blur-xs p-1 rounded-md">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedCamera(cam);
                            }}
                            title={cam.name}
                            className="p-1 rounded text-slate-300 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                          {onUpdateCamera && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenEditCamera(cam);
                              }}
                              title={t('camerasSirens.editCamera')}
                              className="p-1 rounded text-slate-300 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteCamera && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteCamera(cam.id);
                              }}
                              title={t('camerasSirens.deleteCamera')}
                              className="p-1 rounded text-rose-300 hover:text-white hover:bg-rose-600 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-white">{cam.name}</div>
                      <div className="text-xs text-slate-300 font-mono">{cam.entityId}</div>
                    </div>
                  </div>
                </div>

                <div className="p-4 flex flex-col gap-3">
                  <div className="text-xs text-slate-500 flex items-center justify-between gap-2">
                    <span className="truncate">{t('camerasSirens.zoneLabel', { zone: cam.zone })}</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 shrink-0">
                      <Video className="w-3.5 h-3.5 text-slate-500" />
                      <span>{t('camerasSirens.recModesTitle')}</span>
                    </span>
                  </div>
                  {cam.motionSensorEntityId && (
                    <div className="text-[11px] text-slate-500 font-mono truncate">
                      {t('camerasSirens.motionSensorShort')} : {cam.motionSensorEntityId}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {recordingModeItems.map(({ key, label }) => {
                      const modes: CameraRecordingModes = cam.recordingModes || {
                        armed_home: false,
                        armed_away: true,
                        armed_night: true,
                        disarmed: false,
                      };
                      const enabled = Boolean(modes[key]);
                      return (
                        <button
                          key={key}
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          disabled={!onUpdateCamera}
                          onClick={() => void handleToggleRecordingMode(cam, key)}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                            enabled
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="truncate font-medium">{label}</span>
                          <span
                            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                              enabled ? 'bg-emerald-500' : 'bg-slate-300'
                            }`}
                          >
                            <span
                              className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                                enabled ? 'translate-x-3.5' : 'translate-x-0.5'
                              }`}
                            />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-medium text-slate-600">
                      {t('camerasSirens.captureModeLabel')}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          ['video', t('camerasSirens.captureVideo'), <Video key="v" className="w-3 h-3 shrink-0" />],
                          ['snapshot', t('camerasSirens.captureSnapshot'), <ImageIcon key="s" className="w-3 h-3 shrink-0" />],
                          ['both', t('camerasSirens.captureBoth'), null],
                        ] as Array<[CameraCaptureMode, string, React.ReactNode]>
                      ).map(([modeVal, modeLabel, icon]) => {
                        const active = (cam.captureMode || 'both') === modeVal;
                        return (
                          <button
                            key={modeVal}
                            type="button"
                            disabled={!onUpdateCamera}
                            onClick={() => void onUpdateCamera?.(cam.id, { captureMode: modeVal })}
                            className={`min-h-[32px] px-2 py-1 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                              active
                                ? 'bg-slate-900 border-slate-900 text-white'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {icon}
                            <span className="truncate">{modeLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1.5">
                    <span className="text-[11px] font-medium text-slate-600 leading-tight">
                      {t('camerasSirens.fallbackRecordLabel')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(cam.fallbackRecordOnZoneAlarm)}
                      disabled={!onUpdateCamera}
                      onClick={() =>
                        void onUpdateCamera?.(cam.id, {
                          fallbackRecordOnZoneAlarm: !cam.fallbackRecordOnZoneAlarm,
                        })
                      }
                      className={`min-h-[28px] px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 disabled:opacity-60 ${
                        cam.fallbackRecordOnZoneAlarm
                          ? 'bg-emerald-600 border-emerald-700 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {cam.fallbackRecordOnZoneAlarm ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {onTestCameraRecording && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <button
                        type="button"
                        disabled={testingCamId === cam.id || Boolean(testingCamId)}
                        onClick={() => void handleTestCameraRecording(cam)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs font-medium hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {testingCamId === cam.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{t('camerasSirens.testingRecording')}</span>
                          </>
                        ) : (
                          <>
                            <Video className="w-3.5 h-3.5" />
                            <span>{t('camerasSirens.testRecording')}</span>
                          </>
                        )}
                      </button>
                      {camTestResults[cam.id] && (
                        <div
                          className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${
                            camTestResults[cam.id].ok
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {camTestResults[cam.id].ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
                          )}
                          <span className="break-words">{camTestResults[cam.id].text}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Sirens Section */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <SettingsCardHeader
          title={t('camerasSirens.sirensTitle')}
          subtitle={t('camerasSirens.sirensSubtitle')}
          icon={<Siren className="w-4 h-4" />}
          actions={
            <div className="flex items-center gap-2">
              {(anySirenActive || system.alarmState === 'triggered') && (
                <button
                  type="button"
                  onClick={() => void onSilenceAllSirens()}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap shadow-xs"
                >
                  <VolumeX className="w-4 h-4" />
                  <span>{t('camerasSirens.silenceAll')}</span>
                </button>
              )}
              {onAddSiren && (
                <button
                  type="button"
                  onClick={handleOpenAddSiren}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('camerasSirens.addSiren')}</span>
                </button>
              )}
            </div>
          }
        />

        {system.sirens.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center mx-auto text-slate-600">
              <Siren className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-800">
                {t('camerasSirens.noSirens')}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('camerasSirens.sirensSubtitle')}
              </p>
            </div>
            {onAddSiren && (
              <button
                type="button"
                onClick={handleOpenAddSiren}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('camerasSirens.addSiren')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {system.sirens.map((siren) => (
              <div
                key={siren.id}
                className={`rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors relative group ${
                  siren.active
                    ? 'bg-red-50 border-red-300'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        siren.active
                          ? 'bg-red-600 text-white'
                          : 'bg-white border border-slate-200 text-slate-700'
                      }`}
                    >
                      <Siren className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">{siren.name}</h3>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono">
                        {siren.entityId} ·{' '}
                        {siren.location === 'interior'
                          ? t('camerasSirens.interior')
                          : t('camerasSirens.exterior')}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-semibold ${
                        siren.active ? 'text-red-700' : 'text-slate-600'
                      }`}
                    >
                      {siren.active ? t('camerasSirens.sirenActive') : t('camerasSirens.sirenStandby')}
                    </span>
                    <div className="flex items-center gap-1">
                      {onUpdateSiren && (
                        <button
                          type="button"
                          onClick={() => handleOpenEditSiren(siren)}
                          title={t('camerasSirens.editSiren')}
                          className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-200/60 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {onDeleteSiren && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteSiren(siren.id)}
                          title={t('camerasSirens.deleteSiren')}
                          className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Duration Setting */}
                <div className="rounded-lg bg-white border border-slate-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span>{t('camerasSirens.durationLabel')}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        aria-label={t('camerasSirens.durationAria', { name: siren.name })}
                        min={5}
                        max={900}
                        step={5}
                        value={siren.durationSec}
                        onChange={(e) => {
                          const nextVal = Math.max(5, Math.min(900, Number(e.target.value) || 5));
                          void onUpdateSirenDuration(siren.id, nextVal);
                        }}
                        className="w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-right tabular-nums text-slate-900"
                      />
                      <span className="text-xs font-mono text-slate-500">
                        {t('camerasSirens.secShort')}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {SIREN_DURATION_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => void onUpdateSirenDuration(siren.id, preset)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors cursor-pointer ${
                          siren.durationSec === preset
                            ? 'bg-slate-900 border-slate-900 text-white font-medium'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {preset >= 60
                          ? `${preset / 60} ${t('camerasSirens.minShort')}`
                          : `${preset} ${t('camerasSirens.secShort')}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/80 text-xs text-slate-600">
                  <div className="flex items-center gap-2 tabular-nums">
                    <span>{t('camerasSirens.powerLabel', { db: siren.volumeDb })}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('camerasSirens.durationSummary', { sec: siren.durationSec })}</span>
                    {siren.battery !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{t('camerasSirens.batteryLabel', { pct: siren.battery })}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`text-xs font-medium ${
                        siren.active ? 'text-red-700' : 'text-slate-600'
                      }`}
                    >
                      {siren.active ? t('camerasSirens.active') : t('camerasSirens.inactive')}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={siren.active}
                      aria-label={siren.active ? t('camerasSirens.active') : t('camerasSirens.inactive')}
                      onClick={() => void onToggleSiren(siren.id)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        siren.active ? 'bg-red-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          siren.active ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal: Camera Add / Edit */}
      {showCameraModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-visible animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 rounded-t-2xl">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingCameraId ? t('camerasSirens.editCamera') : t('camerasSirens.addCamera')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCameraModal(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveCamera} className="p-5 space-y-4">
              {!editingCameraId && selectableAvailableCameras.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('camerasSirens.pickFromHa')}
                  </label>
                  <SearchableSelect
                    value={camEntityId}
                    onChange={(selectedId) => {
                      setCamEntityId(selectedId);
                      const match = selectableAvailableCameras.find((c) => c.entityId === selectedId);
                      if (match) {
                        setCamName(match.name || match.entityId);
                        if (match.room) setCamZone(match.room);
                      }
                    }}
                    placeholder={`-- ${t('camerasSirens.customEntity')} --`}
                    searchPlaceholder={t('common.searchPlaceholder')}
                    emptyText={t('common.noResults')}
                    options={selectableAvailableCameras.map((ent) => ({
                      value: ent.entityId,
                      label: `${ent.name} (${ent.entityId})`,
                    }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.cameraEntity')} *
                </label>
                <input
                  type="text"
                  required
                  placeholder="camera.salon_interieur"
                  value={camEntityId}
                  onChange={(e) => setCamEntityId(e.target.value)}
                  disabled={!!editingCameraId}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.cameraName')} *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Caméra Entrée Principale"
                  value={camName}
                  onChange={(e) => setCamName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.cameraZone')}
                </label>
                <SearchableSelect
                  ariaLabel={t('camerasSirens.cameraZone')}
                  value={camZone}
                  onChange={(val) => setCamZone(val)}
                  searchPlaceholder={t('common.searchPlaceholder')}
                  emptyText={t('common.noResults')}
                  options={zoneOptions}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.cameraMotionSensor')}
                </label>
                <SearchableSelect
                  ariaLabel={t('camerasSirens.cameraMotionSensor')}
                  value={camMotionSensor}
                  onChange={(val) => setCamMotionSensor(val)}
                  placeholder={`-- ${t('camerasSirens.noMotionSensor')} --`}
                  searchPlaceholder={t('common.searchPlaceholder')}
                  emptyText={t('common.noResults')}
                  options={motionSensorOptions}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t('camerasSirens.captureModeLabel')}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['video', t('camerasSirens.captureVideo')],
                      ['snapshot', t('camerasSirens.captureSnapshot')],
                      ['both', t('camerasSirens.captureBoth')],
                    ] as Array<[CameraCaptureMode, string]>
                  ).map(([modeVal, modeLabel]) => {
                    const active = camCaptureMode === modeVal;
                    return (
                      <button
                        key={modeVal}
                        type="button"
                        onClick={() => setCamCaptureMode(modeVal)}
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {modeLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={camFallbackRecord}
                  onChange={(e) => setCamFallbackRecord(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-500"
                />
                <span className="text-[11px] text-slate-700 leading-relaxed">
                  {t('camerasSirens.fallbackRecordDesc')}
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCameraModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingCamera || !camEntityId.trim()}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{savingCamera ? t('common.saving') : t('common.save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Siren Add / Edit */}
      {showSirenModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-visible animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 rounded-t-2xl">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center">
                  <Siren className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingSirenId ? t('camerasSirens.editSiren') : t('camerasSirens.addSiren')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSirenModal(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSiren} className="p-5 space-y-4">
              {!editingSirenId && selectableAvailableSirens.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('camerasSirens.pickFromHa')}
                  </label>
                  <SearchableSelect
                    value={sirenEntityId}
                    onChange={(selectedId) => {
                      setSirenEntityId(selectedId);
                      const match = selectableAvailableSirens.find((s) => s.entityId === selectedId);
                      if (match) {
                        setSirenName(match.name || match.entityId);
                      }
                    }}
                    placeholder={`-- ${t('camerasSirens.customEntity')} --`}
                    searchPlaceholder={t('common.searchPlaceholder')}
                    emptyText={t('common.noResults')}
                    options={selectableAvailableSirens.map((ent) => ({
                      value: ent.entityId,
                      label: `${ent.name} (${ent.entityId})`,
                    }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.sirenEntity')} *
                </label>
                <input
                  type="text"
                  required
                  placeholder="siren.sirene_interieure"
                  value={sirenEntityId}
                  onChange={(e) => setSirenEntityId(e.target.value)}
                  disabled={!!editingSirenId}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.sirenName')} *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Sirène Principale"
                  value={sirenName}
                  onChange={(e) => setSirenName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('camerasSirens.sirenLocation')}
                  </label>
                  <SearchableSelect
                    value={sirenLocation}
                    onChange={(val) => {
                      const loc = val as 'interior' | 'exterior';
                      setSirenLocation(loc);
                      if (!editingSirenId) {
                        setSirenVolume(loc === 'interior' ? 95 : 110);
                      }
                    }}
                    searchPlaceholder={t('common.searchPlaceholder')}
                    emptyText={t('common.noResults')}
                    options={[
                      { value: 'interior', label: t('camerasSirens.interior') },
                      { value: 'exterior', label: t('camerasSirens.exterior') },
                    ]}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('camerasSirens.sirenVolume')}
                  </label>
                  <input
                    type="number"
                    min={70}
                    max={130}
                    step={1}
                    value={sirenVolume}
                    onChange={(e) => setSirenVolume(Number(e.target.value) || 95)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('camerasSirens.sirenDuration')}
                </label>
                <input
                  type="number"
                  min={5}
                  max={900}
                  step={5}
                  value={sirenDuration}
                  onChange={(e) => setSirenDuration(Math.max(5, Math.min(900, Number(e.target.value) || 180)))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowSirenModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingSiren || !sirenEntityId.trim()}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{savingSiren ? t('common.saving') : t('common.save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Flux Vidéo en Direct */}
      {expandedCamera && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
          onClick={() => setExpandedCamera(null)}
        >
          <div
            className="w-full max-w-4xl rounded-2xl bg-slate-950 border border-slate-800 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 text-white">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">{expandedCamera.name}</div>
                <div className="text-[11px] font-mono text-slate-400 truncate">
                  {expandedCamera.entityId}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpandedCamera(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              <CameraLiveFeed camera={expandedCamera} forceStream />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
