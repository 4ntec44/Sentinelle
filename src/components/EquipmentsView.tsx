import React, { useMemo, useState } from 'react';
import {
  BellRing,
  Camera,
  ChevronDown,
  Clock,
  DoorOpen,
  Droplets,
  Flame,
  Footprints,
  Layers,
  Megaphone,
  Search,
  Volume2,
  Wifi,
  WifiOff,
  Wind,
  Wrench,
} from 'lucide-react';
import type {
  AlarmSensor,
  AlarmSystemState,
  SensorCategory,
  TechnicalSubtype,
} from '../types/alarm';
import { useI18n } from '../translations';

interface EquipmentsViewProps {
  system: AlarmSystemState;
}

type EquipmentGroupKey =
  | 'all'
  | 'opening'
  | 'motion'
  | 'tamper'
  | 'technical'
  | 'cameras'
  | 'sirens'
  | 'speakers';

function sensorCategoryIcon(category: SensorCategory, subtype?: TechnicalSubtype) {
  if (category === 'opening') return <DoorOpen className="w-4 h-4 text-slate-700" />;
  if (category === 'motion') return <Footprints className="w-4 h-4 text-slate-700" />;
  if (category === 'tamper') return <Wrench className="w-4 h-4 text-amber-600" />;
  if (subtype === 'flood') return <Droplets className="w-4 h-4 text-sky-600" />;
  if (subtype === 'gas' || subtype === 'no_co') return <Wind className="w-4 h-4 text-amber-600" />;
  return <Flame className="w-4 h-4 text-red-600" />;
}

const DEFAULT_COLLAPSED_GROUPS: Record<string, boolean> = {
  opening: true,
  motion: true,
  tamper: true,
  technical: true,
  cameras: true,
  sirens: true,
  speakers: true,
};

