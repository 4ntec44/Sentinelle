import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CornerDownLeft,
  CreditCard,
  Delete,
  Home,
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

const AZERTY_DIGIT_MAP: Record<string, string> = {
  '&': '1',
  'é': '2',
  '"': '3',
  "'": '4',
  '(': '5',
  '-': '6',
  'è': '7',
  '_': '8',
  'ç': '9',
  'à': '0',
};

const extractKeypadDigit = (ev: KeyboardEvent): string | null => {
  if (/^[0-9]$/.test(ev.key)) return ev.key;
  if (/^Digit[0-9]$/.test(ev.code) && ev.key in AZERTY_DIGIT_MAP) {
    return AZERTY_DIGIT_MAP[ev.key];
  }
  return null;
};

const isEditableOrDialogEvent = (ev: KeyboardEvent, container: HTMLElement | null): boolean => {
  const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (node.isContentEditable) return true;
    if (node.getAttribute('role') === 'textbox') return true;
    if (
      tag === 'HA-DIALOG' ||
      tag === 'HUI-DIALOG-EDIT-CARD' ||
      tag === 'MWC-DIALOG' ||
      (node.getAttribute('role') === 'dialog' && (!container || !node.contains(container)))
    ) {
      return true;
    }
  }
  return false;
};

const isNativeEnterTarget = (ev: KeyboardEvent): boolean => {
  const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    if (node.tagName === 'FORM') return true;
    const kpRole = node.getAttribute('data-kp-role');
    if (kpRole === 'panic' || kpRole === 'rfid' || kpRole === 'nfc') return true;
  }
  return false;
};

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
  const panelRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef('');

  const updatePin = useCallback((next: string) => {
    pinRef.current = next;
    setPin(next);
  }, []);

  useEffect(() => {
    setModeManuallySelected(false);
    if (!isDisarmed) {
      setArmedAction('disarm');
    }
  }, [isDisarmed, alarmState]);

  const appendDigit = useCallback((digit: string) => {
    if (pinRef.current.length >= 8) return;
    const next = pinRef.current + digit;
    pinRef.current = next;
    setPin(next);
  }, []);

  const handleBackspace = useCallback(() => {
    if (pinRef.current.length === 0) return;
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    setPin(next);
  }, []);

  const handleClearPin = useCallback(() => {
    updatePin('');
  }, [updatePin]);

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

  const submitCurrentPin = useCallback(async () => {
    const code = pinRef.current;
    if (code.length < 4 || busy) return;
    updatePin('');
    if (effectiveAction === 'disarm') {
      await onPinAction('disarm', code);
    } else {
      await onPinAction('arm', code, effectiveMode);
    }
  }, [busy, effectiveAction, effectiveMode, onPinAction, updatePin]);

  const handleModeIconClick = async (mode: ArmMode) => {
    if (isDisarmed) {
      setSelectedMode(mode);
      setModeManuallySelected(true);
    } else {
      setArmedAction(mode);
    }
    if (pinRef.current.length >= 4 && !busy) {
      const code = pinRef.current;
      updatePin('');
      await onPinAction('arm', code, mode);
    }
  };

  const handleDisarmIconClick = async () => {
    setArmedAction('disarm');
    if (pinRef.current.length >= 4 && !busy) {
      const code = pinRef.current;
      updatePin('');
      await onPinAction('disarm', code);
    }
  };

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isEditableOrDialogEvent(ev, panelRef.current)) return;

      const digit = extractKeypadDigit(ev);
      if (digit !== null) {
        if (busy) return;
        ev.preventDefault();
        ev.stopPropagation();
        appendDigit(digit);
        return;
      }

      if (ev.key === 'Backspace') {
        if (pinRef.current.length === 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        handleBackspace();
        return;
      }

      if (ev.key === 'Escape') {
        if (pinRef.current.length === 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        handleClearPin();
        return;
      }

      if (ev.key === 'Enter' || ev.code === 'NumpadEnter') {
        if (isNativeEnterTarget(ev)) return;
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
        const focusedInsidePanel = Boolean(panelRef.current && path.includes(panelRef.current));
        if (pinRef.current.length >= 4 && !busy) {
          if (ev.repeat) {
            ev.preventDefault();
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          void submitCurrentPin();
        } else if (focusedInsidePanel && pinRef.current.length > 0) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [appendDigit, busy, handleBackspace, handleClearPin, submitCurrentPin]);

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
    <div
      ref={panelRef}
      tabIndex={-1}
      className="rounded-2xl bg-slate-900 text-slate-50 border border-slate-800 p-4 sm:p-5 flex flex-col gap-4 h-full focus:outline-none"
    >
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

      {/* Mode Selector: separated cards matching Lovelace card icons & order */}
      {(() => {
        const modeItems: Array<{
          key: 'disarm' | ArmMode;
          label: string;
          ariaLabel: string;
          icon: React.FC<{ className?: string }>;
          accent: string;
          disabled: boolean;
          onClick: () => void;
          isActive: boolean;
        }> = [
          ...(!isDisarmed
            ? [
                {
                  key: 'disarm' as const,
                  label: t('lovelaceCard.modeDisarmed'),
                  ariaLabel: t('keypad.disarmOption'),
                  icon: ShieldOff,
                  accent: '#10B981',
                  disabled: busy,
                  onClick: () => void handleDisarmIconClick(),
                  isActive: armedAction === 'disarm',
                },
              ]
            : []),
          {
            key: 'armed_home',
            label: t('lovelaceCard.modeHome'),
            ariaLabel: t('modes.armed_home.label'),
            icon: Home,
            accent: '#0EA5E9',
            disabled: !armModeConfigs.armed_home.enabled || busy,
            onClick: () => void handleModeIconClick('armed_home'),
            isActive: isDisarmed ? selectedMode === 'armed_home' : armedAction === 'armed_home',
          },
          {
            key: 'armed_away',
            label: t('lovelaceCard.modeAway'),
            ariaLabel: t('modes.armed_away.label'),
            icon: Shield,
            accent: '#6366F1',
            disabled: !armModeConfigs.armed_away.enabled || busy,
            onClick: () => void handleModeIconClick('armed_away'),
            isActive: isDisarmed ? selectedMode === 'armed_away' : armedAction === 'armed_away',
          },
          {
            key: 'armed_night',
            label: t('lovelaceCard.modeNight'),
            ariaLabel: t('modes.armed_night.label'),
            icon: Moon,
            accent: '#818CF8',
            disabled: !armModeConfigs.armed_night.enabled || busy,
            onClick: () => void handleModeIconClick('armed_night'),
            isActive: isDisarmed ? selectedMode === 'armed_night' : armedAction === 'armed_night',
          },
        ];

        return (
          <div className="space-y-2">
            <div
              className={`grid gap-2 ${isDisarmed ? 'grid-cols-3' : 'grid-cols-4'}`}
              role="group"
              aria-label={t('keypad.title')}
            >
              {modeItems.map((item) => {
                const Icon = item.icon;
                const highlight = item.isActive
                  ? {
                      backgroundColor: `${item.accent}${pinReady ? '33' : '2B'}`,
                      borderColor: `${item.accent}${pinReady ? 'CC' : '85'}`,
                      color: '#FFFFFF',
                      boxShadow: `inset 0 1px 0 rgba(255,255,255,0.16), 0 6px 16px -8px ${item.accent}AA`,
                    }
                  : pinReady
                  ? {
                      backgroundColor: 'rgba(255,255,255,0.06)',
                      borderColor: `${item.accent}70`,
                      color: '#E2E8F0',
                    }
                  : {
                      backgroundColor: 'rgba(255,255,255,0.035)',
                      borderColor: 'rgba(255,255,255,0.07)',
                      color: '#CBD5E1',
                    };

                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={item.disabled}
                    onClick={item.onClick}
                    title={item.ariaLabel}
                    aria-label={item.ariaLabel}
                    aria-pressed={item.isActive}
                    style={highlight}
                    className="group relative flex flex-col items-center justify-center gap-1.5 min-h-[62px] py-2 px-1.5 rounded-2xl border select-none transition-all duration-150 ease-out active:scale-[0.94] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <span
                      className="transition-transform duration-150 group-hover:scale-105"
                      style={{
                        color: item.isActive || pinReady ? item.accent : '#94A3B8',
                      }}
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                    </span>
                    <span className="text-[11px] font-semibold leading-none whitespace-nowrap truncate max-w-full">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {isDisarmed ? (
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
            ) : (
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
            )}
          </div>
        );
      })()}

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
        <div className="flex items-center gap-2 shrink-0">
          {pinReady && (
            <button
              type="button"
              onClick={() => void submitCurrentPin()}
              aria-label={t('lovelaceCard.confirm')}
              title={t('lovelaceCard.confirm')}
              className="w-7 h-7 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-300 flex items-center justify-center transition-colors cursor-pointer"
            >
              <CornerDownLeft className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {pin.length}/8
          </span>
        </div>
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
          data-kp-role="panic"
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
              data-kp-role="nfc"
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
                data-kp-role="rfid"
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
