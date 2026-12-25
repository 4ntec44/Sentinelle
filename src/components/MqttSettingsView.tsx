import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Lock,
  Network,
  Radio,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AlarmSystemState, MqttConfig } from '../types/alarm';
import { useI18n } from '../translations';
import { PasswordInput } from './PasswordInput';
import { SettingsCardHeader, SettingsTabHeader } from './SettingsSectionHeader';

interface MqttSettingsViewProps {
  system: AlarmSystemState;
  onSaveMqtt: (config: Partial<MqttConfig>) => Promise<void>;
  onTestMqtt: (config: Partial<MqttConfig>) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onPublishMqtt: () => Promise<{ ok: boolean; message?: string; error?: string }>;
}

const cleanTopic = (raw: string, fallback: string) => {
  const v = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!v || /[+#\r\n\t]/.test(v)) return fallback;
  return v;
};

export const MqttSettingsView: React.FC<MqttSettingsViewProps> = ({
  system,
  onSaveMqtt,
  onTestMqtt,
  onPublishMqtt,
}) => {
  const { t } = useI18n();
  const src = system.mqttConfig;

  const [enabled, setEnabled] = useState(Boolean(src?.enabled));
  const [host, setHost] = useState(src?.host || '');
  const [port, setPort] = useState(String(src?.port || (src?.useTls ? 8883 : 1883)));
  const [useTls, setUseTls] = useState(Boolean(src?.useTls));
  const [verifySsl, setVerifySsl] = useState(src?.verifySsl !== false);
  const [clientId, setClientId] = useState(src?.clientId || 'sentinelle_alarm');
  const [username, setUsername] = useState(src?.username || '');
  const [password, setPassword] = useState('');
  const [baseTopic, setBaseTopic] = useState(src?.baseTopic || 'sentinelle/alarm');
  const [stateTopic, setStateTopic] = useState(src?.stateTopic || '');
  const [commandTopic, setCommandTopic] = useState(src?.commandTopic || '');
  const [availabilityTopic, setAvailabilityTopic] = useState(src?.availabilityTopic || '');
  const [qos, setQos] = useState<0 | 1 | 2>(src?.qos ?? 1);
  const [retain, setRetain] = useState(src?.retain !== false);
  const [publishDetails, setPublishDetails] = useState(src?.publishDetails !== false);
  const [haDiscovery, setHaDiscovery] = useState(Boolean(src?.homeAssistantDiscovery));
  const [discoveryPrefix, setDiscoveryPrefix] = useState(src?.discoveryPrefix || 'homeassistant');
  const [requirePin, setRequirePin] = useState(src?.requirePin !== false);
  const [allowArm, setAllowArm] = useState(src?.allowArm !== false);
  const [allowDisarm, setAllowDisarm] = useState(src?.allowDisarm !== false);
  const [allowPanic, setAllowPanic] = useState(src?.allowPanic !== false);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const isDirtyRef = useRef(false);
  const lastSyncedConfigKeyRef = useRef<string | null>(null);

  const buildConfigKey = (cfg: MqttConfig): string =>
    JSON.stringify({
      enabled: Boolean(cfg.enabled),
      host: cfg.host || '',
      port: cfg.port || (cfg.useTls ? 8883 : 1883),
      useTls: Boolean(cfg.useTls),
      verifySsl: cfg.verifySsl !== false,
      clientId: cfg.clientId || 'sentinelle_alarm',
      username: cfg.username || '',
      baseTopic: cfg.baseTopic || 'sentinelle/alarm',
      stateTopic: cfg.stateTopic || '',
      commandTopic: cfg.commandTopic || '',
      availabilityTopic: cfg.availabilityTopic || '',
      qos: cfg.qos === 0 || cfg.qos === 1 || cfg.qos === 2 ? cfg.qos : 1,
      retain: cfg.retain !== false,
      publishDetails: cfg.publishDetails !== false,
      homeAssistantDiscovery: Boolean(cfg.homeAssistantDiscovery),
      discoveryPrefix: cfg.discoveryPrefix || 'homeassistant',
      requirePin: cfg.requirePin !== false,
      allowArm: cfg.allowArm !== false,
      allowDisarm: cfg.allowDisarm !== false,
      allowPanic: cfg.allowPanic !== false,
    });

  const markDirty = () => {
    isDirtyRef.current = true;
  };

  useEffect(() => {
    if (!src) return;
    const nextKey = buildConfigKey(src);
    if (nextKey === lastSyncedConfigKeyRef.current) return;
    if (isDirtyRef.current && lastSyncedConfigKeyRef.current !== null) return;
    lastSyncedConfigKeyRef.current = nextKey;
    setEnabled(Boolean(src.enabled));
    setHost(src.host || '');
    setPort(String(src.port || (src.useTls ? 8883 : 1883)));
    setUseTls(Boolean(src.useTls));
    setVerifySsl(src.verifySsl !== false);
    setClientId(src.clientId || 'sentinelle_alarm');
    setUsername(src.username || '');
    setBaseTopic(src.baseTopic || 'sentinelle/alarm');
    setStateTopic(src.stateTopic || '');
    setCommandTopic(src.commandTopic || '');
    setAvailabilityTopic(src.availabilityTopic || '');
    setQos(src.qos === 0 || src.qos === 1 || src.qos === 2 ? src.qos : 1);
    setRetain(src.retain !== false);
    setPublishDetails(src.publishDetails !== false);
    setHaDiscovery(Boolean(src.homeAssistantDiscovery));
    setDiscoveryPrefix(src.discoveryPrefix || 'homeassistant');
    setRequirePin(src.requirePin !== false);
    setAllowArm(src.allowArm !== false);
    setAllowDisarm(src.allowDisarm !== false);
    setAllowPanic(src.allowPanic !== false);
  }, [src]);

  const effectiveBase = cleanTopic(baseTopic, 'sentinelle/alarm');
  const effectiveStateTopic = cleanTopic(stateTopic, `${effectiveBase}/state`);
  const effectiveCmdTopic = cleanTopic(commandTopic, `${effectiveBase}/set`);
  const effectiveAvailTopic = cleanTopic(availabilityTopic, `${effectiveBase}/status`);
  const detailsTopic = `${effectiveBase}/details`;
  const resultTopic = `${effectiveBase}/command_result`;

  const buildPayload = (overrideEnabled?: boolean): Partial<MqttConfig> => {
    const parsedPort = Number(port);
    return {
      enabled: overrideEnabled !== undefined ? overrideEnabled : enabled,
      host: host.trim(),
      port: Number.isFinite(parsedPort)
        ? Math.max(1, Math.min(65535, Math.round(parsedPort)))
        : useTls
          ? 8883
          : 1883,
      useTls,
      verifySsl,
      clientId: clientId.trim() || 'sentinelle_alarm',
      username: username.trim(),
      ...(password ? { password } : {}),
      baseTopic: effectiveBase,
      stateTopic: cleanTopic(stateTopic, `${effectiveBase}/state`),
      commandTopic: cleanTopic(commandTopic, `${effectiveBase}/set`),
      availabilityTopic: cleanTopic(availabilityTopic, `${effectiveBase}/status`),
      qos,
      retain,
      publishDetails,
      homeAssistantDiscovery: haDiscovery,
      discoveryPrefix: cleanTopic(discoveryPrefix, 'homeassistant'),
      requirePin,
      allowArm,
      allowDisarm,
      allowPanic,
    };
  };

  const handleSave = async (overrideEnabled?: boolean) => {
    setSaving(true);
    setSavedNotice(false);
    try {
      const payload = buildPayload(overrideEnabled);
      await onSaveMqtt(payload);
      isDirtyRef.current = false;
      lastSyncedConfigKeyRef.current = buildConfigKey(payload as MqttConfig);
      setPassword('');
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2400);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMaster = async () => {
    const next = !enabled;
    setEnabled(next);
    await handleSave(next);
  };

  const handleToggleTls = (checked: boolean) => {
    markDirty();
    setUseTls(checked);
    if (checked && port.trim() === '1883') setPort('8883');
    if (!checked && port.trim() === '8883') setPort('1883');
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await onTestMqtt(buildPayload());
      if (res.ok) {
        setTestResult({ ok: true, text: res.message || 'OK' });
      } else {
        setTestResult({ ok: false, text: res.error || t('settings.mqttSection.testError') });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : t('settings.mqttSection.testError'),
      });
    } finally {
      setTesting(false);
    }
  };

  const handlePublishNow = async () => {
    setPublishing(true);
    setPublishResult(null);
    try {
      const res = await onPublishMqtt();
      if (res.ok) {
        setPublishResult({ ok: true, text: res.message || 'OK' });
      } else {
        setPublishResult({ ok: false, text: res.error || t('settings.mqttSection.testError') });
      }
    } catch (err) {
      setPublishResult({
        ok: false,
        text: err instanceof Error ? err.message : t('settings.mqttSection.testError'),
      });
    } finally {
      setPublishing(false);
    }
  };

  const examples = [
    {
      label: 'Armer (Absent)',
      topic: effectiveCmdTopic,
      payload: requirePin ? '{"command":"ARM_AWAY","code":"1234"}' : 'ARM_AWAY',
    },
    {
      label: 'Armer (Présent / Nuit)',
      topic: effectiveCmdTopic,
      payload: requirePin ? '{"command":"ARM_HOME","code":"1234"}' : 'ARM_HOME',
    },
    {
      label: 'Désarmer',
      topic: effectiveCmdTopic,
      payload: requirePin ? '{"command":"DISARM","code":"1234"}' : 'DISARM',
    },
    {
      label: 'Panic',
      topic: effectiveCmdTopic,
      payload: 'PANIC',
    },
  ];

  const handleCopy = async (text: string, idx: number) => {
    await navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    window.setTimeout(() => setCopiedIdx(null), 1600);
  };

  const statusText = !enabled
    ? t('settings.mqttSection.statusDisabled')
    : src?.connected
      ? t('settings.mqttSection.statusConnected')
      : t('settings.mqttSection.statusDisconnected');

  const statusColor = !enabled
    ? 'text-slate-500'
    : src?.connected
      ? 'text-emerald-700'
      : 'text-amber-700';

  return (
    <div className="space-y-5">
      <SettingsTabHeader
        icon={<Radio className="w-5 h-5" />}
        title={t('settings.mqttSection.title')}
        subtitle={t('settings.mqttSection.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <span className={`text-xs font-medium ${statusColor}`}>{statusText}</span>

            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t('settings.mqttSection.enableLabel')}
              onClick={() => void handleToggleMaster()}
              className={`min-h-[40px] px-3 rounded-xl border inline-flex items-center gap-2.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                enabled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
            >
              <span>{t('settings.mqttSection.enableLabel')}</span>
              <span
                className={`relative w-9 h-5 rounded-full transition-colors ${
                  enabled ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                    enabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : savedNotice ? (
                <Check className="w-4 h-4 text-emerald-400" />
              ) : null}
              <span>{savedNotice ? t('settings.mqttSection.saved') : t('settings.mqttSection.saveBtn')}</span>
            </button>
          </div>
        }
      />

      {src?.lastError && enabled && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-start gap-2">
          <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{src.lastError}</span>
        </div>
      )}

      {/* Broker & Authentication */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <SettingsCardHeader
          icon={<Network className="w-4 h-4" />}
          title={t('settings.mqttSection.brokerTitle')}
          subtitle={t('settings.mqttSection.brokerDesc')}
        />

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.hostLabel')}
            </label>
            <input
              type="text"
              value={host}
              onChange={(e) => {
                markDirty();
                setHost(e.target.value);
              }}
              placeholder={t('settings.mqttSection.hostPlaceholder')}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.portLabel')}
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => {
                markDirty();
                setPort(e.target.value);
              }}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums text-slate-900"
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.clientIdLabel')}
            </label>
            <input
              type="text"
              value={clientId}
              onChange={(e) => {
                markDirty();
                setClientId(e.target.value);
              }}
              placeholder="sentinelle_alarm"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.usernameLabel')}
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => {
                markDirty();
                setUsername(e.target.value);
              }}
              autoComplete="off"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.passwordLabel')}
            </label>
            <PasswordInput
              value={password}
              onChange={(e) => {
                markDirty();
                setPassword(e.target.value);
              }}
              placeholder={
                src?.hasPassword ? t('settings.mqttSection.passwordSavedPlaceholder') : ''
              }
              autoComplete="new-password"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={useTls}
              onChange={(e) => handleToggleTls(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 accent-slate-900"
            />
            <span>{t('settings.mqttSection.useTlsLabel')}</span>
          </label>
          {useTls && (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={verifySsl}
                onChange={(e) => {
                  markDirty();
                  setVerifySsl(e.target.checked);
                }}
                className="w-4 h-4 rounded border-slate-300 accent-slate-900"
              />
              <span>{t('settings.mqttSection.verifySslLabel')}</span>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={testing || !host.trim()}
            onClick={() => void handleTest()}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-45 text-slate-800 text-xs font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Network className="w-4 h-4" />}
            <span>
              {testing ? t('settings.mqttSection.testingBtn') : t('settings.mqttSection.testBtn')}
            </span>
          </button>

          {testResult && (
            <span
              className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                testResult.ok ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{testResult.text}</span>
            </span>
          )}
        </div>
      </section>

      {/* Topics & Publishing */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <SettingsCardHeader
          icon={<Send className="w-4 h-4" />}
          title={t('settings.mqttSection.topicsTitle')}
          subtitle={t('settings.mqttSection.topicsDesc')}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.baseTopicLabel')}
            </label>
            <input
              type="text"
              value={baseTopic}
              onChange={(e) => {
                markDirty();
                setBaseTopic(e.target.value);
              }}
              placeholder="sentinelle/alarm"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.qosLabel')}
            </label>
            <select
              value={qos}
              onChange={(e) => {
                markDirty();
                setQos(Number(e.target.value) as 0 | 1 | 2);
              }}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white text-slate-900"
            >
              <option value={0}>QoS 0 — Au plus une fois</option>
              <option value={1}>QoS 1 — Au moins une fois (recommandé)</option>
              <option value={2}>QoS 2 — Exactement une fois</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.stateTopicLabel')}
            </label>
            <input
              type="text"
              value={stateTopic}
              onChange={(e) => {
                markDirty();
                setStateTopic(e.target.value);
              }}
              placeholder={`${effectiveBase}/state`}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.commandTopicLabel')}
            </label>
            <input
              type="text"
              value={commandTopic}
              onChange={(e) => {
                markDirty();
                setCommandTopic(e.target.value);
              }}
              placeholder={`${effectiveBase}/set`}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.availabilityTopicLabel')}
            </label>
            <input
              type="text"
              value={availabilityTopic}
              onChange={(e) => {
                markDirty();
                setAvailabilityTopic(e.target.value);
              }}
              placeholder={`${effectiveBase}/status`}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={retain}
              onChange={(e) => {
                markDirty();
                setRetain(e.target.checked);
              }}
              className="w-4 h-4 rounded border-slate-300 accent-slate-900"
            />
            <span>{t('settings.mqttSection.retainLabel')}</span>
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={publishDetails}
              onChange={(e) => {
                markDirty();
                setPublishDetails(e.target.checked);
              }}
              className="w-4 h-4 rounded border-slate-300 accent-slate-900"
            />
            <span>{t('settings.mqttSection.publishDetailsLabel', { topic: detailsTopic })}</span>
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer md:col-span-2">
            <input
              type="checkbox"
              checked={haDiscovery}
              onChange={(e) => {
                markDirty();
                setHaDiscovery(e.target.checked);
              }}
              className="w-4 h-4 rounded border-slate-300 accent-slate-900"
            />
            <span>{t('settings.mqttSection.discoveryLabel')}</span>
          </label>
        </div>

        {haDiscovery && (
          <div className="max-w-xs">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('settings.mqttSection.discoveryPrefixLabel')}
            </label>
            <input
              type="text"
              value={discoveryPrefix}
              onChange={(e) => {
                markDirty();
                setDiscoveryPrefix(e.target.value);
              }}
              placeholder="homeassistant"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={publishing || !enabled || !host.trim()}
              onClick={() => void handlePublishNow()}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-45 text-slate-800 text-xs font-medium inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>
                {publishing
                  ? t('settings.mqttSection.publishingBtn')
                  : t('settings.mqttSection.publishNowBtn')}
              </span>
            </button>

            {publishResult && (
              <span
                className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                  publishResult.ok ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {publishResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{publishResult.text}</span>
              </span>
            )}
          </div>

          {src?.lastPublishedAt && (
            <span className="text-[11px] text-slate-500 tabular-nums">
              {t('settings.mqttSection.lastPublishedLabel')} :{' '}
              {new Date(src.lastPublishedAt).toLocaleString()}
            </span>
          )}
        </div>

        <p className="text-[11px] text-slate-500 font-mono break-all">
          {t('settings.mqttSection.statesHint')}
        </p>
      </section>

      {/* Security & Remote Commands */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <SettingsCardHeader
          icon={<ShieldCheck className="w-4 h-4" />}
          title={t('settings.mqttSection.securityTitle')}
          subtitle={t('settings.mqttSection.securityDesc')}
        />

        <div className="space-y-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5">
            <label className="inline-flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={requirePin}
                onChange={(e) => {
                  markDirty();
                  setRequirePin(e.target.checked);
                }}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 accent-slate-900"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-600" />
                  <span>{t('settings.mqttSection.requirePinLabel')}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t('settings.mqttSection.requirePinHint')}
                </p>
              </div>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer rounded-xl border border-slate-200 px-3 py-2.5">
              <input
                type="checkbox"
                checked={allowArm}
                onChange={(e) => {
                  markDirty();
                  setAllowArm(e.target.checked);
                }}
                className="w-4 h-4 rounded border-slate-300 accent-slate-900"
              />
              <span>{t('settings.mqttSection.allowArmLabel')}</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer rounded-xl border border-slate-200 px-3 py-2.5">
              <input
                type="checkbox"
                checked={allowDisarm}
                onChange={(e) => {
                  markDirty();
                  setAllowDisarm(e.target.checked);
                }}
                className="w-4 h-4 rounded border-slate-300 accent-slate-900"
              />
              <span>{t('settings.mqttSection.allowDisarmLabel')}</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer rounded-xl border border-slate-200 px-3 py-2.5">
              <input
                type="checkbox"
                checked={allowPanic}
                onChange={(e) => {
                  markDirty();
                  setAllowPanic(e.target.checked);
                }}
                className="w-4 h-4 rounded border-slate-300 accent-slate-900"
              />
              <span>{t('settings.mqttSection.allowPanicLabel')}</span>
            </label>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-800">
            {t('settings.mqttSection.examplesTitle')}
          </h3>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {examples.map((ex, idx) => (
              <div
                key={ex.label}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-slate-50/60"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-[11px] font-medium text-slate-700">
                    {ex.label} · <span className="font-mono text-slate-500">{ex.topic}</span>
                  </div>
                  <code className="block text-[11px] font-mono text-slate-900 break-all">
                    {ex.payload}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(ex.payload, idx)}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedIdx === idx ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {copiedIdx === idx
                      ? t('settings.mqttSection.copiedBtn')
                      : t('settings.mqttSection.copyBtn')}
                  </span>
                </button>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            {t('settings.mqttSection.resultTopicHint')}{' '}
            <code className="font-mono text-slate-700">{resultTopic}</code>.
          </p>
        </div>
      </section>
    </div>
  );
};