export const EquipmentsView: React.FC<EquipmentsViewProps> = ({ system }) => {
  const { t, formatDateTime } = useI18n();
  const [groupFilter, setGroupFilter] = useState<EquipmentGroupKey>('all');
  const [query, setQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(
    DEFAULT_COLLAPSED_GROUPS
  );

  const toggleGroupCollapse = (key: string) => {
    if (effectiveFilter !== 'all') return;
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const q = query.trim().toLowerCase();

  const matchesQuery = (...fields: Array<string | undefined>) => {
    if (!q) return true;
    return fields.some((f) => f?.toLowerCase().includes(q));
  };

  const VALID_TECH_SUBTYPES = new Set<string>(['smoke', 'no_co', 'gas', 'flood']);
  const techSubtypeLabel = (subtype?: string) => {
    if (!subtype || !VALID_TECH_SUBTYPES.has(subtype)) return null;
    return t(`equipments.techSubtypes.${subtype}`);
  };
  const cleanRoomLabel = (room?: string) => {
    const trimmed = (room || '').trim();
    if (!trimmed || trimmed.toLowerCase() === 'home assistant') return null;
    return trimmed;
  };

  const rawCounts = useMemo(() => {
    const byCat = (cat: SensorCategory) => system.sensors.filter((s) => s.category === cat).length;
    return {
      opening: byCat('opening'),
      motion: byCat('motion'),
      tamper: byCat('tamper'),
      technical: byCat('technical'),
      cameras: system.cameras.length,
      sirens: system.sirens.length,
      speakers: system.speakers.length,
    };
  }, [system.sensors, system.cameras.length, system.sirens.length, system.speakers.length]);

  const availableFilters = useMemo(() => {
    const defs: Array<{ key: EquipmentGroupKey; label: string; count: number }> = [
      { key: 'opening', label: t('equipments.filters.opening'), count: rawCounts.opening },
      { key: 'motion', label: t('equipments.filters.motion'), count: rawCounts.motion },
      { key: 'tamper', label: t('equipments.filters.tamper'), count: rawCounts.tamper },
      { key: 'technical', label: t('equipments.filters.technical'), count: rawCounts.technical },
      { key: 'cameras', label: t('equipments.filters.cameras'), count: rawCounts.cameras },
      { key: 'sirens', label: t('equipments.filters.sirens'), count: rawCounts.sirens },
      { key: 'speakers', label: t('equipments.filters.speakers'), count: rawCounts.speakers },
    ];
    return [
      { key: 'all' as const, label: t('equipments.filters.all') },
      ...defs.filter((d) => d.count > 0).map(({ key, label }) => ({ key, label })),
    ];
  }, [rawCounts, t]);

  const effectiveFilter = useMemo<EquipmentGroupKey>(() => {
    if (groupFilter === 'all') return 'all';
    return availableFilters.some((f) => f.key === groupFilter) ? groupFilter : 'all';
  }, [groupFilter, availableFilters]);

  const sensorGroups = useMemo(() => {
    const byCat = (cat: SensorCategory) =>
      system.sensors.filter(
        (s) =>
          s.category === cat &&
          matchesQuery(
            s.name,
            s.room,
            s.entityId,
            s.category === 'technical' && s.technicalSubtype
              ? techSubtypeLabel(s.technicalSubtype) || undefined
              : undefined
          )
      );

    return {
      opening: byCat('opening'),
      motion: byCat('motion'),
      tamper: byCat('tamper'),
      technical: byCat('technical'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [system.sensors, q, t]);

  const filteredCameras = useMemo(
    () => system.cameras.filter((c) => matchesQuery(c.name, c.zone, c.entityId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [system.cameras, q]
  );

  const filteredSirens = useMemo(
    () =>
      system.sirens.filter((s) =>
        matchesQuery(
          s.name,
          s.entityId,
          s.location === 'interior' ? t('equipments.interior') : t('equipments.exterior')
        )
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [system.sirens, q, t]
  );

  const filteredSpeakers = useMemo(
    () =>
      system.speakers.filter((sp) =>
        matchesQuery(
          sp.name,
          sp.room,
          sp.entityId,
          sp.platform === 'google_home' ? 'Google Home' : 'Alexa'
        )
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [system.speakers, q]
  );

  const totalEquipments =
    system.sensors.length +
    system.cameras.length +
    system.sirens.length +
    system.speakers.length;

  const activeGroupKeys = useMemo(() => {
    const list: string[] = [];
    if (sensorGroups.opening.length > 0) list.push('opening');
    if (sensorGroups.motion.length > 0) list.push('motion');
    if (sensorGroups.tamper.length > 0) list.push('tamper');
    if (sensorGroups.technical.length > 0) list.push('technical');
    if (filteredCameras.length > 0) list.push('cameras');
    if (filteredSirens.length > 0) list.push('sirens');
    if (filteredSpeakers.length > 0) list.push('speakers');
    return list;
  }, [sensorGroups, filteredCameras.length, filteredSirens.length, filteredSpeakers.length]);

  const allCollapsed =
    activeGroupKeys.length > 0 && activeGroupKeys.every((k) => !!collapsedGroups[k]);

  const toggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedGroups({});
    } else {
      const next: Record<string, boolean> = {};
      for (const k of activeGroupKeys) next[k] = true;
      setCollapsedGroups(next);
    }
  };

  const renderGroupHeader = (
    groupKey: string,
    title: string,
    subtitle: string,
    icon: React.ReactNode,
    count: number,
    accentClass: string
  ) => {
    const isCollapsible = effectiveFilter === 'all';
    const isCollapsed = isCollapsible && !!collapsedGroups[groupKey];

    return (
      <div
        onClick={isCollapsible ? () => toggleGroupCollapse(groupKey) : undefined}
        className={`bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 border-l-4 ${accentClass} ${
          isCollapsible ? 'cursor-pointer hover:bg-slate-800 transition-colors select-none' : ''
        }`}
        title={isCollapsible ? t('equipments.clickToToggle') : undefined}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-white/10 border border-white/15 flex items-center justify-center shrink-0 text-white">
            {icon}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm md:text-base font-bold tracking-wide uppercase text-white truncate">
              {title}
            </h2>
            <p className="text-xs text-slate-300 truncate">{subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="px-2.5 py-1 rounded-md bg-white/12 border border-white/15 text-xs font-mono font-semibold text-white tabular-nums">
            {count > 1
              ? t('equipments.equipmentCountMany', { count })
              : t('equipments.equipmentCountOne', { count })}
          </span>
          {isCollapsible && (
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                isCollapsed ? '-rotate-90' : 'rotate-0'
              }`}
            />
          )}
        </div>
      </div>
    );
  };

  const renderSensorSection = (
    key: SensorCategory,
    title: string,
    subtitle: string,
    icon: React.ReactNode,
    accentClass: string,
    items: AlarmSensor[]
  ) => {
    if (effectiveFilter !== 'all' && effectiveFilter !== key) return null;
    if (items.length === 0) return null;
    const isCollapsed = effectiveFilter === 'all' && !!collapsedGroups[key];

    return (
      <section
        key={key}
        className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs"
      >
        {renderGroupHeader(key, title, subtitle, icon, items.length, accentClass)}

        {!isCollapsed && (
          <div className="divide-y divide-slate-100 px-5">
            {items.map((sensor) => {
              const isOnline = sensor.online !== false;
              return (
                <div
                  key={sensor.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                      {sensorCategoryIcon(sensor.category, sensor.technicalSubtype)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-slate-900">{sensor.name}</span>
                        {cleanRoomLabel(sensor.room) && (
                          <span className="text-xs font-medium text-slate-600">
                            · {cleanRoomLabel(sensor.room)}
                          </span>
                        )}
                        {sensor.category === 'technical' && techSubtypeLabel(sensor.technicalSubtype) && (
                          <span className="text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded">
                            {techSubtypeLabel(sensor.technicalSubtype)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono">{sensor.entityId}</span>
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
                              {t('equipments.battery', { pct: sensor.battery })}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {t('equipments.lastPolled')}{' '}
                          <span className="font-mono text-slate-700 tabular-nums">
                            {sensor.lastPolledAt || sensor.lastChanged
                              ? formatDateTime(sensor.lastPolledAt || sensor.lastChanged)
                              : t('equipments.unknown')}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                    <span
                      className={`text-xs font-medium px-2.5 py-1 rounded-md border ${
                        sensor.tampered
                          ? 'bg-amber-100 border-amber-300 text-amber-900'
                          : sensor.triggered
                          ? 'bg-rose-50 border-rose-200 text-rose-700'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}
                    >
                      {sensor.tampered
                        ? t('equipments.tamperAlert')
                        : sensor.triggered
                        ? t('equipments.triggered')
                        : t('equipments.normal')}
                    </span>
                    {sensor.bypassed && (
                      <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-700">
                        {t('equipments.bypassed')}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md border ${
                        isOnline
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-300 text-red-800'
                      }`}
                    >
                      {isOnline ? (
                        <>
                          <Wifi className="w-3.5 h-3.5" />
                          <span>{t('equipments.accessible')}</span>
                        </>
                      ) : (
                        <>
                          <WifiOff className="w-3.5 h-3.5" />
                          <span>{t('equipments.inaccessible')}</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  const showOpening =
    (effectiveFilter === 'all' || effectiveFilter === 'opening') &&
    sensorGroups.opening.length > 0;
  const showMotion =
    (effectiveFilter === 'all' || effectiveFilter === 'motion') &&
    sensorGroups.motion.length > 0;
  const showTamper =
    (effectiveFilter === 'all' || effectiveFilter === 'tamper') &&
    sensorGroups.tamper.length > 0;
  const showTechnical =
    (effectiveFilter === 'all' || effectiveFilter === 'technical') &&
    sensorGroups.technical.length > 0;
  const showCameras =
    (effectiveFilter === 'all' || effectiveFilter === 'cameras') && filteredCameras.length > 0;
  const showSirens =
    (effectiveFilter === 'all' || effectiveFilter === 'sirens') && filteredSirens.length > 0;
  const showSpeakers =
    (effectiveFilter === 'all' || effectiveFilter === 'speakers') &&
    filteredSpeakers.length > 0;

  const visibleAny =
    showOpening ||
    showMotion ||
    showTamper ||
    showTechnical ||
    showCameras ||
    showSirens ||
    showSpeakers;

  return (
    <div className="space-y-6">
      {/* Header & Type Filters */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Layers className="w-5 h-5 text-slate-800 mt-0.5 shrink-0" />
            <div>
              <h1 className="text-xl font-semibold text-slate-900">
                {t('equipments.title')}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('equipments.subtitle', { count: totalEquipments })}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100">
            {availableFilters.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setGroupFilter(f.key)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  effectiveFilter === f.key
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
            {effectiveFilter === 'all' && activeGroupKeys.length > 0 && (
              <button
                type="button"
                onClick={toggleCollapseAll}
                className="ml-1 sm:ml-2 min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    allCollapsed ? '-rotate-90' : 'rotate-0'
                  }`}
                />
                <span>{allCollapsed ? t('equipments.expandAll') : t('equipments.collapseAll')}</span>
              </button>
            )}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('equipments.searchPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
            />
          </div>
        </div>
      </section>

      {/* Equipment Sections Grouped by Type */}
      {!visibleAny ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
          {t('equipments.empty')}
        </div>
      ) : (
        <div className="space-y-5">
          {renderSensorSection(
            'opening',
            t('equipments.groups.openingTitle'),
            t('equipments.groups.openingSub'),
            <DoorOpen className="w-4 h-4" />,
            'border-l-emerald-400',
            sensorGroups.opening
          )}

          {renderSensorSection(
            'motion',
            t('equipments.groups.motionTitle'),
            t('equipments.groups.motionSub'),
            <Footprints className="w-4 h-4" />,
            'border-l-sky-400',
            sensorGroups.motion
          )}

          {renderSensorSection(
            'tamper',
            t('equipments.groups.tamperTitle'),
            t('equipments.groups.tamperSub'),
            <Wrench className="w-4 h-4" />,
            'border-l-amber-400',
            sensorGroups.tamper
          )}

          {renderSensorSection(
            'technical',
            t('equipments.groups.technicalTitle'),
            t('equipments.groups.technicalSub'),
            <Flame className="w-4 h-4" />,
            'border-l-red-400',
            sensorGroups.technical
          )}

          {/* Caméras connectées */}
          {showCameras && (
            <section className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs">
              {renderGroupHeader(
                'cameras',
                t('equipments.groups.camerasTitle'),
                t('equipments.groups.camerasSub'),
                <Camera className="w-4 h-4" />,
                filteredCameras.length,
                'border-l-indigo-400'
              )}

              {!(effectiveFilter === 'all' && collapsedGroups['cameras']) && (
                <div className="divide-y divide-slate-100 px-5">
                  {filteredCameras.map((cam) => (
                    <div
                      key={cam.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                          <Camera className="w-4 h-4 text-slate-700" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-slate-900">{cam.name}</span>
                            <span className="text-xs font-medium text-slate-600">· {cam.zone}</span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono">{cam.entityId}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {cam.nightVision
                                ? t('equipments.nightVisionOn')
                                : t('equipments.nightVisionOff')}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-1.5 tabular-nums">
                            <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>
                              {t('equipments.lastMotion')}{' '}
                              <span className="font-mono text-slate-700">
                                {formatDateTime(cam.lastMotionAt)}
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                        <span
                          className={`text-xs font-medium px-2.5 py-1 rounded-md border ${
                            cam.motionDetected
                              ? 'bg-red-50 border-red-200 text-red-700'
                              : cam.recording
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          {cam.motionDetected
                            ? t('equipments.motionDetected')
                            : cam.recording
                            ? t('equipments.recording')
                            : t('equipments.standby')}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md border ${
                            cam.online
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-red-50 border-red-300 text-red-800'
                          }`}
                        >
                          {cam.online ? (
                            <>
                              <Wifi className="w-3.5 h-3.5" />
                              <span>{t('equipments.accessible')}</span>
                            </>
                          ) : (
                            <>
                              <WifiOff className="w-3.5 h-3.5" />
                              <span>{t('equipments.inaccessible')}</span>
                            </>
                          )}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Sirènes intérieure & extérieure */}
          {showSirens && (
            <section className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs">
              {renderGroupHeader(
                'sirens',
                t('equipments.groups.sirensTitle'),
                t('equipments.groups.sirensSub'),
                <BellRing className="w-4 h-4" />,
                filteredSirens.length,
                'border-l-rose-400'
              )}

              {!(effectiveFilter === 'all' && collapsedGroups['sirens']) && (
                <div className="divide-y divide-slate-100 px-5">
                  {filteredSirens.map((siren) => (
                    <div
                      key={siren.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                          <BellRing className="w-4 h-4 text-slate-700" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-slate-900">{siren.name}</span>
                            <span className="text-xs font-medium text-slate-600">
                              ·{' '}
                              {siren.location === 'interior'
                                ? t('equipments.interior')
                                : t('equipments.exterior')}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono">{siren.entityId}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{siren.volumeDb} dB</span>
                            {siren.battery !== null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {t('equipments.battery', { pct: siren.battery })}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>
                              {siren.tamperOk ? t('equipments.tamperOk') : t('equipments.tamperAlert')}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                        <span
                          className={`text-xs font-medium px-2.5 py-1 rounded-md border ${
                            siren.active
                              ? 'bg-red-600 border-red-700 text-white'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          }`}
                        >
                          {siren.active ? t('equipments.sirenActive') : t('equipments.standby')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Enceintes & Diffuseurs TTS */}
          {showSpeakers && (
            <section className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs">
              {renderGroupHeader(
                'speakers',
                t('equipments.groups.speakersTitle'),
                t('equipments.groups.speakersSub'),
                <Megaphone className="w-4 h-4" />,
                filteredSpeakers.length,
                'border-l-violet-400'
              )}

              {!(effectiveFilter === 'all' && collapsedGroups['speakers']) && (
                <div className="divide-y divide-slate-100 px-5">
                {filteredSpeakers.map((sp) => (
                  <div
                    key={sp.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                        <Volume2 className="w-4 h-4 text-slate-700" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-slate-900">{sp.name}</span>
                          <span className="text-xs font-medium text-slate-600">· {sp.room}</span>
                          <span className="text-[11px] font-medium text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                            {sp.platform === 'google_home' ? 'Google Home' : 'Alexa'}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono">{sp.entityId}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {t('equipments.volumePct', { pct: sp.volume })}
                          </span>
                        </div>
                        {sp.lastSpokenAt && (
                          <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-1.5 tabular-nums">
                            <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>
                              {t('equipments.lastAnnouncement')}{' '}
                              <span className="font-mono text-slate-700">
                                {formatDateTime(sp.lastSpokenAt)}
                              </span>
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                      <span
                        className={`text-xs font-medium px-2.5 py-1 rounded-md border ${
                          sp.enabled
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-slate-100 border-slate-200 text-slate-600'
                        }`}
                      >
                        {sp.enabled ? t('equipments.enabled') : t('equipments.disabled')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        </div>
      )}
    </div>
  );
};
