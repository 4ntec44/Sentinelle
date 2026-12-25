import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderArchive, Link2, RefreshCw, Server } from 'lucide-react';
import type { AlarmSystemState, ArmMode } from '../types/alarm';
import { useI18n } from '../translations';
import { useHaBridge } from '../services/haBridge';
import { PasswordInput } from './PasswordInput';
import {
  SentinelleLovelaceCard,
  type LovelaceCardTheme,
} from './SentinelleLovelaceCard';

interface HomeAssistantViewProps {
  system: AlarmSystemState;
  onSaveHaConfig: (url: string, token: string, alarmEntityId: string) => Promise<void>;
  onSyncHa: () => Promise<void>;
  onPinAction?: (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => Promise<void>;
  onPanic?: () => Promise<void>;
}

export const HomeAssistantView: React.FC<HomeAssistantViewProps> = ({
  system,
  onSaveHaConfig,
  onSyncHa,
  onPinAction,
  onPanic,
}) => {
  const { t } = useI18n();
  const haBridge = useHaBridge();
  const [url, setUrl] = useState(system.haConfig.url || '');
  const [token, setToken] = useState('');
  const [alarmEntityId, setAlarmEntityId] = useState(
    system.haConfig.alarmEntityId || 'alarm_control_panel.sentinelle'
  );
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [yamlTab, setYamlTab] = useState<'automations' | 'config' | 'esphome'>('automations');
  const [copied, setCopied] = useState(false);
  const [cardTheme, setCardTheme] = useState<LovelaceCardTheme>('dark');
  const [selectedCardZoneId, setSelectedCardZoneId] = useState<string>('global');
  const [copiedCardYaml, setCopiedCardYaml] = useState<'keypad' | 'compact' | null>(null);
  const [cardBusy, setCardBusy] = useState(false);

  const [integrationFiles, setIntegrationFiles] = useState<
    Array<{ path: string; content: string; language: string }>
  >([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string>(
    'custom_components/sentinelle/coordinator.py'
  );
  const [copiedIntegrationFile, setCopiedIntegrationFile] = useState(false);

  useEffect(() => {
    if (haBridge?.isHaEmbedded) return;
    let active = true;
    fetch('/api/ha/integration-files')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { files?: Array<{ path: string; content: string; language: string }> } | null) => {
        if (active && data?.files?.length) {
          setIntegrationFiles(data.files);
          if (!data.files.some((f) => f.path === selectedFilePath)) {
            setSelectedFilePath(data.files[0].path);
          }
        }
      })
      .catch(() => {
        // Ignore transient load error
      });
    return () => {
      active = false;
    };
  }, [haBridge?.isHaEmbedded, system.lastUpdatedAt, selectedFilePath]);

  const yamlSnippets = useMemo(() => {
    const modeEntityList = (mode: 'armed_home' | 'armed_away' | 'armed_night') =>
      system.sensors
        .filter((s) => !s.always24h && s.modeRules?.[mode] !== 'off')
        .map((s) => `        - ${s.entityId}`)
        .join('\n') || '        - binary_sensor.porte_entree_contact';

    const techEntities = system.sensors
      .filter((s) => s.category === 'technical')
      .map((s) => `        - ${s.entityId}`)
      .join('\n');
    const tamperEntities = system.sensors
      .filter((s) => s.category === 'tamper')
      .map((s) => `        - ${s.entityId}`)
      .join('\n');
    const rfidTriggers = system.rfidBadges
      .filter((b) => b.active)
      .map((b) => `        - "${b.uid}"`)
      .join('\n');

    const homeCfg = system.armModeConfigs.armed_home;
    const awayCfg = system.armModeConfigs.armed_away;
    const nightCfg = system.armModeConfigs.armed_night;

    const configYaml = `alarm_control_panel:
  - platform: manual
    name: Sentinelle
    code: "******"
    code_arm_required: true
    trigger_time: 180
    disarmed:
      trigger_time: 0
    armed_home: # Mode Présent
      arming_time: ${homeCfg.exitDelaySec}
      delay_time: ${homeCfg.entryDelaySec}
    armed_away: # Mode Absent
      arming_time: ${awayCfg.exitDelaySec}
      delay_time: ${awayCfg.entryDelaySec}
    armed_night: # Mode Nuit
      arming_time: ${nightCfg.exitDelaySec}
      delay_time: ${nightCfg.entryDelaySec}`;

    const automationsYaml = `automation:
  - alias: "Alarme - Armer/Désarmer par Badge RFID"
    trigger:
      - platform: event
        event_type: tag_scanned
    condition:
      - condition: template
        value_template: >
          {{ trigger.event.data.tag_id in [
${rfidTriggers || '        "04:A3:8B:22:9F:11:80"'}
          ] }}
    action:
      - choose:
          - conditions:
              - condition: state
                entity_id: ${alarmEntityId}
                state: "disarmed"
            sequence:
              - service: alarm_control_panel.alarm_arm_away
                target:
                  entity_id: ${alarmEntityId}
                data:
                  code: "******"
        default:
          - service: alarm_control_panel.alarm_disarm
            target:
              entity_id: ${alarmEntityId}
            data:
              code: "******"

  - alias: "Alarme - Déclenchement Mode Présent"
    trigger:
      - platform: state
        entity_id:
${modeEntityList('armed_home')}
        to: "on"
    condition:
      - condition: state
        entity_id: ${alarmEntityId}
        state: "armed_home"
    action:
      - service: alarm_control_panel.alarm_trigger
        target:
          entity_id: ${alarmEntityId}

  - alias: "Alarme - Déclenchement Mode Nuit"
    trigger:
      - platform: state
        entity_id:
${modeEntityList('armed_night')}
        to: "on"
    condition:
      - condition: state
        entity_id: ${alarmEntityId}
        state: "armed_night"
    action:
      - service: alarm_control_panel.alarm_trigger
        target:
          entity_id: ${alarmEntityId}

  - alias: "Alarme - Déclenchement Mode Absent, Sirènes, Push & TTS"
    trigger:
      - platform: state
        entity_id:
${modeEntityList('armed_away')}
        to: "on"
    condition:
      - condition: state
        entity_id: ${alarmEntityId}
        state: "armed_away"
    action:
      - service: alarm_control_panel.alarm_trigger
        target:
          entity_id: ${alarmEntityId}
      - service: siren.turn_on
        target:
          entity_id:
            - siren.sirene_interieure
            - siren.sirene_exterieure
      - service: notify.mobile_app_telephone
        data:
          title: "ALARME INTRUSION"
          message: "Déclenchement sur {{ trigger.to_state.attributes.friendly_name }}"
          data:
            push:
              sound:
                name: default
                critical: 1
                volume: 1.0
      - service: tts.google_translate_say
        target:
          entity_id: media_player.google_home_salon
        data:
          language: fr
          message: "Alerte intrusion sur {{ trigger.to_state.attributes.friendly_name }}."
      - service: notify.alexa_media_echo_dot_cuisine
        data:
          message: "Alerte intrusion sur {{ trigger.to_state.attributes.friendly_name }}."
          data:
            type: tts

  - alias: "Sécurité 24h/24 - Fumée, Monoxyde d'azote, Gaz, Inondation & Sabotage"
    trigger:
      - platform: state
        entity_id:
${techEntities}
${tamperEntities}
        to: "on"
    action:
      - service: siren.turn_on
        target:
          entity_id:
            - siren.sirene_interieure
            - siren.sirene_exterieure
      - service: notify.mobile_app_telephone
        data:
          title: "ALERTE TECHNIQUE CRITIQUE 24H"
          message: "{{ trigger.to_state.attributes.friendly_name }} détecté immédiatement."
      - service: tts.google_translate_say
        target:
          entity_id:
            - media_player.google_home_salon
            - media_player.nest_mini_entree
        data:
          language: fr
          message: "Alerte critique : {{ trigger.to_state.attributes.friendly_name }} détecté."`;

    const esphomeYaml = `spi:
  clk_pin: GPIO18
  miso_pin: GPIO19
  mosi_pin: GPIO23

pn532_spi:
  cs_pin: GPIO5
  update_interval: 1s
  on_tag:
    then:
      - homeassistant.tag_scanned: !lambda 'return x;'
      - rtttl.play: "beep:d=16,o=6,b=120:c"

binary_sensor:
  - platform: gpio
    pin:
      number: GPIO14
      mode: INPUT_PULLUP
    name: "Sabotage lecteur RFID entrée"
    device_class: tamper`;

    return {
      config: configYaml,
      automations: automationsYaml,
      esphome: esphomeYaml,
    };
  }, [system, alarmEntityId]);

  const activeSnippet = yamlSnippets[yamlTab];

  const copyYaml = async () => {
    await navigator.clipboard.writeText(activeSnippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const cardEntityOptions = useMemo(() => {
    if (system.zoneEntities && system.zoneEntities.length > 0) {
      return system.zoneEntities;
    }
    const slugify = (s: string) =>
      s
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    const items = [
      {
        zoneId: 'global',
        name: 'Globale',
        entityId: alarmEntityId || 'alarm_control_panel.sentinelle',
        isGlobal: true,
      },
    ];
    (system.zonesAndPersons.alarmZones || []).forEach((z) => {
      items.push({
        zoneId: z.id,
        name: z.name,
        entityId: `alarm_control_panel.sentinelle_zone_${slugify(z.name) || z.id}`,
        isGlobal: false,
      });
    });
    return items;
  }, [alarmEntityId, system.zoneEntities, system.zonesAndPersons.alarmZones]);

  const activeCardOption =
    cardEntityOptions.find((o) => o.zoneId === selectedCardZoneId) || cardEntityOptions[0];

  const keypadCardYaml = `type: custom:sentinelle-card
entity: ${activeCardOption.entityId}${
    activeCardOption.zoneId !== 'global' ? `\nzone_id: ${activeCardOption.zoneId}` : ''
  }
variant: keypad
theme: ${cardTheme}`;

  const compactCardYaml = `type: custom:sentinelle-compact-card
entity: ${activeCardOption.entityId}${
    activeCardOption.zoneId !== 'global' ? `\nzone_id: ${activeCardOption.zoneId}` : ''
  }
variant: compact
theme: ${cardTheme}`;

  const copyCardYaml = async (which: 'keypad' | 'compact') => {
    await navigator.clipboard.writeText(which === 'keypad' ? keypadCardYaml : compactCardYaml);
    setCopiedCardYaml(which);
    setTimeout(() => setCopiedCardYaml(null), 1800);
  };

  const runCardPinAction = async (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => {
    if (!onPinAction) return;
    setCardBusy(true);
    try {
      await onPinAction(action, pin, mode);
    } finally {
      setCardBusy(false);
    }
  };

  const runCardPanic = async () => {
    if (!onPanic) return;
    setCardBusy(true);
    try {
      await onPanic();
    } finally {
      setCardBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Home Assistant Connection */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Server className="w-5 h-5 text-slate-700 mt-0.5" />
            <div>
              <h1 className="text-lg font-semibold text-slate-900">{t('ha.title')}</h1>
              <p className="text-xs text-slate-500 mt-0.5">{t('ha.subtitle')}</p>
            </div>
          </div>
          <span
            className={`text-xs font-medium ${
              system.haConfig.connected ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            {system.haConfig.connected ? t('ha.connected') : t('ha.simulator')}
          </span>
        </div>

        {haBridge?.isHaEmbedded ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-950 space-y-1">
              <div className="font-semibold">
                {t('dashboard.haConnected', { version: system.haConfig.haVersion || 'Home Assistant' })}
              </div>
              <div className="font-mono text-emerald-800">{system.haConfig.alarmEntityId}</div>
            </div>
            <button
              type="button"
              disabled={syncing}
              onClick={async () => {
                setSyncing(true);
                try {
                  await onSyncHa();
                } finally {
                  setSyncing(false);
                }
              }}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              <span>{t('ha.syncEntities')}</span>
            </button>
          </div>
        ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              await onSaveHaConfig(url, token, alarmEntityId);
              setToken('');
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('ha.urlLabel')}
            </label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t('ha.urlPlaceholder')}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('ha.tokenLabel')} {system.haConfig.hasToken ? t('ha.tokenSaved') : ''}
            </label>
            <PasswordInput
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={
                system.haConfig.hasToken
                  ? t('ha.tokenKeepPlaceholder')
                  : t('ha.tokenNewPlaceholder')
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('ha.entityLabel')}
            </label>
            <input
              type="text"
              value={alarmEntityId}
              onChange={(e) => setAlarmEntityId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>{saving ? t('ha.connecting') : t('ha.saveAndTest')}</span>
            </button>

            <button
              type="button"
              disabled={syncing || !system.haConfig.hasToken}
              onClick={async () => {
                setSyncing(true);
                try {
                  await onSyncHa();
                } finally {
                  setSyncing(false);
                }
              }}
              className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-800 text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              <span>{t('ha.syncEntities')}</span>
            </button>
          </div>
        </form>
        )}
      </section>

      {/* Lovelace Cards Live Preview */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t('lovelaceCard.previewTitle')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
              {t('lovelaceCard.previewSubtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Entité / Zone"
              value={activeCardOption.zoneId}
              onChange={(e) => setSelectedCardZoneId(e.target.value)}
              className="min-h-[36px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800"
            >
              {cardEntityOptions.map((opt) => (
                <option key={opt.zoneId} value={opt.zoneId}>
                  {opt.isGlobal ? `${opt.name} (${opt.entityId})` : `Zone : ${opt.name} (${opt.entityId})`}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setCardTheme('dark')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  cardTheme === 'dark'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('lovelaceCard.themeDark')}
              </button>
              <button
                type="button"
                onClick={() => setCardTheme('light')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  cardTheme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('lovelaceCard.themeLight')}
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Keypad Variant */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('lovelaceCard.variantKeypad')}
                </h3>
                <p className="text-xs text-slate-500">{t('lovelaceCard.keypadDesc')}</p>
              </div>
              <button
                type="button"
                onClick={() => void copyCardYaml('keypad')}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedCardYaml === 'keypad' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedCardYaml === 'keypad'
                    ? t('lovelaceCard.copiedYaml')
                    : t('lovelaceCard.copyYaml')}
                </span>
              </button>
            </div>
            <div
              className={`rounded-3xl p-5 flex items-center justify-center transition-colors ${
                cardTheme === 'dark' ? 'bg-slate-950' : 'bg-slate-100'
              }`}
            >
              <div className="w-full max-w-[360px]">
                <SentinelleLovelaceCard
                  system={system}
                  variant="keypad"
                  theme={cardTheme}
                  zoneId={activeCardOption.zoneId}
                  busy={cardBusy}
                  onPinAction={runCardPinAction}
                  onPanic={runCardPanic}
                />
              </div>
            </div>
            <pre className="rounded-xl bg-slate-900 text-slate-200 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {keypadCardYaml}
            </pre>
          </div>

          {/* Compact Variant */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('lovelaceCard.variantCompact')}
                </h3>
                <p className="text-xs text-slate-500">{t('lovelaceCard.compactDesc')}</p>
              </div>
              <button
                type="button"
                onClick={() => void copyCardYaml('compact')}
                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedCardYaml === 'compact' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedCardYaml === 'compact'
                    ? t('lovelaceCard.copiedYaml')
                    : t('lovelaceCard.copyYaml')}
                </span>
              </button>
            </div>
            <div
              className={`rounded-3xl p-5 flex items-center justify-center transition-colors ${
                cardTheme === 'dark' ? 'bg-slate-950' : 'bg-slate-100'
              }`}
            >
              <div className="w-full max-w-[360px]">
                <SentinelleLovelaceCard
                  system={system}
                  variant="compact"
                  theme={cardTheme}
                  zoneId={activeCardOption.zoneId}
                  busy={cardBusy}
                  onPinAction={runCardPinAction}
                  onPanic={runCardPanic}
                />
              </div>
            </div>
            <pre className="rounded-xl bg-slate-900 text-slate-200 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
              {compactCardYaml}
            </pre>
          </div>
        </div>
      </section>

      {/* YAML Configuration Generator */}
      <section className="rounded-2xl bg-slate-900 text-slate-50 border border-slate-800 p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">{t('ha.yamlTitle')}</h2>
            <p className="text-xs text-slate-400 mt-0.5">{t('ha.yamlSubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={() => void copyYaml()}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? t('ha.copied') : t('ha.copyYaml')}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-slate-800/80 w-fit">
          {(
            [
              ['automations', 'automations.yaml'],
              ['config', 'configuration.yaml'],
              ['esphome', 'esphome_rfid.yaml'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setYamlTab(key)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-mono transition-colors cursor-pointer ${
                yamlTab === key
                  ? 'bg-white text-slate-900 font-medium'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <pre className="rounded-xl bg-slate-950 border border-slate-800 p-4 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
          <code>{activeSnippet}</code>
        </pre>
      </section>

      {/* Native Home Assistant Python + JavaScript Custom Integration Package */}
      {!haBridge?.isHaEmbedded && (
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
        <div className="flex-wrap items-start justify-between gap-4 flex">
          <div className="flex items-start gap-3">
            <FolderArchive className="w-5 h-5 text-slate-800 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {t('ha.integrationTitle')}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">{t('ha.integrationSubtitle')}</p>
            </div>
          </div>

          <a
            href="/api/ha/export-integration.zip"
            download="sentinelle_integration.zip"
            className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-2 shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>{t('ha.downloadZip')}</span>
          </a>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-2 max-h-[380px] overflow-y-auto space-y-1">
            {integrationFiles.map((file) => {
              const active = file.path === selectedFilePath;
              const shortName = file.path.replace('custom_components/sentinelle/', '');
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedFilePath(file.path)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white font-medium'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  <span className="truncate flex items-center gap-2">
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{shortName}</span>
                  </span>
                  <span
                    className={`text-[10px] uppercase shrink-0 ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {file.language === 'python'
                      ? 'py'
                      : file.language === 'javascript'
                      ? 'js'
                      : file.language}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-8 rounded-xl bg-slate-950 border border-slate-800 flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-slate-300 truncate">
                {selectedFilePath}
              </span>
              <button
                type="button"
                onClick={async () => {
                  const found = integrationFiles.find((f) => f.path === selectedFilePath);
                  if (!found) return;
                  await navigator.clipboard.writeText(found.content);
                  setCopiedIntegrationFile(true);
                  setTimeout(() => setCopiedIntegrationFile(false), 2000);
                }}
                className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-100 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {copiedIntegrationFile ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedIntegrationFile ? t('ha.copied') : t('ha.copy')}</span>
              </button>
            </div>
            <pre className="p-4 text-xs font-mono text-slate-200 overflow-auto max-h-[330px] leading-relaxed">
              <code>
                {integrationFiles.find((f) => f.path === selectedFilePath)?.content ||
                  t('ha.loadingFiles')}
              </code>
            </pre>
          </div>
        </div>
      </section>
      )}
    </div>
  );
};
