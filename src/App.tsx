import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  LayoutDashboard,
  Menu,
  ScrollText,
  Server,
  ShieldAlert,
  Sliders,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  AlarmEvent,
  AlarmSensor,
  AlarmSystemState,
  ArmMode,
  ArmModeConfig,
  DuressConfig,
  LanguageCode,
  LogicsConfig,
  MqttConfig,
  PinUser,
  SensorCategory,
  SensorModeBehavior,
  StorageConfig,
  TtsRule,
  ZonesAndPersonsConfig,
} from './types/alarm';
import { usePushAlerts } from './hooks/usePushAlerts';
import { useI18n } from './translations';
import { useHaBridge } from './services/haBridge';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { DashboardView } from './components/DashboardView';
import { EquipmentsView } from './components/EquipmentsView';
import { JournalView } from './components/JournalView';
import { MediasView } from './components/MediasView';
import { SettingsView, type SettingsSection } from './components/SettingsView';
import { HomeAssistantView } from './components/HomeAssistantView';

type TabKey = 'dashboard' | 'equipments' | 'journal' | 'medias' | 'settings' | 'ha';

export default function App() {
  const [system, setSystem] = useState<AlarmSystemState | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('modes');
  const [sensorCategoryNav, setSensorCategoryNav] = useState<{
    category: SensorCategory;
    seq: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [keypadError, setKeypadError] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const { languageMeta, setLanguage, t } = useI18n();
  const haBridge = useHaBridge();
  const lastServerLangRef = useRef<LanguageCode | undefined>(undefined);
  const pushEnabledRef = useRef<boolean>(true);

  useEffect(() => {
    pushEnabledRef.current = system?.pushMobileEnabled !== false;
  }, [system?.pushMobileEnabled]);

  const isNonAdminUser = Boolean(haBridge?.isHaEmbedded && system?.isAdmin === false);

  const navItems = useMemo<Array<{ key: TabKey; label: string; shortLabel: string }>>(() => {
    const all: Array<{ key: TabKey; label: string; shortLabel: string }> = [
      { key: 'dashboard', label: t('nav.dashboard'), shortLabel: t('nav.dashboardShort') },
      { key: 'equipments', label: t('nav.equipments'), shortLabel: t('nav.equipmentsShort') },
      { key: 'journal', label: t('nav.journal'), shortLabel: t('nav.journalShort') },
      { key: 'medias', label: t('nav.medias'), shortLabel: t('nav.mediasShort') },
      { key: 'settings', label: t('nav.settings'), shortLabel: t('nav.settingsShort') },
      { key: 'ha', label: t('nav.ha'), shortLabel: t('nav.haShort') },
    ];
    return isNonAdminUser ? all.filter((item) => item.key === 'dashboard') : all;
  }, [isNonAdminUser, t]);

  useEffect(() => {
    if (isNonAdminUser && activeTab !== 'dashboard') {
      setActiveTab('dashboard');
    }
  }, [isNonAdminUser, activeTab]);

  const {
    permission,
    audioEnabled,
    setAudioEnabled,
    pushBanner,
    dismissBanner,
    requestPushPermission,
    notifyPush,
    speakFr,
  } = usePushAlerts();

  const speechLangRef = useRef(languageMeta.speechLang);
  useEffect(() => {
    speechLangRef.current = languageMeta.speechLang;
  }, [languageMeta.speechLang]);

  const fetchState = useCallback(async () => {
    if (haBridge?.isHaEmbedded) {
      const next = await haBridge.fetchState();
      if (next) setSystem(next);
      return;
    }
    const resp = await fetch('/api/state');
    if (resp.ok) {
      const data = (await resp.json()) as AlarmSystemState;
      setSystem(data);
    }
  }, [haBridge]);

  useEffect(() => {
    if (system?.language && system.language !== lastServerLangRef.current) {
      lastServerLangRef.current = system.language;
      try {
        const stored = localStorage.getItem('sentinelle_language');
        if (!stored) {
          setLanguage(system.language);
        }
      } catch {
        setLanguage(system.language);
      }
    }
  }, [system?.language, setLanguage]);

  useEffect(() => {
    void fetchState();

    if (haBridge?.isHaEmbedded) {
      return haBridge.subscribeUpdates((next) => {
        setSystem(next);
      });
    }

    const sse = new EventSource('/api/events/stream');
    sse.addEventListener('state_update', (e) => {
      try {
        const next = JSON.parse((e as MessageEvent).data) as AlarmSystemState;
        setSystem(next);
      } catch {
        // Ignore parse error
      }
    });

    sse.addEventListener('push_notification', (e) => {
      try {
        if (!pushEnabledRef.current) return;
        const evt = JSON.parse((e as MessageEvent).data) as AlarmEvent;
        void notifyPush(evt);
      } catch {
        // Ignore parse error
      }
    });

    sse.addEventListener('tts_announce', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as { message?: string };
        if (data.message) {
          speakFr(data.message, speechLangRef.current);
        }
      } catch {
        // Ignore parse error
      }
    });

    return () => {
      sse.close();
    };
  }, [fetchState, haBridge, notifyPush, speakFr]);

  const apiCall = useCallback(
    async (url: string, body?: unknown, method = 'POST') => {
      setToastError(null);
      if (haBridge?.isHaEmbedded) {
        const data = await haBridge.callApi(url, body, method);
        if (data.state) {
          setSystem(data.state);
        }
        return data;
      }
      const resp = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = (await resp.json()) as { error?: string; state?: AlarmSystemState };
      if (!resp.ok) {
        throw new Error(data.error || t('nav.serverError'));
      }
      if (data.state) {
        setSystem(data.state);
      }
      return data;
    },
    [haBridge, t]
  );

  const handlePinAction = async (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => {
    setBusy(true);
    setKeypadError(null);
    try {
      await apiCall('/api/alarm/pin-action', { action, pin, mode });
    } catch (err) {
      setKeypadError(err instanceof Error ? err.message : t('nav.invalidPin'));
    } finally {
      setBusy(false);
    }
  };

  const handleRfidScan = async (
    uid: string,
    targetMode?: ArmMode,
    action?: 'arm' | 'disarm'
  ) => {
    setBusy(true);
    setKeypadError(null);
    try {
      await apiCall('/api/alarm/rfid-scan', { uid, targetMode, action });
    } catch (err) {
      setKeypadError(err instanceof Error ? err.message : t('nav.rfidDenied'));
    } finally {
      setBusy(false);
    }
  };

  const wrapAction = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : t('nav.actionImpossible'));
    }
  };

  const handleSelectLanguage = useCallback(
    async (nextLang: LanguageCode) => {
      setLanguage(nextLang);
      lastServerLangRef.current = nextLang;
      await wrapAction(() => apiCall('/api/interface/language', { language: nextLang }));
    },
    [apiCall, setLanguage]
  );

  const handleNavigateTab = useCallback(
    (tab: TabKey, section?: SettingsSection, sensorCategory?: SensorCategory) => {
      if (isNonAdminUser && tab !== 'dashboard') {
        setActiveTab('dashboard');
        return;
      }
      if (tab === 'settings') {
        setSettingsSection(section ?? 'modes');
        if (sensorCategory) {
          setSensorCategoryNav((prev) => ({
            category: sensorCategory,
            seq: (prev?.seq ?? 0) + 1,
          }));
        } else {
          setSensorCategoryNav(null);
        }
      }
      setActiveTab(tab);
    },
    [isNonAdminUser]
  );

  const renderMobileIcon = (key: TabKey) => {
    switch (key) {
      case 'dashboard':
        return <LayoutDashboard className="w-5 h-5" />;
      case 'equipments':
        return <SlidersHorizontal className="w-5 h-5" />;
      case 'journal':
        return <ScrollText className="w-5 h-5" />;
      case 'medias':
        return <Film className="w-5 h-5" />;
      case 'settings':
        return <Sliders className="w-5 h-5" />;
      case 'ha':
        return <Server className="w-5 h-5" />;
    }
  };

  const isHaCard = Boolean(haBridge?.isHaEmbedded && haBridge.mode === 'card');
  const isHaPanel = Boolean(haBridge?.isHaEmbedded && haBridge.mode === 'panel');
  const forceCompactNav = isHaPanel && haBridge?.narrow === true;
  const mobileNavColsClass =
    navItems.length <= 2
      ? 'grid-cols-2'
      : navItems.length === 3
      ? 'grid-cols-3'
      : navItems.length === 4
      ? 'grid-cols-4'
      : navItems.length === 5
      ? 'grid-cols-5'
      : 'grid-cols-6';

  return (
    <div
      className={`${
        isHaCard
          ? 'bg-slate-50 text-slate-900 flex flex-col rounded-2xl border border-slate-200 overflow-hidden'
          : 'min-h-[100dvh] bg-slate-50 text-slate-900 flex flex-col'
      }`}
    >
      {/* Top Bar Contract: Brand — Nav Links — 1 Primary Action */}
      <div className={isHaCard ? 'relative' : 'sticky top-0 z-30'}>
        <header className="h-13 md:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 md:px-8 flex items-center justify-between gap-4 md:gap-8">
          <div className="flex items-center gap-2 shrink-0">
            {isHaPanel && haBridge?.toggleMenu && (
              <button
                type="button"
                onClick={() => haBridge.toggleMenu?.()}
                aria-label={t('nav.openMenu')}
                title={t('nav.openMenu')}
                className={`-ml-2 p-2 rounded-lg text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer shrink-0 items-center justify-center ${
                  haBridge.narrow === true
                    ? 'inline-flex'
                    : haBridge.narrow === false
                    ? 'hidden'
                    : 'inline-flex lg:hidden'
                }`}
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleNavigateTab('dashboard')}
              className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sentinelle
            </button>
          </div>

          <nav
            aria-label={t('nav.ariaMain')}
            className={`${
              isHaCard
                ? 'flex overflow-x-auto'
                : forceCompactNav
                ? 'hidden'
                : 'hidden md:flex'
            } items-center gap-4 md:gap-6 text-xs md:text-sm font-medium text-slate-600`}
          >
            {navItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavigateTab(item.key)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                  activeTab === item.key
                    ? 'text-slate-900 underline underline-offset-8 decoration-2 decoration-slate-900'
                    : 'hover:text-slate-900'
                }`}
              >
                {isHaCard ? item.shortLabel : item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {!haBridge?.isHaEmbedded && <PWAInstallButton />}
          </div>
        </header>

        {/* Mobile / Home Assistant Companion Navigation Strip (sticky under header, immune to fixed/safe-area clipping) */}
        {!isHaCard && navItems.length > 1 && (
          <nav
            aria-label={t('nav.ariaMobile')}
            className={`${forceCompactNav ? 'grid' : 'grid md:hidden'} ${mobileNavColsClass} w-full bg-white/95 backdrop-blur-md border-b border-slate-200`}
          >
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleNavigateTab(item.key)}
                  aria-current={active ? 'page' : undefined}
                  title={item.label}
                  className={`min-w-0 min-h-[48px] px-0.5 py-1.5 flex flex-col items-center justify-center gap-0.5 border-b-2 cursor-pointer transition-colors ${
                    active
                      ? 'border-slate-900 bg-slate-50 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-900 hover:bg-slate-50/60'
                  }`}
                >
                  {renderMobileIcon(item.key)}
                  <span className="max-w-full truncate text-[10px] leading-tight tracking-tight">
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Real-time Push Banner */}
        {pushBanner && (
          <div role="status" className="px-4 md:px-8 pt-3">
            <div
              className={`w-full rounded-xl border px-4 py-3 flex items-start justify-between gap-4 shadow-sm ${
                pushBanner.severity === 'critical'
                  ? 'bg-red-600 border-red-700 text-white'
                  : pushBanner.severity === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-slate-900 border-slate-800 text-white'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{pushBanner.title}</div>
                  <div className="text-xs opacity-90 mt-0.5">{pushBanner.detail}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={dismissBanner}
                aria-label={t('nav.dismissNotification')}
                className="p-1.5 rounded-lg hover:bg-black/10 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Action Error Toast */}
      {toastError && (
        <div className="w-full px-4 md:px-8 pt-3">
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-900 flex items-center justify-between gap-3"
          >
            <span>{toastError}</span>
            <button
              type="button"
              onClick={() => setToastError(null)}
              className="p-1 text-red-700 hover:text-red-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="flex-1 w-full px-4 md:px-8 py-5 md:py-6 pb-10">
        {!system ? (
          haBridge?.isHaEmbedded && haBridge.haError ? (
            <div className="max-w-xl mx-auto mt-8 rounded-2xl border border-amber-200 bg-white p-6 shadow-sm space-y-3">
              <div className="flex items-center gap-2.5 text-amber-800 font-semibold">
                <ShieldAlert className="w-5 h-5 shrink-0" />
                <span>Sentinelle — En attente de Home Assistant</span>
              </div>
              <p className="text-sm text-slate-600">
                {haBridge.haError}. Vérifiez que l’intégration <strong>Sentinelle</strong> est bien ajoutée dans{' '}
                <em>Paramètres → Appareils et services</em> et que Home Assistant a terminé son démarrage.
              </p>
              <button
                type="button"
                onClick={() => void fetchState()}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
              >
                Réessayer la connexion
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
              <div className="lg:col-span-7 space-y-4">
                <div className="h-44 rounded-2xl bg-slate-200" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="h-24 rounded-xl bg-slate-200" />
                  <div className="h-24 rounded-xl bg-slate-200" />
                  <div className="h-24 rounded-xl bg-slate-200" />
                  <div className="h-24 rounded-xl bg-slate-200" />
                </div>
              </div>
              <div className="lg:col-span-5 h-96 rounded-2xl bg-slate-200" />
            </div>
          )
        ) : (
          <>
            {activeTab === 'dashboard' && (
              <DashboardView
                system={system}
                audioEnabled={audioEnabled}
                onToggleAudio={() => setAudioEnabled((prev) => !prev)}
                pushPermission={permission}
                onRequestPush={() => void requestPushPermission()}
                onTogglePushMobile={(enabled) =>
                  wrapAction(() => apiCall('/api/push/config', { pushMobileEnabled: enabled }))
                }
                onPinAction={handlePinAction}
                onRfidScan={handleRfidScan}
                onSilenceSirens={() => wrapAction(() => apiCall('/api/sirens/silence-all', {}))}
                onPanic={() => wrapAction(() => apiCall('/api/alarm/panic', {}))}
                onTriggerSensor={(id, active) =>
                  wrapAction(() => apiCall(`/api/sensors/${id}/trigger`, { active }))
                }
                onArmZone={async (zoneId, mode, auth) => {
                  try {
                    await apiCall(`/api/zones/${encodeURIComponent(zoneId)}/arm`, {
                      mode,
                      ...(auth?.code ? { code: auth.code } : {}),
                      ...(auth?.rfidUid ? { rfidUid: auth.rfidUid } : {}),
                    });
                    return { ok: true };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('nav.actionImpossible'),
                    };
                  }
                }}
                onDisarmZone={async (zoneId, auth) => {
                  try {
                    await apiCall(`/api/zones/${encodeURIComponent(zoneId)}/disarm`, {
                      ...(auth?.code ? { code: auth.code } : {}),
                      ...(auth?.rfidUid ? { rfidUid: auth.rfidUid } : {}),
                    });
                    return { ok: true };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('nav.actionImpossible'),
                    };
                  }
                }}
                onNavigateTab={handleNavigateTab}
                busy={busy}
                keypadError={keypadError}
              />
            )}

            {activeTab === 'equipments' && <EquipmentsView system={system} />}

            {activeTab === 'journal' && (
              <JournalView
                events={system.events}
                diagnosticEvents={system.diagnosticEvents || []}
                pendingQueueCount={system.pendingQueueCount || 0}
                lastSelftest={system.lastSelftest || null}
                onClearEvents={() => wrapAction(() => apiCall('/api/events/clear', {}))}
                onClearDiagnostics={() => wrapAction(() => apiCall('/api/diagnostics/clear', {}))}
                onFlushNetworkQueue={async () => {
                  await wrapAction(() => apiCall('/api/network-queue/flush', {}));
                }}
                onRunSelftest={async () => {
                  await wrapAction(() => apiCall('/api/selftest', { notify: true }));
                }}
                onExportSecurityJournal={async () => {
                  await wrapAction(() => apiCall('/api/journal/export', {}));
                }}
              />
            )}

            {activeTab === 'medias' && <MediasView system={system} />}

            {activeTab === 'settings' && (
              <SettingsView
                system={system}
                initialSection={settingsSection}
                initialSensorCategory={sensorCategoryNav}
                audioEnabled={audioEnabled}
                onToggleAudio={() => setAudioEnabled((prev) => !prev)}
                pushPermission={permission}
                onRequestPush={requestPushPermission}
                onTogglePushMobile={(enabled) =>
                  wrapAction(() => apiCall('/api/push/config', { pushMobileEnabled: enabled }))
                }
                onUpdateNotifyServices={(notifyServices) =>
                  wrapAction(() => apiCall('/api/push/config', { notifyServices }))
                }
                onUpdatePushConfig={(patch) =>
                  wrapAction(() => apiCall('/api/push/config', patch))
                }
                onTestPush={async () => {
                  const res = (await apiCall('/api/push/test', {})) as { message?: string };
                  return res?.message;
                }}
                onUpdateDelays={(exitDelaySec, entryDelaySec) =>
                  wrapAction(() =>
                    apiCall('/api/alarm/delays', { exitDelaySec, entryDelaySec })
                  )
                }
                onUpdateModeConfig={(mode: ArmMode, patch: Partial<ArmModeConfig>) =>
                  wrapAction(() => apiCall(`/api/modes/${mode}`, patch))
                }
                onApplyCategoryRule={(
                  mode: ArmMode,
                  category: SensorCategory,
                  behavior: SensorModeBehavior
                ) =>
                  wrapAction(() =>
                    apiCall(`/api/modes/${mode}/apply-category`, { category, behavior })
                  )
                }
                onTriggerSensor={(id, active) =>
                  wrapAction(() => apiCall(`/api/sensors/${id}/trigger`, { active }))
                }
                onBypassSensor={(id) =>
                  wrapAction(() => apiCall(`/api/sensors/${id}/bypass`, {}))
                }
                onAddSensor={(payload: Partial<AlarmSensor>) =>
                  wrapAction(() => apiCall('/api/sensors', payload))
                }
                onDeleteSensor={(id) =>
                  wrapAction(() => apiCall(`/api/sensors/${id}`, undefined, 'DELETE'))
                }
                onPollSensors={() => wrapAction(() => apiCall('/api/sensors/poll', {}))}
                onToggleSensorOnline={(id) =>
                  wrapAction(() => apiCall(`/api/sensors/${id}/toggle-online`, {}))
                }
                onUpdateSensorModeRules={(
                  id: string,
                  modeRules: Partial<Record<ArmMode | 'disarmed', SensorModeBehavior>>
                ) => wrapAction(() => apiCall(`/api/sensors/${id}/mode-rules`, { modeRules }))}
                onUpdateSensorZone={(id: string, zoneId: string) =>
                  wrapAction(() => apiCall(`/api/sensors/${encodeURIComponent(id)}/zone`, { zoneId }))
                }
                onUpdateKeypadsConfig={(patch) =>
                  wrapAction(() => apiCall('/api/keypads/config', patch))
                }
                onAddPin={(name: string, code: string, role: PinUser['role']) =>
                  wrapAction(() => apiCall('/api/pins', { name, code, role }))
                }
                onUpdatePin={(id, patch) =>
                  wrapAction(() => apiCall(`/api/pins/${encodeURIComponent(id)}`, patch))
                }
                onTogglePin={(id) =>
                  wrapAction(() => apiCall(`/api/pins/${id}/toggle`, {}))
                }
                onDeletePin={(id) =>
                  wrapAction(() => apiCall(`/api/pins/${id}`, undefined, 'DELETE'))
                }
                onAddGuest={(payload) =>
                  wrapAction(() => apiCall('/api/guests', payload))
                }
                onUpdateGuest={(id, patch) =>
                  wrapAction(() => apiCall(`/api/guests/${encodeURIComponent(id)}`, patch))
                }
                onDeleteGuest={(id) =>
                  wrapAction(() => apiCall(`/api/guests/${encodeURIComponent(id)}`, undefined, 'DELETE'))
                }
                onUpdateGuestRecipients={(recipients) =>
                  wrapAction(() => apiCall('/api/guests/recipients', { recipients }))
                }
                onUpdateDuressConfig={(patch: Partial<DuressConfig>) =>
                  wrapAction(() => apiCall('/api/duress', patch))
                }
                onAddRfid={(uid, label, userName, targetMode) =>
                  wrapAction(() => apiCall('/api/rfid', { uid, label, userName, targetMode }))
                }
                onUpdateRfid={(id, targetMode) =>
                  wrapAction(() => apiCall(`/api/rfid/${encodeURIComponent(id)}`, { targetMode }))
                }
                onToggleRfid={(id) =>
                  wrapAction(() => apiCall(`/api/rfid/${id}/toggle`, {}))
                }
                onDeleteRfid={(id) =>
                  wrapAction(() => apiCall(`/api/rfid/${id}`, undefined, 'DELETE'))
                }
                onAddSpeaker={(payload) =>
                  wrapAction(() => apiCall('/api/tts/speakers', payload))
                }
                onUpdateSpeaker={(id, patch) =>
                  wrapAction(() => apiCall(`/api/tts/speakers/${id}`, patch))
                }
                onDeleteSpeaker={(id) =>
                  wrapAction(() => apiCall(`/api/tts/speakers/${id}`, undefined, 'DELETE'))
                }
                onUpdateRule={(id, patch: Partial<TtsRule>) =>
                  wrapAction(() => apiCall(`/api/tts/rules/${id}`, patch))
                }
                onAnnounce={(message, speakerIds) =>
                  wrapAction(() => apiCall('/api/tts/announce', { message, speakerIds }))
                }
                onToggleCamera={(id, field) =>
                  wrapAction(() => apiCall(`/api/cameras/${encodeURIComponent(id)}/toggle`, { field }))
                }
                onAddCamera={(payload) =>
                  wrapAction(() => apiCall('/api/cameras', payload))
                }
                onUpdateCamera={(id, patch) =>
                  wrapAction(() => apiCall(`/api/cameras/${encodeURIComponent(id)}`, patch))
                }
                onDeleteCamera={(id) =>
                  wrapAction(() => apiCall(`/api/cameras/${encodeURIComponent(id)}`, undefined, 'DELETE'))
                }
                onTestCameraRecording={async (id) => {
                  try {
                    if (haBridge?.isHaEmbedded) {
                      const res = (await haBridge.callApi(
                        `/api/cameras/${encodeURIComponent(id)}/test-recording`,
                        {}
                      )) as {
                        ok?: boolean;
                        message?: string;
                        error?: string;
                        state?: AlarmSystemState;
                      };
                      if (res.state) setSystem(res.state);
                      return {
                        ok: Boolean(res.ok),
                        message: res.message,
                        error: res.error,
                      };
                    }
                    const resp = await fetch(
                      `/api/cameras/${encodeURIComponent(id)}/test-recording`,
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({}),
                      }
                    );
                    const data = (await resp.json()) as {
                      ok?: boolean;
                      message?: string;
                      error?: string;
                      state?: AlarmSystemState;
                    };
                    if (data.state) setSystem(data.state);
                    return {
                      ok: Boolean(data.ok && resp.ok),
                      message: data.message,
                      error: data.error,
                    };
                  } catch (err: unknown) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : 'Erreur lors du test d’enregistrement.',
                    };
                  }
                }}
                onToggleSiren={(id) =>
                  wrapAction(() => apiCall(`/api/sirens/${encodeURIComponent(id)}/toggle`, {}))
                }
                onUpdateSirenDuration={(id, durationSec) =>
                  wrapAction(() =>
                    apiCall(`/api/sirens/${encodeURIComponent(id)}/duration`, { durationSec })
                  )
                }
                onAddSiren={(payload) =>
                  wrapAction(() => apiCall('/api/sirens', payload))
                }
                onUpdateSiren={(id, patch) =>
                  wrapAction(() => apiCall(`/api/sirens/${encodeURIComponent(id)}`, patch))
                }
                onDeleteSiren={(id) =>
                  wrapAction(() => apiCall(`/api/sirens/${encodeURIComponent(id)}`, undefined, 'DELETE'))
                }
                onSilenceAllSirens={() =>
                  wrapAction(() => apiCall('/api/sirens/silence-all', {}))
                }
                onUpdateZonesPersons={(patch: Partial<ZonesAndPersonsConfig>) =>
                  wrapAction(() => apiCall('/api/zones-persons', patch))
                }
                onSimulatePerson={async (entityId: string, away: boolean) => {
                  try {
                    const data = (await apiCall(
                      `/api/ha/persons/${encodeURIComponent(entityId)}/simulate`,
                      { away }
                    )) as { ok?: boolean; message?: string; error?: string };
                    return {
                      ok: data.ok !== false,
                      message: data.message,
                      error: data.error,
                    };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('nav.actionImpossible'),
                    };
                  }
                }}
                onResetPersonSimulation={async (entityId: string) => {
                  try {
                    const data = (await apiCall(
                      `/api/ha/persons/${encodeURIComponent(entityId)}/reset-simulation`,
                      {}
                    )) as { ok?: boolean; message?: string; error?: string };
                    return {
                      ok: data.ok !== false,
                      message: data.message,
                      error: data.error,
                    };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('nav.actionImpossible'),
                    };
                  }
                }}
                onUpdateLogics={(patch: Partial<LogicsConfig>) =>
                  wrapAction(() => apiCall('/api/logics', patch))
                }
                onTestTriggerAction={async (entityId: string) => {
                  try {
                    const res = (await apiCall('/api/logics/trigger-actions/test', {
                      entityId,
                    })) as { ok?: boolean; message?: string; error?: string; state?: AlarmSystemState };
                    if (res.state) setSystem(res.state);
                    return {
                      ok: Boolean(res.ok),
                      message: res.message,
                      error: res.error,
                    };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('nav.actionImpossible'),
                    };
                  }
                }}
                onUpdateStorage={(patch: Partial<StorageConfig>) =>
                  wrapAction(() => apiCall('/api/storage/config', patch))
                }
                onTestStorage={async (target, config) => {
                  if (haBridge?.isHaEmbedded) {
                    const res = (await haBridge.callApi('/api/storage/test', {
                      target,
                      config,
                    })) as {
                      ok?: boolean;
                      message?: string;
                      error?: string;
                      testResult?: { ok?: boolean; message?: string; error?: string };
                    };
                    if (res.testResult) {
                      return {
                        ok: Boolean(res.testResult.ok),
                        message: res.testResult.message,
                        error: res.testResult.error,
                      };
                    }
                    return { ok: Boolean(res.ok), message: res.message, error: res.error };
                  }
                  const resp = await fetch('/api/storage/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ target, config }),
                  });
                  const data = (await resp.json()) as {
                    ok?: boolean;
                    message?: string;
                    error?: string;
                  };
                  return {
                    ok: Boolean(data.ok && resp.ok),
                    message: data.message,
                    error: data.error,
                  };
                }}
                onUpdateMqtt={(config: Partial<MqttConfig>) =>
                  wrapAction(() => apiCall('/api/mqtt/config', { config }))
                }
                onTestMqtt={async (config: Partial<MqttConfig>) => {
                  try {
                    if (haBridge?.isHaEmbedded) {
                      const res = (await haBridge.callApi('/api/mqtt/test', { config })) as {
                        ok?: boolean;
                        message?: string;
                        error?: string;
                      };
                      return { ok: Boolean(res.ok), message: res.message, error: res.error };
                    }
                    const resp = await fetch('/api/mqtt/test', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ config }),
                    });
                    const data = (await resp.json()) as {
                      ok?: boolean;
                      message?: string;
                      error?: string;
                    };
                    return {
                      ok: Boolean(data.ok && resp.ok),
                      message: data.message,
                      error: data.error,
                    };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('settings.mqttSection.testError'),
                    };
                  }
                }}
                onPublishMqtt={async () => {
                  try {
                    if (haBridge?.isHaEmbedded) {
                      const res = (await haBridge.callApi('/api/mqtt/publish', {})) as {
                        ok?: boolean;
                        message?: string;
                        error?: string;
                      };
                      return { ok: Boolean(res.ok), message: res.message, error: res.error };
                    }
                    const resp = await fetch('/api/mqtt/publish', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({}),
                    });
                    const data = (await resp.json()) as {
                      ok?: boolean;
                      message?: string;
                      error?: string;
                    };
                    return {
                      ok: Boolean(data.ok && resp.ok),
                      message: data.message,
                      error: data.error,
                    };
                  } catch (err) {
                    return {
                      ok: false,
                      error: err instanceof Error ? err.message : t('settings.mqttSection.testError'),
                    };
                  }
                }}
                onSelectLanguage={handleSelectLanguage}
              />
            )}

            {activeTab === 'ha' && (
              <HomeAssistantView
                system={system}
                onSaveHaConfig={(url, token, alarmEntityId) =>
                  wrapAction(() => apiCall('/api/ha/config', { url, token, alarmEntityId }))
                }
                onSyncHa={() => wrapAction(() => apiCall('/api/ha/sync', {}))}
                onPinAction={async (action, pin, mode) => {
                  await apiCall('/api/alarm/pin-action', { action, pin, mode });
                }}
                onPanic={async () => {
                  await apiCall('/api/alarm/panic', {});
                }}
              />
            )}
          </>
        )}
      </main>

      {!haBridge?.isHaEmbedded && <OfflineIndicator />}
    </div>
  );
}
