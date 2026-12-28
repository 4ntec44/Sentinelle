import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Delete,
  Home,
  Loader2,
  Moon,
  Shield,
  ShieldOff,
  Siren,
  X,
} from 'lucide-react';
import type { AlarmState, AlarmSystemState, ArmMode } from '../types/alarm';
import { useI18n } from '../translations';

export type LovelaceCardVariant = 'keypad' | 'compact';
export type LovelaceCardTheme = 'dark' | 'light';
export type CardTargetAction = 'disarmed' | ArmMode;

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

const extractCardDigit = (ev: KeyboardEvent): string | null => {
  if (/^[0-9]$/.test(ev.key)) return ev.key;
  if (/^Digit[0-9]$/.test(ev.code) && ev.key in AZERTY_DIGIT_MAP) {
    return AZERTY_DIGIT_MAP[ev.key];
  }
  return null;
};

const mountedKeypadIds = new Set<string>();
let lastActiveKeypadId: string | null = null;
let keypadIdSeq = 0;

const isEditableOrForeignDialog = (
  ev: KeyboardEvent,
  ownContainers: Array<HTMLElement | null>
): boolean => {
  const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const tag = node.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (node.isContentEditable) return true;
    if (node.getAttribute('role') === 'textbox') return true;
    if (tag === 'HA-DIALOG' || tag === 'HUI-DIALOG-EDIT-CARD' || tag === 'MWC-DIALOG') {
      return true;
    }
    if (node.getAttribute('role') === 'dialog') {
      const isOwn = ownContainers.some((el) => el && (el === node || el.contains(node)));
      if (!isOwn) return true;
    }
  }
  return false;
};

const isNativeCardEnterTarget = (ev: KeyboardEvent): boolean => {
  const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const role = node.getAttribute('data-slc-role');
    if (role === 'panic' || role === 'panic-cancel' || role === 'modal-close') return true;
  }
  return false;
};

