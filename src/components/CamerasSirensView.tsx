import React from 'react';
import { Camera, Clock, Eye, Moon, Siren, Video, Volume2, VolumeX } from 'lucide-react';
import type { AlarmSystemState } from '../types/alarm';
import { useI18n } from '../translations';

interface CamerasSirensViewProps {
  system: AlarmSystemState;
  onToggleCamera: (id: string, field: 'recording' | 'nightVision' | 'motionDetected') => Promise<void>;
  onToggleSiren: (id: string) => Promise<void>;
  onUpdateSirenDuration: (id: string, durationSec: number) => Promise<void>;
  onSilenceAllSirens: () => Promise<void>;
}

const SIREN_DURATION_PRESETS = [30, 60, 120, 180, 300] as const;

export const CamerasSirensView: React.FC<CamerasSirensViewProps> = ({
  system,
  onToggleCamera,
  onToggleSiren,
  onUpdateSirenDuration,
  onSilenceAllSirens,
}) => {
  const { t } = useI18n();
  const anySirenActive = system.sirens.some((s) => s.active);

  return (
    <div className="space-y-8">
      {/* Cameras Section */}
      <section className="space-y-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {t('camerasSirens.camerasTitle')}
          </h1>
          <p className="text-xs text-slate-500 mt-1">{t('camerasSirens.camerasSubtitle')}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {system.cameras.map((cam) => (
            <div
              key={cam.id}
              className="rounded-2xl bg-white border border-slate-200 overflow-hidden flex flex-col"
            >
              <div className="relative aspect-video bg-slate-900">
                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500">
                  <Camera className="w-7 h-7 mb-1" />
                  <span className="text-xs">{cam.name}</span>
                </div>
                <img
                  src={cam.snapshotUrl}
                  alt={cam.name}
                  referrerPolicy="no-referrer"
                  className={`relative z-10 w-full h-full object-cover ${
                    cam.nightVision ? 'contrast-105' : ''
                  }`}
                />
                <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/80 via-black/20 to-transparent p-3.5 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-[11px] font-mono text-white">
                    <span>
                      {cam.online ? t('camerasSirens.online') : t('camerasSirens.offline')}
                    </span>
                    <span className={cam.motionDetected ? 'text-amber-300 font-semibold' : ''}>
                      {cam.motionDetected
                        ? t('camerasSirens.motionDetected')
                        : cam.recording
                        ? t('camerasSirens.recActive')
                        : t('camerasSirens.standby')}
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">{cam.name}</div>
                    <div className="text-xs text-slate-300 font-mono">{cam.entityId}</div>
                  </div>
                </div>
              </div>

              <div className="p-4 flex flex-col gap-3">
                <div className="text-xs text-slate-500 flex items-center justify-between">
                  <span>{t('camerasSirens.zoneLabel', { zone: cam.zone })}</span>
                  <span>
                    {t('camerasSirens.nightVisionLabel', {
                      status: cam.nightVision
                        ? t('camerasSirens.autoIr')
                        : t('camerasSirens.disabled'),
                    })}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void onToggleCamera(cam.id, 'recording')}
                    className={`min-h-[42px] px-2.5 py-2 rounded-lg text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      cam.recording
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Video className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {cam.recording ? t('camerasSirens.recOn') : t('camerasSirens.recOff')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onToggleCamera(cam.id, 'nightVision')}
                    className={`min-h-[42px] px-2.5 py-2 rounded-lg text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      cam.nightVision
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {cam.nightVision ? t('camerasSirens.irOn') : t('camerasSirens.irOff')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void onToggleCamera(cam.id, 'motionDetected')}
                    className={`min-h-[42px] px-2.5 py-2 rounded-lg text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      cam.motionDetected
                        ? 'bg-amber-600 border-amber-700 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {cam.motionDetected
                        ? t('camerasSirens.resetMotion')
                        : t('camerasSirens.testMotion')}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Sirens Section */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {t('camerasSirens.sirensTitle')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{t('camerasSirens.sirensSubtitle')}</p>
          </div>
          {anySirenActive && (
            <button
              type="button"
              onClick={() => void onSilenceAllSirens()}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <VolumeX className="w-4 h-4" />
              <span>{t('camerasSirens.silenceAll')}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {system.sirens.map((siren) => (
            <div
              key={siren.id}
              className={`rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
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
                <span
                  className={`text-xs font-semibold ${
                    siren.active ? 'text-red-700' : 'text-slate-600'
                  }`}
                >
                  {siren.active ? t('camerasSirens.sirenActive') : t('camerasSirens.sirenStandby')}
                </span>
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
                  <span aria-hidden="true">·</span>
                  <span>{t('camerasSirens.batteryLabel', { pct: siren.battery })}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void onToggleSiren(siren.id)}
                  className={`min-h-[42px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    siren.active
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  {siren.active ? (
                    <>
                      <VolumeX className="w-4 h-4" />
                      <span>{t('camerasSirens.stopSiren')}</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-4 h-4" />
                      <span>{t('camerasSirens.testSiren')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
