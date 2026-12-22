import React, { useEffect, useState } from 'react';
import {
  CreditCard,
  Delete,
  Lock,
  Moon,
  Shield,
  ShieldOff,
  Siren,
  Wifi,
  X,
} from 'lucide-react';
import type { AlarmSensor, AlarmState, ArmMode, ArmModeConfig, RfidBadge } from '../types/alarm';
import { useI18n } from '../translations';

interface KeypadPanelProps {
  alarmState: AlarmState;
  armModeConfigs: Record<ArmMode, ArmModeConfig>;
  sensors: AlarmSensor[];
  rfidBadges: RfidBadge[];
  onPinAction: (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => Promise<void>;
  onRfidScan: (uid: string, targetMode?: ArmMode, action?: 'arm' | 'disarm') => Promise<void>;
  onPanic?: () => Promise<void>;
  busy?: boolean;
  errorMessage?: string | null;
}

export const KeypadPanel: React.FC<KeypadPanelProps> = ({
  alarmState,
  armModeConfigs,
  sensors,
  rfidBadges,
  onPinAction,
  onRfidScan,
  onPanic,
  busy = false,
  errorMessage,
}) => {
  const { t } = useI18n();
  const isDisarmed = alarmState === 'disarmed';
  const [selectedMode, setSelectedMode] = useState<ArmMode>('armed_away');
  const [modeManuallySelected, setModeManuallySelected] = useState(false);
  const [armedAction, setArmedAction] = useState<'disarm' | ArmMode>('disarm');
  const [pin, setPin] = useState('');
  const [customUid, setCustomUid] = useState('');
  const [nfcSupported] = useState(() => typeof window !== 'undefined' && 'NDEFReader' in window);
  const [nfcReading, setNfcReading] = useState(false);

  useEffect(() => {
    setModeManuallySelected(false);
    if (!isDisarmed) {
      setArmedAction('disarm');
    }
  }, [isDisarmed, alarmState]);

  const appendDigit = (digit: string) => {
    if (pin.length < 8) {
      setPin((prev) => prev + digit);
    }
  };

  const handleBackspace = () => {
    setPin((prev) => prev.slice(0, -1));
  };

  const handleClearPin = () => {
    setPin('');
  };

  const handleModeIconClick = async (mode: ArmMode) => {
    if (isDisarmed) {
      setSelectedMode(mode);
      setModeManuallySelected(true);
    } else {
      setArmedAction(mode);
    }
    if (pin.length >= 4 && !busy) {
      const code = pin;
      setPin('');
      await onPinAction('arm', code, mode);
    }
  };

  const handleDisarmIconClick = async () => {
    setArmedAction('disarm');
    if (pin.length >= 4 && !busy) {
      const code = pin;
      setPin('');
      await onPinAction('disarm', code);
    }
  };

  const effectiveAction: 'arm' | 'disarm' = isDisarmed
    ? 'arm'
    : armedAction === 'disarm'
    ? 'disarm'
    : 'arm';
  const effectiveMode: ArmMode = isDisarmed
    ? selectedMode
    : armedAction === 'disarm'
    ? selectedMode
    : armedAction;
  const pinReady = pin.length >= 4 && !busy;

  const handleWebNfc = async () => {
    if (!nfcSupported || nfcReading) return;
    try {
      setNfcReading(true);
      const NdefCtor = (
        window as unknown as {
          NDEFReader: new () => {
            scan: () => Promise<void>;
            onreading: ((e: { serialNumber?: string }) => void) | null;
          };
        }
      ).NDEFReader;
      const ndef = new NdefCtor();
      await ndef.scan();
      ndef.onreading = (event) => {
        if (event.serialNumber) {
          void onRfidScan(event.serialNumber.toUpperCase(), effectiveMode, effectiveAction);
          setNfcReading(false);
        }
      };
    } catch {
      setNfcReading(false);
    }
  };

  const displayMode = effectiveMode;
  const activeModeCfg = armModeConfigs[displayMode];
  const activeSensorsForMode = sensors.filter(
    (s) => s.always24h || s.modeRules?.[displayMode] !== 'off'
  ).length;

  return (
    <div className="rounded-2xl bg-slate-900 text-slate-50 border border-slate-800 p-4 sm:p-5 flex flex-col gap-4 h-full">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white">{t('keypad.title')}</h2>
          <p className="text-xs text-slate-400 mt-0.5 leading-snug">
            {isDisarmed ? t('keypad.subtitleDisarmed') : t('keypad.subtitleArmedSwitch')}
          </p>
        </div>
        <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
          {isDisarmed ? t('keypad.ready') : t('keypad.locked')}
        </span>
      </div>

      {/* Mode Selector: 3 modes when disarmed, or Disarm + 3 modes when armed */}
      {isDisarmed ? (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-800/80 border border-slate-700/60">
            <button
              type="button"
              disabled={!armModeConfigs.armed_away.enabled || busy}
              onClick={() => void handleModeIconClick('armed_away')}
              title={t('modes.armed_away.label')}
              aria-label={t('modes.armed_away.label')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500 ring-1 ring-emerald-400/60 shadow-sm'
                  : selectedMode === 'armed_away'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Shield className="w-[19px] h-[19px] shrink-0" />
            </button>
            <button
              type="button"
              disabled={!armModeConfigs.armed_home.enabled || busy}
              onClick={() => void handleModeIconClick('armed_home')}
              title={t('modes.armed_home.label')}
              aria-label={t('modes.armed_home.label')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500 ring-1 ring-emerald-400/60 shadow-sm'
                  : selectedMode === 'armed_home'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Lock className="w-[19px] h-[19px] shrink-0" />
            </button>
            <button
              type="button"
              disabled={!armModeConfigs.armed_night.enabled || busy}
              onClick={() => void handleModeIconClick('armed_night')}
              title={t('modes.armed_night.label')}
              aria-label={t('modes.armed_night.label')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500 ring-1 ring-emerald-400/60 shadow-sm'
                  : selectedMode === 'armed_night'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Moon className="w-[19px] h-[19px] shrink-0" />
            </button>
          </div>
          <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2 px-1 tabular-nums">
            <span>{t('keypad.sensorsCount', { count: activeSensorsForMode })}</span>
            <span>
              {activeModeCfg.exitDelaySec === 0 && activeModeCfg.entryDelaySec === 0
                ? t('dashboard.immediateArming')
                : t('keypad.delaysCompact', {
                    exit: activeModeCfg.exitDelaySec,
                    entry: activeModeCfg.entryDelaySec,
                  })}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-800/80 border border-slate-700/60">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisarmIconClick()}
              title={t('keypad.disarmOption')}
              aria-label={t('keypad.disarmOption')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400 ring-1 ring-emerald-300/70 shadow-sm'
                  : armedAction === 'disarm'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ShieldOff className="w-[19px] h-[19px] shrink-0" />
            </button>
            <button
              type="button"
              disabled={!armModeConfigs.armed_away.enabled || busy}
              onClick={() => void handleModeIconClick('armed_away')}
              title={t('modes.armed_away.label')}
              aria-label={t('modes.armed_away.label')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-slate-700 text-white hover:bg-white hover:text-slate-900 ring-1 ring-slate-400/50 shadow-sm'
                  : armedAction === 'armed_away'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Shield className="w-[19px] h-[19px] shrink-0" />
            </button>
            <button
              type="button"
              disabled={!armModeConfigs.armed_home.enabled || busy}
              onClick={() => void handleModeIconClick('armed_home')}
              title={t('modes.armed_home.label')}
              aria-label={t('modes.armed_home.label')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-slate-700 text-white hover:bg-white hover:text-slate-900 ring-1 ring-slate-400/50 shadow-sm'
                  : armedAction === 'armed_home'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Lock className="w-[19px] h-[19px] shrink-0" />
            </button>
            <button
              type="button"
              disabled={!armModeConfigs.armed_night.enabled || busy}
              onClick={() => void handleModeIconClick('armed_night')}
              title={t('modes.armed_night.label')}
              aria-label={t('modes.armed_night.label')}
              className={`min-h-[48px] px-2 py-2 rounded-lg flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                pinReady
                  ? 'bg-slate-700 text-white hover:bg-white hover:text-slate-900 ring-1 ring-slate-400/50 shadow-sm'
                  : armedAction === 'armed_night'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Moon className="w-[19px] h-[19px] shrink-0" />
            </button>
          </div>

          <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2 px-1 tabular-nums">
            <span>
              {armedAction === 'disarm'
                ? t('keypad.disarmRequired')
                : t('keypad.switchModeHint', { mode: t(`modes.${armedAction}.label`) })}
            </span>
            {armedAction !== 'disarm' && (
              <span>{t('keypad.sensorsCount', { count: activeSensorsForMode })}</span>
            )}
          </div>
        </div>
      )}

      {/* PIN Display */}
      <div className="rounded-xl bg-slate-950 border border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-h-[28px]">
          {pin.length === 0 ? (
            <span className="text-xs font-mono text-slate-500">
              {t('keypad.pinPlaceholder')}
            </span>
          ) : (
            Array.from({ length: pin.length }).map((_, idx) => (
              <span
                key={idx}
                className="w-3 h-3 rounded-full bg-emerald-400 inline-block"
              />
            ))
          )}
        </div>
        <span className="text-xs font-mono text-slate-400 tabular-nums">
          {pin.length}/8
        </span>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl bg-red-950/80 border border-red-800/70 px-3.5 py-2.5 text-xs text-red-200"
        >
          {errorMessage}
        </div>
      )}

      {/* Numeric Keypad */}
      <div className="grid grid-cols-3 gap-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={busy}
            onClick={() => appendDigit(digit)}
            className="min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.97] text-lg font-mono font-semibold text-white transition-all cursor-pointer tabular-nums"
          >
            {digit}
          </button>
        ))}
        <button
          type="button"
          disabled={busy || pin.length === 0}
          onClick={handleBackspace}
          aria-label={t('keypad.deleteDigit')}
          className="min-h-[48px] rounded-xl bg-slate-800/60 hover:bg-slate-700 disabled:opacity-40 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
        >
          <Delete className="w-5 h-5" />
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => appendDigit('0')}
          className="min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-[0.97] text-lg font-mono font-semibold text-white transition-all cursor-pointer tabular-nums"
        >
          0
        </button>
        <button
          type="button"
          disabled={busy || pin.length === 0}
          onClick={handleClearPin}
          aria-label={t('common.cancel')}
          title={t('common.cancel')}
          className="min-h-[48px] rounded-xl bg-rose-950/70 hover:bg-rose-900 border border-rose-800/60 disabled:opacity-40 text-rose-200 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Panic Button */}
      {onPanic && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void onPanic()}
          className="w-full min-h-[48px] rounded-xl bg-red-600 hover:bg-red-500 active:scale-[0.98] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
        >
          <Siren className="w-4 h-4 shrink-0" />
          <span>{t('keypad.panicBtn')}</span>
        </button>
      )}

      <p className="text-[11px] text-slate-400 font-mono">{t('keypad.demoCodes')}</p>

      {/* RFID Badge Reader Section */}
      <div className="pt-4 border-t border-slate-800 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
            <CreditCard className="w-4 h-4 text-slate-400" />
            <span>{t('keypad.rfidReader')}</span>
          </span>
          {nfcSupported && (
            <button
              type="button"
              onClick={() => void handleWebNfc()}
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer"
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>{nfcReading ? t('keypad.approachBadge') : t('keypad.scanNfc')}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2">
          {rfidBadges.map((badge) => {
            const badgeMode: ArmMode =
              badge.targetMode && !modeManuallySelected ? badge.targetMode : effectiveMode;
            return (
              <button
                key={badge.id}
                type="button"
                disabled={busy}
                onClick={() => void onRfidScan(badge.uid, badgeMode, effectiveAction)}
                className="min-h-[44px] w-full rounded-xl bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 px-3 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white truncate">{badge.label}</div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    {badge.uid} · {t(`modes.${badge.targetMode || 'armed_away'}.label`)} ·{' '}
                    {badge.active ? t('keypad.active') : t('keypad.revoked')}
                  </div>
                </div>
                <span className="text-xs font-medium text-emerald-400 shrink-0 whitespace-nowrap">
                  {effectiveAction === 'arm'
                    ? `${t('keypad.scanArm')} (${t(`modes.${badgeMode}.label`)})`
                    : t('keypad.scanDisarm')}
                </span>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customUid.trim()) return;
            void onRfidScan(customUid.trim(), effectiveMode, effectiveAction);
            setCustomUid('');
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={customUid}
            onChange={(e) => setCustomUid(e.target.value)}
            placeholder={t('keypad.manualUidPlaceholder')}
            className="flex-1 min-w-0 rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-slate-500"
          />
          <button
            type="submit"
            disabled={busy || !customUid.trim()}
            className="min-h-[40px] px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t('keypad.readUid')}
          </button>
        </form>
      </div>
    </div>
  );
};