export interface SentinelleLovelaceCardProps {
  system: AlarmSystemState | null;
  variant?: LovelaceCardVariant;
  theme?: LovelaceCardTheme;
  title?: string;
  zoneId?: string;
  onPinAction: (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => Promise<void>;
  onPanic: () => Promise<void>;
  busy?: boolean;
  error?: string | null;
  onClearError?: () => void;
}

interface StateVisual {
  accent: string;
  accentSoftDark: string;
  accentSoftLight: string;
  glowDark: string;
  glowLight: string;
  ringBgDark: string;
  ringBgLight: string;
  labelKey: string;
  icon: React.FC<{ className?: string }>;
}

const STATE_VISUALS: Record<AlarmState, StateVisual> = {
  disarmed: {
    accent: '#10B981',
    accentSoftDark: 'rgba(16, 185, 129, 0.16)',
    accentSoftLight: 'rgba(16, 185, 129, 0.11)',
    glowDark: 'rgba(16, 185, 129, 0.16)',
    glowLight: 'rgba(16, 185, 129, 0.08)',
    ringBgDark: 'rgba(16, 185, 129, 0.22)',
    ringBgLight: 'rgba(16, 185, 129, 0.18)',
    labelKey: 'lovelaceCard.stateDisarmed',
    icon: ShieldOff,
  },
  armed_home: {
    accent: '#0EA5E9',
    accentSoftDark: 'rgba(14, 165, 233, 0.17)',
    accentSoftLight: 'rgba(14, 165, 233, 0.11)',
    glowDark: 'rgba(14, 165, 233, 0.18)',
    glowLight: 'rgba(14, 165, 233, 0.08)',
    ringBgDark: 'rgba(14, 165, 233, 0.24)',
    ringBgLight: 'rgba(14, 165, 233, 0.2)',
    labelKey: 'lovelaceCard.stateArmedHome',
    icon: Home,
  },
  armed_away: {
    accent: '#6366F1',
    accentSoftDark: 'rgba(99, 102, 241, 0.20)',
    accentSoftLight: 'rgba(99, 102, 241, 0.11)',
    glowDark: 'rgba(99, 102, 241, 0.20)',
    glowLight: 'rgba(99, 102, 241, 0.08)',
    ringBgDark: 'rgba(99, 102, 241, 0.26)',
    ringBgLight: 'rgba(99, 102, 241, 0.2)',
    labelKey: 'lovelaceCard.stateArmedAway',
    icon: Shield,
  },
  armed_night: {
    accent: '#818CF8',
    accentSoftDark: 'rgba(129, 140, 248, 0.18)',
    accentSoftLight: 'rgba(99, 102, 241, 0.10)',
    glowDark: 'rgba(129, 140, 248, 0.18)',
    glowLight: 'rgba(99, 102, 241, 0.07)',
    ringBgDark: 'rgba(129, 140, 248, 0.26)',
    ringBgLight: 'rgba(99, 102, 241, 0.2)',
    labelKey: 'lovelaceCard.stateArmedNight',
    icon: Moon,
  },
  partially_armed: {
    accent: '#F59E0B',
    accentSoftDark: 'rgba(245, 158, 11, 0.18)',
    accentSoftLight: 'rgba(245, 158, 11, 0.12)',
    glowDark: 'rgba(245, 158, 11, 0.20)',
    glowLight: 'rgba(245, 158, 11, 0.10)',
    ringBgDark: 'rgba(245, 158, 11, 0.28)',
    ringBgLight: 'rgba(245, 158, 11, 0.22)',
    labelKey: 'lovelaceCard.statePartiallyArmed',
    icon: Shield,
  },
  arming: {
    accent: '#F59E0B',
    accentSoftDark: 'rgba(245, 158, 11, 0.18)',
    accentSoftLight: 'rgba(245, 158, 11, 0.12)',
    glowDark: 'rgba(245, 158, 11, 0.20)',
    glowLight: 'rgba(245, 158, 11, 0.10)',
    ringBgDark: 'rgba(245, 158, 11, 0.28)',
    ringBgLight: 'rgba(245, 158, 11, 0.22)',
    labelKey: 'lovelaceCard.stateArming',
    icon: Clock,
  },
  pending: {
    accent: '#F59E0B',
    accentSoftDark: 'rgba(245, 158, 11, 0.20)',
    accentSoftLight: 'rgba(245, 158, 11, 0.14)',
    glowDark: 'rgba(245, 158, 11, 0.22)',
    glowLight: 'rgba(245, 158, 11, 0.12)',
    ringBgDark: 'rgba(245, 158, 11, 0.3)',
    ringBgLight: 'rgba(245, 158, 11, 0.24)',
    labelKey: 'lovelaceCard.statePending',
    icon: Clock,
  },
  triggered: {
    accent: '#EF4444',
    accentSoftDark: 'rgba(239, 68, 68, 0.24)',
    accentSoftLight: 'rgba(239, 68, 68, 0.14)',
    glowDark: 'rgba(239, 68, 68, 0.28)',
    glowLight: 'rgba(239, 68, 68, 0.14)',
    ringBgDark: 'rgba(239, 68, 68, 0.38)',
    ringBgLight: 'rgba(239, 68, 68, 0.28)',
    labelKey: 'lovelaceCard.stateTriggered',
    icon: Siren,
  },
};

const MODE_META: Array<{
  key: CardTargetAction;
  labelKey: string;
  promptKey: string;
  icon: React.FC<{ className?: string }>;
  accent: string;
}> = [
  {
    key: 'disarmed',
    labelKey: 'lovelaceCard.modeDisarmed',
    promptKey: 'lovelaceCard.promptDisarm',
    icon: ShieldOff,
    accent: '#10B981',
  },
  {
    key: 'armed_home',
    labelKey: 'lovelaceCard.modeHome',
    promptKey: 'lovelaceCard.promptArmHome',
    icon: Home,
    accent: '#0EA5E9',
  },
  {
    key: 'armed_away',
    labelKey: 'lovelaceCard.modeAway',
    promptKey: 'lovelaceCard.promptArmAway',
    icon: Shield,
    accent: '#6366F1',
  },
  {
    key: 'armed_night',
    labelKey: 'lovelaceCard.modeNight',
    promptKey: 'lovelaceCard.promptArmNight',
    icon: Moon,
    accent: '#818CF8',
  },
];

const KEY_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const MAX_PIN = 8;
const MIN_PIN = 4;

const CARD_KEYFRAMES = `
@keyframes slc-shake {
  0%, 100% { transform: translateX(0); }
  18% { transform: translateX(-7px); }
  36% { transform: translateX(6px); }
  54% { transform: translateX(-4px); }
  72% { transform: translateX(3px); }
}
@keyframes slc-dot-pop {
  0% { transform: scale(0.65); opacity: 0.4; }
  65% { transform: scale(1.18); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes slc-sheet-in {
  0% { transform: translateY(16px) scale(0.96); opacity: 0; }
  100% { transform: translateY(0) scale(1); opacity: 1; }
}
@keyframes slc-backdrop-in {
  0% { opacity: 0; }
  100% { opacity: 1; }
}
@keyframes slc-panic-drain {
  0% { transform: scaleX(1); }
  100% { transform: scaleX(0); }
}
.slc-shake { animation: slc-shake 340ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both; }
.slc-dot-pop { animation: slc-dot-pop 170ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.slc-sheet-in { animation: slc-sheet-in 210ms cubic-bezier(0.16, 1, 0.3, 1) both; }
.slc-backdrop-in { animation: slc-backdrop-in 160ms ease-out both; }
.slc-panic-drain { transform-origin: left center; animation: slc-panic-drain 4000ms linear forwards; }
`;

interface OpticalDialProps {
  visual: StateVisual;
  isDark: boolean;
  progress: number | null; // 0..1 when counting down, null otherwise
  size?: number;
  alarmState: AlarmState;
}

const OpticalDial: React.FC<OpticalDialProps> = ({
  visual,
  isDark,
  progress,
  size = 56,
  alarmState,
}) => {
  const Icon = visual.icon;
  const r = 24;
  const circumference = 2 * Math.PI * r;
  const dashOffset =
    progress !== null ? circumference * (1 - Math.max(0, Math.min(1, progress))) : 0;

  // 24 subtle watchmaker dial ticks around the optical perimeter
  const ticks = useMemo(() => {
    const arr: Array<{ x1: number; y1: number; x2: number; y2: number; major: boolean }> = [];
    for (let i = 0; i < 24; i++) {
      const angle = (i * 15 - 90) * (Math.PI / 180);
      const major = i % 6 === 0;
      const rIn = major ? 26.2 : 27;
      const rOut = 28.8;
      arr.push({
        x1: 30 + Math.cos(angle) * rIn,
        y1: 30 + Math.sin(angle) * rIn,
        x2: 30 + Math.cos(angle) * rOut,
        y2: 30 + Math.sin(angle) * rOut,
        major,
      });
    }
    return arr;
  }, []);

  const tickStroke = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)';
  const trackStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  const isUrgent = alarmState === 'triggered';

  return (
    <div
      className="relative shrink-0 flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 60 60"
        className="w-full h-full"
        aria-hidden="true"
      >
        {/* Outer precision ticks */}
        {ticks.map((tk, idx) => (
          <line
            key={idx}
            x1={tk.x1}
            y1={tk.y1}
            x2={tk.x2}
            y2={tk.y2}
            stroke={tk.major ? visual.accent : tickStroke}
            strokeWidth={tk.major ? 1.5 : 0.9}
            strokeLinecap="round"
            opacity={tk.major ? 0.72 : 0.75}
          />
        ))}
        {/* Inner optical track */}
        <circle
          cx="30"
          cy="30"
          r={r}
          fill={isDark ? visual.accentSoftDark : visual.accentSoftLight}
          stroke={trackStroke}
          strokeWidth="2.2"
        />
        {/* Active hairline / countdown arc */}
        <circle
          cx="30"
          cy="30"
          r={r}
          fill="none"
          stroke={visual.accent}
          strokeWidth={progress !== null || isUrgent ? 2.8 : 1.9}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={progress !== null ? dashOffset : 0}
          transform="rotate(-90 30 30)"
          opacity={progress !== null ? 0.98 : isUrgent ? 0.95 : 0.78}
          style={{ transition: 'stroke-dashoffset 320ms linear, stroke 200ms ease' }}
        />
      </svg>
      <span
        className="absolute inset-0 flex items-center justify-center"
        style={{ color: visual.accent }}
      >
        <Icon className={size >= 52 ? 'w-5 h-5' : 'w-[18px] h-[18px]'} />
      </span>
    </div>
  );
};

interface KeypadSurfaceProps {
  pin: string;
  targetAction: CardTargetAction;
  isDark: boolean;
  busy: boolean;
  error: string | null;
  shakeKey: number;
  onDigit: (d: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  onSubmit: () => void;
  compactHeader?: boolean;
}

const KeypadSurface: React.FC<KeypadSurfaceProps> = ({
  pin,
  targetAction,
  isDark,
  busy,
  error,
  shakeKey,
  onDigit,
  onBackspace,
  onClear,
  onSubmit,
  compactHeader = false,
}) => {
  const { t } = useI18n();
  const meta = MODE_META.find((m) => m.key === targetAction) || MODE_META[0];
  const ready = pin.length >= MIN_PIN;

  const keyBg = isDark
    ? 'bg-white/[0.05] hover:bg-white/[0.10] text-slate-50 border-white/[0.07]'
    : 'bg-slate-900/[0.04] hover:bg-slate-900/[0.08] text-slate-900 border-slate-900/[0.07]';
  const utilBg = isDark
    ? 'bg-white/[0.03] hover:bg-white/[0.08] text-slate-300 border-white/[0.06]'
    : 'bg-slate-900/[0.03] hover:bg-slate-900/[0.07] text-slate-600 border-slate-900/[0.06]';

  const keyShadow = isDark
    ? { boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)' }
    : { boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.85)' };

  return (
    <div className="w-full">
      {/* Optical PIN slots display */}
      <div
        key={shakeKey}
        className={`relative flex flex-col items-center justify-center rounded-2xl border px-4 py-3 mb-3.5 transition-colors duration-200 ${
          error
            ? isDark
              ? 'border-red-500/45 bg-red-500/[0.08]'
              : 'border-red-400/70 bg-red-50'
            : isDark
              ? 'border-white/[0.07] bg-black/25'
              : 'border-slate-900/[0.08] bg-slate-100/80'
        } ${shakeKey > 0 && error ? 'slc-shake' : ''}`}
      >
        <div className="flex items-center justify-center gap-2.5 h-5" aria-live="polite">
          {Array.from({ length: MAX_PIN }).map((_, idx) => {
            const filled = idx < pin.length;
            const required = idx < MIN_PIN;
            return (
              <span
                key={`${idx}-${filled ? 'f' : 'e'}`}
                className={`block rounded-full transition-all duration-150 ${
                  filled ? 'slc-dot-pop' : ''
                }`}
                style={{
                  width: filled ? 11 : required ? 8 : 6,
                  height: filled ? 11 : required ? 8 : 6,
                  backgroundColor: filled
                    ? error
                      ? '#EF4444'
                      : meta.accent
                    : isDark
                      ? required
                        ? 'rgba(255,255,255,0.22)'
                        : 'rgba(255,255,255,0.10)'
                      : required
                        ? 'rgba(15,23,42,0.22)'
                        : 'rgba(15,23,42,0.10)',
                  boxShadow:
                    filled && !error ? `0 0 10px ${meta.accent}66` : undefined,
                }}
              />
            );
          })}
        </div>

        <div className="mt-1.5 h-4 flex items-center justify-center gap-2">
          {error ? (
            <span
              className={`text-[11px] font-medium truncate max-w-full ${
                isDark ? 'text-red-300' : 'text-red-600'
              }`}
            >
              {error}
            </span>
          ) : (
            <span
              className={`text-[11px] truncate max-w-full ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {pin.length === 0
                ? compactHeader
                  ? t('lovelaceCard.enterPinHint')
                  : `${t('lovelaceCard.promptFor')} ${t(meta.labelKey)}`
                : `${pin.length}/${MAX_PIN}`}
            </span>
          )}
          {pin.length > 0 && !busy && (
            <button
              type="button"
              onClick={onClear}
              className={`text-[11px] font-medium underline underline-offset-2 transition-colors whitespace-nowrap shrink-0 ${
                isDark
                  ? 'text-slate-400 hover:text-slate-200'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {t('lovelaceCard.clear')}
            </button>
          )}
        </div>
      </div>

      {/* 3x4 tactile keypad grid */}
      <div className="grid grid-cols-3 gap-2.5">
        {KEY_DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={busy}
            onClick={() => onDigit(digit)}
            style={keyShadow}
            className={`h-14 rounded-2xl border font-mono text-[21px] font-semibold tabular-nums flex items-center justify-center select-none transition-all duration-120 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 disabled:opacity-50 ${keyBg}`}
          >
            {digit}
          </button>
        ))}

        {/* Backspace */}
        <button
          type="button"
          disabled={busy || pin.length === 0}
          onClick={onBackspace}
          aria-label={t('lovelaceCard.clear')}
          style={keyShadow}
          className={`h-14 rounded-2xl border flex items-center justify-center select-none transition-all duration-120 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 disabled:opacity-35 ${utilBg}`}
        >
          <Delete className="w-5 h-5" />
        </button>

        {/* Zero */}
        <button
          type="button"
          disabled={busy}
          onClick={() => onDigit('0')}
          style={keyShadow}
          className={`h-14 rounded-2xl border font-mono text-[21px] font-semibold tabular-nums flex items-center justify-center select-none transition-all duration-120 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 disabled:opacity-50 ${keyBg}`}
        >
          0
        </button>

        {/* Confirm / Enter */}
        <button
          type="button"
          disabled={busy || !ready}
          onClick={onSubmit}
          aria-label={t('lovelaceCard.confirm')}
          style={
            ready
              ? {
                  backgroundColor: meta.accent,
                  borderColor: 'transparent',
                  boxShadow: `0 6px 18px -6px ${meta.accent}AA, inset 0 1px 0 rgba(255,255,255,0.28)`,
                }
              : keyShadow
          }
          className={`h-14 rounded-2xl border flex items-center justify-center select-none transition-all duration-150 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:cursor-not-allowed ${
            ready
              ? 'text-white hover:brightness-110'
              : `${utilBg} opacity-40`
          }`}
        >
          {busy ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <Check className="w-5 h-5 stroke-[2.5]" />
          )}
        </button>
      </div>
    </div>
  );
};

export const SentinelleLovelaceCard: React.FC<SentinelleLovelaceCardProps> = ({
  system,
  variant = 'keypad',
  theme = 'dark',
  title,
  zoneId,
  onPinAction,
  onPanic,
  busy = false,
  error = null,
  onClearError,
}) => {
  const { t } = useI18n();
  const isDark = theme === 'dark';
  const isScopedZone = Boolean(zoneId && zoneId !== 'global');
  const zoneEntry = useMemo(() => {
    if (!isScopedZone || !zoneId) return null;
    if (system?.zoneStates && system.zoneStates[zoneId]) {
      return system.zoneStates[zoneId];
    }
    const meta = system?.zonesAndPersons?.alarmZones?.find((z) => z.id === zoneId);
    if (meta) {
      return {
        id: meta.id,
        name: meta.name,
        alarmState: 'disarmed' as AlarmState,
        targetMode: null,
        countdownRemaining: 0,
        triggerReason: null,
        lastUpdatedAt: '',
      };
    }
    return null;
  }, [isScopedZone, system?.zoneStates, system?.zonesAndPersons?.alarmZones, zoneId]);

  const effectiveTitle = title || (zoneEntry ? zoneEntry.name : undefined);
  const alarmState: AlarmState = isScopedZone
    ? zoneEntry?.alarmState || 'disarmed'
    : system?.alarmState || 'disarmed';
  const targetMode: ArmMode | null = isScopedZone
    ? zoneEntry?.targetMode ?? null
    : system?.targetMode ?? null;
  const countdownRemaining = isScopedZone
    ? zoneEntry?.countdownRemaining ?? 0
    : system?.countdownRemaining ?? 0;
  const visual = STATE_VISUALS[alarmState] || STATE_VISUALS.disarmed;

  const defaultTarget = useMemo<CardTargetAction>(() => {
    if (alarmState === 'disarmed') return 'armed_away';
    return 'disarmed';
  }, [alarmState]);

  const [pin, setPin] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<CardTargetAction>(defaultTarget);
  const [modalOpen, setModalOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [panicArmed, setPanicArmed] = useState(false);
  const [panicSent, setPanicSent] = useState(false);
  const panicTimerRef = useRef<number | null>(null);
  const panicSentTimerRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef('');
  const keypadInstanceIdRef = useRef<string>('');
  if (!keypadInstanceIdRef.current) {
    keypadIdSeq += 1;
    keypadInstanceIdRef.current = `slc-kp-${keypadIdSeq}`;
  }

  const updatePin = useCallback((next: string) => {
    pinRef.current = next;
    setPin(next);
  }, []);

  // Register inline keypad instances so physical keyboard works immediately
  // when there is a single keypad card, or routes cleanly to the last interacted card.
  useEffect(() => {
    if (variant !== 'keypad') return;
    const id = keypadInstanceIdRef.current;
    mountedKeypadIds.add(id);
    if (!lastActiveKeypadId || !mountedKeypadIds.has(lastActiveKeypadId)) {
      lastActiveKeypadId = id;
    }
    return () => {
      mountedKeypadIds.delete(id);
      if (lastActiveKeypadId === id) {
        lastActiveKeypadId = mountedKeypadIds.values().next().value ?? null;
      }
    };
  }, [variant]);

  // Move focus into the compact PIN dialog when opened so Escape/Enter work cleanly.
  useEffect(() => {
    if (variant === 'compact' && modalOpen) {
      const raf = window.requestAnimationFrame(() => {
        modalRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [modalOpen, variant]);

  // Keep target aligned with current alarm state when alarm state actually changes
  // (do not override the user's selected mode when clearing/retyping the PIN).
  useEffect(() => {
    if (variant === 'keypad') {
      setSelectedTarget(defaultTarget);
    }
  }, [defaultTarget, variant]);

  useEffect(() => {
    if (error) {
      setShakeKey((k) => k + 1);
    }
  }, [error]);

  useEffect(() => {
    return () => {
      if (panicTimerRef.current !== null) window.clearTimeout(panicTimerRef.current);
      if (panicSentTimerRef.current !== null) window.clearTimeout(panicSentTimerRef.current);
    };
  }, []);

  const displayError = localError || error;

  const clearErrors = useCallback(() => {
    if (localError) setLocalError(null);
    if (error && onClearError) onClearError();
  }, [error, localError, onClearError]);

  const submitForTarget = useCallback(
    async (target: CardTargetAction, code: string) => {
      if (busy) return;
      if (code.length < MIN_PIN) {
        setLocalError(t('lovelaceCard.minDigitsError'));
        setShakeKey((k) => k + 1);
        return;
      }
      clearErrors();
      try {
        if (target === 'disarmed') {
          await onPinAction('disarm', code);
        } else {
          await onPinAction('arm', code, target);
        }
        updatePin('');
        if (variant === 'compact') {
          setModalOpen(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : t('lovelaceCard.invalidPin');
        setLocalError(msg);
        setShakeKey((k) => k + 1);
        updatePin('');
      }
    },
    [busy, clearErrors, onPinAction, t, updatePin, variant]
  );

  const handleDigit = useCallback(
    (d: string) => {
      if (busy) return;
      clearErrors();
      if (pinRef.current.length >= MAX_PIN) return;
      updatePin(pinRef.current + d);
    },
    [busy, clearErrors, updatePin]
  );

  const handleBackspace = useCallback(() => {
    clearErrors();
    if (pinRef.current.length === 0) return;
    updatePin(pinRef.current.slice(0, -1));
  }, [clearErrors, updatePin]);

  const handleClear = useCallback(() => {
    clearErrors();
    updatePin('');
  }, [clearErrors, updatePin]);

  const handleModeClick = useCallback(
    (mode: CardTargetAction) => {
      if (busy) return;
      clearErrors();
      lastActiveKeypadId = keypadInstanceIdRef.current;
      setSelectedTarget(mode);
      if (variant === 'compact') {
        updatePin('');
        setModalOpen(true);
        return;
      }
      // In inline keypad mode: if PIN is already complete, submit directly on mode tap
      if (pinRef.current.length >= MIN_PIN) {
        void submitForTarget(mode, pinRef.current);
      }
    },
    [busy, clearErrors, submitForTarget, updatePin, variant]
  );

  const handleCloseModal = useCallback(() => {
    setModalOpen(false);
    updatePin('');
    clearErrors();
  }, [clearErrors, updatePin]);

  const handlePanicClick = useCallback(async () => {
    if (!panicArmed) {
      setPanicArmed(true);
      if (panicTimerRef.current !== null) window.clearTimeout(panicTimerRef.current);
      panicTimerRef.current = window.setTimeout(() => {
        setPanicArmed(false);
        panicTimerRef.current = null;
      }, 4000);
      return;
    }
    if (panicTimerRef.current !== null) {
      window.clearTimeout(panicTimerRef.current);
      panicTimerRef.current = null;
    }
    setPanicArmed(false);
    try {
      await onPanic();
      setPanicSent(true);
      if (panicSentTimerRef.current !== null) window.clearTimeout(panicSentTimerRef.current);
      panicSentTimerRef.current = window.setTimeout(() => {
        setPanicSent(false);
        panicSentTimerRef.current = null;
      }, 2800);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : t('nav.actionImpossible'));
    }
  }, [onPanic, panicArmed, t]);

  const cancelPanic = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (panicTimerRef.current !== null) {
      window.clearTimeout(panicTimerRef.current);
      panicTimerRef.current = null;
    }
    setPanicArmed(false);
  }, []);

  // Physical keyboard support (Shadow DOM safe): works inside compact modal,
  // when the inline keypad card is focused, or automatically on the sole/last-interacted keypad card.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (variant === 'compact' && !modalOpen) return;

      const ownContainers =
        variant === 'compact' ? [cardRef.current, modalRef.current] : [cardRef.current];
      if (isEditableOrForeignDialog(ev, ownContainers)) return;

      if (variant === 'keypad') {
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
        const focusedInsideCard = Boolean(cardRef.current && path.includes(cardRef.current));
        if (focusedInsideCard) {
          lastActiveKeypadId = keypadInstanceIdRef.current;
        } else {
          const isOnlyCard = mountedKeypadIds.size === 1;
          const isLastActive = lastActiveKeypadId === keypadInstanceIdRef.current;
          if (!isOnlyCard && !isLastActive) return;
        }
      }

      const digit = extractCardDigit(ev);
      if (digit !== null) {
        if (busy) return;
        ev.preventDefault();
        ev.stopPropagation();
        handleDigit(digit);
      } else if (ev.key === 'Backspace') {
        if (pinRef.current.length === 0 && variant === 'keypad') return;
        ev.preventDefault();
        ev.stopPropagation();
        handleBackspace();
      } else if (ev.key === 'Enter' || ev.code === 'NumpadEnter') {
        if (isNativeCardEnterTarget(ev)) return;
        const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
        const focusedInsideOwn = ownContainers.some((el) => el && path.includes(el));
        if (pinRef.current.length >= MIN_PIN && !busy) {
          if (ev.repeat) {
            ev.preventDefault();
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          void submitForTarget(selectedTarget, pinRef.current);
        } else if (focusedInsideOwn && (modalOpen || pinRef.current.length > 0)) {
          ev.preventDefault();
          ev.stopPropagation();
          if (pinRef.current.length > 0) {
            void submitForTarget(selectedTarget, pinRef.current);
          }
        }
      } else if (ev.key === 'Escape') {
        if (variant === 'compact' && modalOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          handleCloseModal();
        } else if (pinRef.current.length > 0) {
          ev.preventDefault();
          ev.stopPropagation();
          handleClear();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    busy,
    handleBackspace,
    handleClear,
    handleCloseModal,
    handleDigit,
    modalOpen,
    selectedTarget,
    submitForTarget,
    variant,
  ]);

  // Compute radial countdown progress during arming/pending
  const countdownProgress = useMemo<number | null>(() => {
    if (!system) return null;
    if (alarmState === 'arming' && system.exitDelaySec > 0) {
      return countdownRemaining / system.exitDelaySec;
    }
    if (alarmState === 'pending' && system.entryDelaySec > 0) {
      return countdownRemaining / system.entryDelaySec;
    }
    return null;
  }, [alarmState, countdownRemaining, system]);

  const openSensorCount = useMemo(() => {
    if (!system?.sensors) return 0;
    return system.sensors.filter(
      (s) =>
        (!isScopedZone || s.zoneId === zoneId) &&
        !s.bypassed &&
        (s.triggered || s.tampered)
    ).length;
  }, [isScopedZone, system?.sensors, zoneId]);

  // Quiet single metadata line below state title
  const metaText = useMemo(() => {
    if (!system) return t('lovelaceCard.loading');
    if (alarmState === 'triggered') {
      const trigZone = isScopedZone ? effectiveTitle : system.triggerZoneName;
      return trigZone
        ? `${t('lovelaceCard.zonePrefix')} : ${trigZone}`
        : effectiveTitle || t('lovelaceCard.defaultTitle');
    }
    if (alarmState === 'arming' || alarmState === 'pending') {
      return `${countdownRemaining} ${t('lovelaceCard.secondsShort')}`;
    }
    if (openSensorCount > 0) {
      return t('lovelaceCard.openSensors').replace('{count}', String(openSensorCount));
    }
    if (alarmState === 'disarmed') {
      return t('lovelaceCard.ready');
    }
    return effectiveTitle || t('lovelaceCard.defaultTitle');
  }, [
    alarmState,
    countdownRemaining,
    effectiveTitle,
    isScopedZone,
    openSensorCount,
    system,
    t,
  ]);

  const activeModalMeta = MODE_META.find((m) => m.key === selectedTarget) || MODE_META[0];
  const ActiveModalIcon = activeModalMeta.icon;

  const isModeDisabled = (key: CardTargetAction) => {
    if (key === 'disarmed' || !system?.armModeConfigs) return false;
    return system.armModeConfigs[key]?.enabled === false;
  };

  // Surface styling tokens (no nested card borders, single-elevation architectural shell)
  const shellStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#0C1016',
        backgroundImage: `radial-gradient(120% 65% at 18% 0%, ${visual.glowDark} 0%, rgba(12,16,22,0) 62%)`,
        borderColor:
          alarmState === 'triggered' ? 'rgba(239, 68, 68, 0.50)' : 'rgba(255,255,255,0.08)',
        boxShadow:
          alarmState === 'triggered'
            ? '0 22px 48px -20px rgba(239, 68, 68, 0.45), inset 0 1px 0 rgba(255,255,255,0.08)'
            : '0 24px 52px -26px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255,255,255,0.08)',
      }
    : {
        backgroundColor: '#FFFFFF',
        backgroundImage: `radial-gradient(120% 65% at 18% 0%, ${visual.glowLight} 0%, rgba(255,255,255,0) 64%)`,
        borderColor:
          alarmState === 'triggered' ? 'rgba(239, 68, 68, 0.45)' : 'rgba(15,23,42,0.09)',
        boxShadow:
          alarmState === 'triggered'
            ? '0 20px 44px -20px rgba(239, 68, 68, 0.28), inset 0 1px 0 rgba(255,255,255,0.9)'
            : '0 20px 44px -26px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255,255,255,0.95)',
      };

  return (
    <>
      <style>{CARD_KEYFRAMES}</style>

      <div
        ref={cardRef}
        tabIndex={variant === 'keypad' ? 0 : undefined}
        onPointerDownCapture={() => {
          if (variant === 'keypad') {
            lastActiveKeypadId = keypadInstanceIdRef.current;
          }
        }}
        onFocusCapture={() => {
          if (variant === 'keypad') {
            lastActiveKeypadId = keypadInstanceIdRef.current;
          }
        }}
        style={shellStyle}
        className={`relative w-full rounded-[28px] border transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 ${
          variant === 'compact' ? 'p-4 sm:p-5' : 'p-5 sm:p-6'
        } ${isDark ? 'text-slate-50' : 'text-slate-900'}`}
      >
        {/* Header: Optical State Dial + clean unboxed typography */}
        <div
          className={`flex items-center gap-3.5 ${
            variant === 'compact' ? 'mb-4' : 'mb-5'
          }`}
        >
          <OpticalDial
            visual={visual}
            isDark={isDark}
            progress={countdownProgress}
            size={variant === 'compact' ? 50 : 58}
            alarmState={alarmState}
          />
          <div className="min-w-0 flex-1">
            <h2
              className={`font-semibold tracking-tight leading-tight text-balance ${
                variant === 'compact' ? 'text-[17px]' : 'text-[19px]'
              } ${isDark ? 'text-slate-50' : 'text-slate-900'}`}
            >
              {t(visual.labelKey)}
            </h2>
            <p
              className={`mt-0.5 text-[12px] tabular-nums truncate ${
                alarmState === 'triggered'
                  ? isDark
                    ? 'text-red-300 font-medium'
                    : 'text-red-600 font-medium'
                  : isDark
                    ? 'text-slate-400'
                    : 'text-slate-500'
              }`}
            >
              {metaText}
            </p>
          </div>
          {effectiveTitle && effectiveTitle !== t('lovelaceCard.defaultTitle') && (
            <span
              className={`text-[11px] font-medium truncate max-w-[120px] shrink-0 ${
                isDark ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {effectiveTitle}
            </span>
          )}
        </div>

        {/* Sculpted 4-mode dock */}
        <div
          className={`grid grid-cols-4 gap-2 ${
            variant === 'compact' ? 'mb-3.5' : 'mb-4'
          }`}
          role="group"
          aria-label={effectiveTitle || t('lovelaceCard.defaultTitle')}
        >
          {MODE_META.map((mode) => {
            const Icon = mode.icon;
            const isActiveState =
              alarmState === mode.key ||
              (alarmState === 'arming' && targetMode === mode.key) ||
              (alarmState === 'pending' && targetMode === mode.key);
            const isSelectedTarget = variant === 'keypad' && selectedTarget === mode.key;
            const disabled = isModeDisabled(mode.key) || busy;

            const btnStyle: React.CSSProperties = isActiveState
              ? {
                  backgroundColor: isDark
                    ? `${mode.accent}2B`
                    : `${mode.accent}1A`,
                  borderColor: `${mode.accent}85`,
                  color: isDark ? '#FFFFFF' : '#0F172A',
                  boxShadow: `inset 0 1px 0 rgba(255,255,255,${isDark ? '0.14' : '0.7'}), 0 6px 16px -8px ${mode.accent}99`,
                }
              : isSelectedTarget
                ? {
                    backgroundColor: isDark
                      ? 'rgba(255,255,255,0.08)'
                      : 'rgba(15,23,42,0.06)',
                    borderColor: `${mode.accent}70`,
                    color: isDark ? '#F8FAFC' : '#0F172A',
                  }
                : {
                    backgroundColor: isDark
                      ? 'rgba(255,255,255,0.035)'
                      : 'rgba(15,23,42,0.03)',
                    borderColor: isDark
                      ? 'rgba(255,255,255,0.07)'
                      : 'rgba(15,23,42,0.07)',
                    color: isDark ? '#CBD5E1' : '#334155',
                  };

            return (
              <button
                key={mode.key}
                type="button"
                disabled={disabled}
                onClick={() => handleModeClick(mode.key)}
                aria-pressed={isActiveState}
                style={btnStyle}
                className={`group relative flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-1.5 select-none transition-all duration-150 ease-out active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 disabled:opacity-35 disabled:cursor-not-allowed ${
                  variant === 'compact' ? 'min-h-[68px] py-2.5' : 'min-h-[62px] py-2'
                }`}
              >
                <span
                  className="transition-transform duration-150 group-hover:scale-105"
                  style={{
                    color:
                      isActiveState || isSelectedTarget
                        ? mode.accent
                        : isDark
                          ? '#94A3B8'
                          : '#64748B',
                  }}
                >
                  <Icon className={variant === 'compact' ? 'w-5 h-5' : 'w-[18px] h-[18px]'} />
                </span>
                <span className="text-[11px] font-semibold leading-none whitespace-nowrap truncate max-w-full">
                  {t(mode.labelKey)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Inline keypad (only for 'keypad' variant) */}
        {variant === 'keypad' && (
          <div className="mb-3.5">
            <KeypadSurface
              pin={pin}
              targetAction={selectedTarget}
              isDark={isDark}
              busy={busy}
              error={displayError}
              shakeKey={shakeKey}
              onDigit={handleDigit}
              onBackspace={handleBackspace}
              onClear={handleClear}
              onSubmit={() => void submitForTarget(selectedTarget, pin)}
            />
          </div>
        )}

        {/* Panic button — safe 2-tap inline confirmation */}
        <button
          type="button"
          data-slc-role="panic"
          disabled={busy}
          onClick={() => void handlePanicClick()}
          className={`relative w-full min-h-[48px] rounded-2xl border overflow-hidden flex items-center justify-center gap-2 text-[13px] font-semibold tracking-wide transition-all duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/80 disabled:opacity-50 ${
            panicArmed || panicSent
              ? 'bg-red-600 hover:bg-red-500 border-red-500 text-white shadow-[0_10px_24px_-10px_rgba(239,68,68,0.85)]'
              : isDark
                ? 'bg-red-500/[0.11] hover:bg-red-500/[0.19] border-red-500/28 text-red-300'
                : 'bg-red-50 hover:bg-red-100 border-red-200 text-red-700'
          }`}
        >
          {panicArmed && (
            <span
              className="slc-panic-drain absolute bottom-0 left-0 right-0 h-[3px] bg-white/75"
              aria-hidden="true"
            />
          )}
          <Siren className="w-4 h-4 shrink-0" />
          <span className="whitespace-nowrap">
            {panicSent
              ? t('lovelaceCard.panicSent')
              : panicArmed
                ? t('lovelaceCard.panicConfirm')
                : t('lovelaceCard.panic')}
          </span>
          {panicArmed && (
            <span
              role="button"
              tabIndex={0}
              data-slc-role="panic-cancel"
              onClick={cancelPanic}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  cancelPanic(e as unknown as React.MouseEvent);
                }
              }}
              aria-label={t('lovelaceCard.cancel')}
              className="absolute right-2.5 w-7 h-7 rounded-xl bg-black/20 hover:bg-black/30 flex items-center justify-center transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
        </button>
      </div>

      {/* Compact-variant PIN Modal */}
      {variant === 'compact' && modalOpen && (
        <div
          className="slc-backdrop-in fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
          onClick={handleCloseModal}
          role="dialog"
          aria-modal="true"
          aria-label={t(activeModalMeta.promptKey)}
        >
          <div
            ref={modalRef}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: isDark ? '#0D1219' : '#FFFFFF',
              borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.10)',
              backgroundImage: `radial-gradient(120% 55% at 50% 0%, ${activeModalMeta.accent}${
                isDark ? '24' : '12'
              } 0%, transparent 65%)`,
              boxShadow: isDark
                ? '0 32px 72px -20px rgba(0,0,0,0.85), inset 0 1px 0 rgba(255,255,255,0.09)'
                : '0 28px 64px -20px rgba(15,23,42,0.32), inset 0 1px 0 rgba(255,255,255,0.95)',
            }}
            className={`slc-sheet-in relative w-full max-w-[340px] rounded-[28px] border p-5 focus:outline-none ${
              isDark ? 'text-slate-50' : 'text-slate-900'
            }`}
          >
            <div className="flex items-center gap-3 mb-4">
              <div
                className="w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: `${activeModalMeta.accent}${isDark ? '22' : '14'}`,
                  borderColor: `${activeModalMeta.accent}55`,
                  color: activeModalMeta.accent,
                }}
              >
                <ActiveModalIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[15px] font-semibold leading-tight truncate">
                  {t(activeModalMeta.promptKey)}
                </h3>
                <p
                  className={`text-[11px] truncate ${
                    isDark ? 'text-slate-400' : 'text-slate-500'
                  }`}
                >
                  {effectiveTitle || t('lovelaceCard.defaultTitle')}
                </p>
              </div>
              <button
                type="button"
                data-slc-role="modal-close"
                onClick={handleCloseModal}
                aria-label={t('lovelaceCard.close')}
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
                  isDark
                    ? 'text-slate-400 hover:text-white hover:bg-white/[0.08]'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-slate-900/[0.06]'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <KeypadSurface
              pin={pin}
              targetAction={selectedTarget}
              isDark={isDark}
              busy={busy}
              error={displayError}
              shakeKey={shakeKey}
              onDigit={handleDigit}
              onBackspace={handleBackspace}
              onClear={handleClear}
              onSubmit={() => void submitForTarget(selectedTarget, pin)}
              compactHeader
            />
          </div>
        </div>
      )}
    </>
  );
};
