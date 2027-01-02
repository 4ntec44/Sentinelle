import React, { useCallback, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from './App';
import {
  SentinelleLovelaceCard,
  type LovelaceCardTheme,
  type LovelaceCardVariant,
} from './components/SentinelleLovelaceCard';
import { I18nProvider, useI18n } from './translations';
import {
  dispatchHaApiCall,
  HaBridgeProvider,
  mapHaPayloadToAlarmState,
  readHaCatalogFromStates,
  type HaBridgeValue,
  type HassLike,
} from './services/haBridge';
import type { AlarmSystemState, ArmMode, LanguageCode } from './types/alarm';
import appCssRaw from './index.css?inline';

let globalStyleInjected = false;

function ensureGlobalShadowProperties(): void {
  if (globalStyleInjected || typeof document === 'undefined') return;
  globalStyleInjected = true;

  // CSS @property rules only register at the document root level (not inside Shadow DOM)
  const propertyMatches = appCssRaw.match(/@property\s+--[a-zA-Z0-9_-]+\s*\{[^}]*\}/g);
  if (propertyMatches && propertyMatches.length > 0) {
    const existing = document.querySelector('style[data-sentinelle-tw-props]');
    if (!existing) {
      const style = document.createElement('style');
      style.setAttribute('data-sentinelle-tw-props', '1');
      style.textContent = propertyMatches.join('\n');
      document.head.appendChild(style);
    }
  }
}

function buildShadowCss(isCard: boolean): string {
  // Map :root selectors to :host so Tailwind v4 CSS variables resolve inside Shadow DOM
  const scoped = appCssRaw
    .replace(/@charset[^;]+;/gi, '')
    .replace(/:root/g, ':host, :root');
  const hostBase = isCard
    ? `:host { display: block; width: 100%; font-family: var(--font-sans, system-ui, -apple-system, sans-serif); line-height: 1.5; -webkit-font-smoothing: antialiased; }`
    : `:host { display: block; width: 100%; min-height: 100vh; min-height: 100dvh; background: #f8fafc; font-family: var(--font-sans, system-ui, -apple-system, sans-serif); color: #0f172a; line-height: 1.5; -webkit-font-smoothing: antialiased; }`;
  return `${hostBase}\n${scoped}`;
}

interface SentinelleCardHostConfig {
  entity?: string;
  zone_id?: string;
  variant?: LovelaceCardVariant;
  theme?: LovelaceCardTheme;
  title?: string;
}

const SentinelleCardApp: React.FC<{
  bridge: HaBridgeValue;
  config: SentinelleCardHostConfig;
  defaultVariant: LovelaceCardVariant;
}> = ({ bridge, config, defaultVariant }) => {
  const [system, setSystem] = useState<AlarmSystemState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { setLanguage } = useI18n();
  const lastLangRef = React.useRef<LanguageCode | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void bridge.fetchState().then((next) => {
      if (active && next) setSystem(next);
    });
    const unsub = bridge.subscribeUpdates((next) => {
      if (active) setSystem(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [bridge]);

  useEffect(() => {
    if (system?.language && system.language !== lastLangRef.current) {
      lastLangRef.current = system.language;
      try {
        if (!localStorage.getItem('sentinelle_language')) {
          setLanguage(system.language);
        }
      } catch {
        setLanguage(system.language);
      }
    }
  }, [system?.language, setLanguage]);

  const resolvedZoneId = React.useMemo<string>(() => {
    if (typeof config.zone_id === 'string' && config.zone_id.trim()) {
      return config.zone_id.trim();
    }
    const eid = typeof config.entity === 'string' ? config.entity.trim() : '';
    if (eid) {
      const fromPayload = system?.zoneEntities?.find((ze) => ze.entityId === eid);
      if (fromPayload) return fromPayload.zoneId;
      const st = bridge.hass?.states?.[eid];
      const attrZid = st?.attributes?.zone_id;
      if (typeof attrZid === 'string' && attrZid.trim()) return attrZid.trim();
    }
    return 'global';
  }, [bridge.hass?.states, config.entity, config.zone_id, system?.zoneEntities]);

  const handlePinAction = useCallback(
    async (action: 'arm' | 'disarm', pin: string, mode?: ArmMode) => {
      setBusy(true);
      setError(null);
      try {
        const res =
          resolvedZoneId && resolvedZoneId !== 'global'
            ? action === 'arm'
              ? await bridge.callApi(`/api/zones/${encodeURIComponent(resolvedZoneId)}/arm`, {
                  pin,
                  mode: mode || 'armed_away',
                })
              : await bridge.callApi(`/api/zones/${encodeURIComponent(resolvedZoneId)}/disarm`, {
                  pin,
                })
            : await bridge.callApi('/api/alarm/pin-action', { action, pin, mode });
        if (res?.state) setSystem(res.state);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Code PIN invalide';
        setError(msg);
        throw new Error(msg);
      } finally {
        setBusy(false);
      }
    },
    [bridge, resolvedZoneId]
  );

  const handlePanic = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.callApi('/api/alarm/panic', {});
      if (res?.state) setSystem(res.state);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Action impossible';
      setError(msg);
      throw new Error(msg);
    } finally {
      setBusy(false);
    }
  }, [bridge]);

  const variant: LovelaceCardVariant =
    config.variant === 'compact' || config.variant === 'keypad'
      ? config.variant
      : defaultVariant;
  const theme: LovelaceCardTheme = config.theme === 'light' ? 'light' : 'dark';

  return (
    <SentinelleLovelaceCard
      system={system}
      variant={variant}
      theme={theme}
      zoneId={resolvedZoneId}
      title={typeof config.title === 'string' && config.title.trim() ? config.title.trim() : undefined}
      busy={busy}
      error={error || bridge.haError}
      onClearError={() => setError(null)}
      onPinAction={handlePinAction}
      onPanic={handlePanic}
    />
  );
};

class SentinelleCustomElementBase extends HTMLElement {
  private _shadow: ShadowRoot;
  private _mountNode: HTMLDivElement;
  private _root: Root | null = null;
  private _hass: HassLike | null = null;
  private _narrow: boolean | undefined = undefined;
  protected _config: SentinelleCardHostConfig = { entity: 'alarm_control_panel.sentinelle' };
  private _subscribers = new Set<(next: AlarmSystemState) => void>();
  private _lastState: AlarmSystemState | null = null;
  private _lastError: string | null = null;
  private _lastFetchAt = 0;
  private _fetching = false;
  private _unsubBus: (() => void) | null = null;
  private _unsubStateChanged: (() => void) | null = null;
  private _subscribedConn = false;
  private _retryTimer: number | null = null;
  protected _mode: 'panel' | 'card' = 'panel';
  protected _defaultVariant: LovelaceCardVariant = 'keypad';

  constructor(mode: 'panel' | 'card', defaultVariant: LovelaceCardVariant = 'keypad') {
    super();
    this._mode = mode;
    this._defaultVariant = defaultVariant;
    if (mode === 'card') {
      this._config = {
        entity: 'alarm_control_panel.sentinelle',
        variant: defaultVariant,
        theme: 'dark',
      };
    }
    this._shadow = this.attachShadow({ mode: 'open' });
    this._mountNode = document.createElement('div');
    this._mountNode.className = 'sentinelle-root';
    this._mountNode.style.display = 'block';
    this._mountNode.style.width = '100%';

    try {
      ensureGlobalShadowProperties();
      const styleEl = document.createElement('style');
      styleEl.textContent = buildShadowCss(mode === 'card');
      this._shadow.appendChild(styleEl);
    } catch (err) {
      this._shadow.appendChild(this._mountNode);
      this._showFatalDomError(err);
      return;
    }

    this._shadow.appendChild(this._mountNode);
  }

  private _showFatalDomError(err: unknown): void {
    const box = document.createElement('div');
    box.style.cssText =
      'margin:16px;padding:16px 20px;border-radius:12px;border:1px solid #fecaca;background:#fef2f2;color:#991b1b;font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;';
    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.marginBottom = '6px';
    title.textContent = 'Sentinelle — Erreur d’initialisation';
    const msg = document.createElement('div');
    msg.style.fontSize = '12px';
    msg.textContent =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err || 'Erreur inconnue');
    box.appendChild(title);
    box.appendChild(msg);
    this._mountNode.replaceChildren(box);
  }

  connectedCallback(): void {
    try {
      if (!this._root) {
        this._root = createRoot(this._mountNode);
        this._renderReact();
      }
      this._ensureEventSubscriptions();
      if (this._hass) {
        void this._pullAndNotify();
      }
    } catch (err) {
      this._showFatalDomError(err);
    }
  }

  disconnectedCallback(): void {
    if (this._retryTimer !== null) {
      window.clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
    this._teardownEventSubscriptions();
    if (this._root) {
      this._root.unmount();
      this._root = null;
    }
    this._subscribers.clear();
  }

  setConfig(config: Record<string, unknown>): void {
    this._config = {
      entity: 'alarm_control_panel.sentinelle',
      ...(this._mode === 'card'
        ? { variant: this._defaultVariant, theme: 'dark' as LovelaceCardTheme }
        : {}),
      ...(config || {}),
    } as SentinelleCardHostConfig;
    this._renderReact();
  }

  getCardSize(): number {
    if (this._mode === 'panel') return 10;
    const v =
      this._config.variant === 'compact' || this._config.variant === 'keypad'
        ? this._config.variant
        : this._defaultVariant;
    return v === 'compact' ? 3 : 7;
  }

  set hass(hass: HassLike) {
    const firstHass = !this._hass && Boolean(hass);
    this._hass = hass;
    if (firstHass) {
      this._ensureEventSubscriptions();
      this._renderReact();
    }
    const now = Date.now();
    if (hass && (firstHass || !this._lastState || now - this._lastFetchAt > 1500)) {
      void this._pullAndNotify();
    }
  }

  get hass(): HassLike | null {
    return this._hass;
  }

  set narrow(value: boolean | undefined) {
    const next = typeof value === 'boolean' ? value : undefined;
    if (this._narrow !== next) {
      this._narrow = next;
      this._renderReact();
    }
  }

  get narrow(): boolean | undefined {
    return this._narrow;
  }

  private _teardownEventSubscriptions(): void {
    this._subscribedConn = false;
    if (this._unsubBus) {
      this._unsubBus();
      this._unsubBus = null;
    }
    if (this._unsubStateChanged) {
      this._unsubStateChanged();
      this._unsubStateChanged = null;
    }
  }

  private _ensureEventSubscriptions(): void {
    if (this._subscribedConn) return;
    const subscribeEvents = this._hass?.connection?.subscribeEvents;
    if (!subscribeEvents) return;
    this._subscribedConn = true;

    void subscribeEvents(
      () => {
        void this._pullAndNotify();
      },
      'sentinelle_state_updated'
    )
      .then((u) => {
        if (this._subscribedConn) this._unsubBus = u;
        else u();
      })
      .catch(() => {
        // Ignore if bus subscription unavailable
      });

    void subscribeEvents(
      (ev: unknown) => {
        const entityId = (ev as { data?: { entity_id?: string } })?.data?.entity_id;
        if (
          entityId &&
          (entityId === (this._config.entity || 'alarm_control_panel.sentinelle') ||
            entityId.startsWith('alarm_control_panel.sentinelle') ||
            entityId.startsWith('binary_sensor.') ||
            entityId.startsWith('person.') ||
            entityId.startsWith('camera.') ||
            entityId.startsWith('siren.'))
        ) {
          void this._pullAndNotify();
        }
      },
      'state_changed'
    )
      .then((u) => {
        if (this._subscribedConn) this._unsubStateChanged = u;
        else u();
      })
      .catch(() => {
        // Ignore if state_changed subscription unavailable
      });
  }

  private async _fetchMappedState(): Promise<AlarmSystemState | null> {
    if (!this._hass) return null;
    try {
      const raw = await this._hass.callWS<Record<string, unknown>>({
        type: 'sentinelle/get_state',
      });
      const mapped = mapHaPayloadToAlarmState(raw, this._hass);
      this._lastState = mapped;
      if (this._lastError) {
        this._lastError = null;
        this._renderReact();
      }
      return mapped;
    } catch (err: unknown) {
      const msg =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message)
          : err instanceof Error
            ? err.message
            : 'Connexion à Sentinelle impossible.';
      if (this._lastError !== msg) {
        this._lastError = msg;
        this._renderReact();
      }
      if (!this._lastState && this._retryTimer === null && this.isConnected) {
        this._retryTimer = window.setTimeout(() => {
          this._retryTimer = null;
          void this._pullAndNotify();
        }, 2500);
      }
      return null;
    }
  }

  private async _pullAndNotify(): Promise<void> {
    if (this._fetching || !this._hass) return;
    this._fetching = true;
    this._lastFetchAt = Date.now();
    try {
      const next = await this._fetchMappedState();
      if (next) {
        this._subscribers.forEach((cb) => cb(next));
      }
    } finally {
      this._fetching = false;
    }
  }

  private _createBridge(): HaBridgeValue {
    return {
      isHaEmbedded: true,
      mode: this._mode,
      hass: this._hass,
      narrow: this._narrow,
      toggleMenu:
        this._mode === 'panel'
          ? () => {
              this.dispatchEvent(
                new CustomEvent('hass-toggle-menu', {
                  bubbles: true,
                  composed: true,
                })
              );
            }
          : undefined,
      haError: this._lastError,
      fetchState: () => this._fetchMappedState(),
      callApi: async (url: string, body?: unknown, method = 'POST') => {
        if (!this._hass) {
          throw new Error('Home Assistant non prêt.');
        }
        return dispatchHaApiCall(this._hass, url, body, method);
      },
      getCatalogEntities: () => readHaCatalogFromStates(this._hass),
      subscribeUpdates: (onState: (next: AlarmSystemState) => void) => {
        this._subscribers.add(onState);
        if (this._lastState) {
          onState(this._lastState);
        }
        this._ensureEventSubscriptions();

        const timer = window.setInterval(() => {
          void this._pullAndNotify();
        }, 15000);

        return () => {
          this._subscribers.delete(onState);
          window.clearInterval(timer);
        };
      },
    };
  }

  private _renderReact(): void {
    if (!this._root) return;
    try {
      const bridge = this._createBridge();
      this._root.render(
        <React.StrictMode>
          <SentinelleErrorBoundary>
            <I18nProvider>
              <HaBridgeProvider value={bridge}>
                {this._mode === 'panel' ? (
                  <App />
                ) : (
                  <SentinelleCardApp
                    bridge={bridge}
                    config={this._config}
                    defaultVariant={this._defaultVariant}
                  />
                )}
              </HaBridgeProvider>
            </I18nProvider>
          </SentinelleErrorBoundary>
        </React.StrictMode>
      );
    } catch (err) {
      this._showFatalDomError(err);
    }
  }
}

class SentinelleErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 20,
            fontFamily: 'system-ui, sans-serif',
            color: '#991b1b',
            background: '#fef2f2',
            borderRadius: 12,
            border: '1px solid #fecaca',
            margin: 16,
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Erreur d’affichage Sentinelle</div>
          <div style={{ fontSize: 12 }}>{this.state.error.message}</div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Native Home Assistant Lovelace visual config editor
class SentinelleCardEditorElement extends HTMLElement {
  private _config: SentinelleCardHostConfig = {};
  private _hass: HassLike | null = null;
  private _shadow: ShadowRoot;
  private _domReady = false;
  private _lastOptionsKey = '';
  private _currentOptions: Array<{ entityId: string; zoneId: string; label: string }> = [];
  private _entitySelect: HTMLSelectElement | null = null;
  private _variantSelect: HTMLSelectElement | null = null;
  private _themeSelect: HTMLSelectElement | null = null;
  private _titleInput: HTMLInputElement | null = null;

  constructor() {
    super();
    this._shadow = this.attachShadow({ mode: 'open' });
  }

  connectedCallback(): void {
    this._ensureDom();
    this._syncControls();
  }

  set hass(hass: HassLike) {
    this._hass = hass;
    this._ensureDom();
    this._syncEntityOptions();
  }

  setConfig(config: SentinelleCardHostConfig): void {
    this._config = {
      entity: 'alarm_control_panel.sentinelle',
      variant: 'keypad',
      theme: 'dark',
      ...(config || {}),
    };
    this._ensureDom();
    this._syncControls();
  }

  private _getEntityOptions(): Array<{ entityId: string; zoneId: string; label: string }> {
    const found: Array<{ entityId: string; zoneId: string; label: string; isGlobal: boolean }> = [];
    const states = this._hass?.states || {};
    Object.entries(states).forEach(([eid, st]) => {
      if (!eid.startsWith('alarm_control_panel.')) return;
      const attrs = (st?.attributes || {}) as Record<string, unknown>;
      const isSentinelle =
        attrs.sentinelle_state !== undefined ||
        eid === 'alarm_control_panel.sentinelle' ||
        eid.startsWith('alarm_control_panel.sentinelle_');
      if (!isSentinelle) return;
      const isGlobal =
        attrs.is_global === true ||
        attrs.zone_id === 'global' ||
        eid === 'alarm_control_panel.sentinelle';
      const zoneId = isGlobal ? 'global' : String(attrs.zone_id || '');
      const friendly = String(
        attrs.friendly_name || (isGlobal ? 'Sentinelle (Globale)' : attrs.zone_name || eid)
      );
      found.push({
        entityId: eid,
        zoneId,
        label: isGlobal ? `${friendly} — Globale` : `${friendly}`,
        isGlobal,
      });
    });

    if (found.length === 0) {
      found.push({
        entityId: 'alarm_control_panel.sentinelle',
        zoneId: 'global',
        label: 'Sentinelle — Globale',
        isGlobal: true,
      });
    }

    found.sort((a, b) => {
      if (a.isGlobal !== b.isGlobal) return a.isGlobal ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
    return found;
  }

  private _emit(patch: Partial<SentinelleCardHostConfig>): void {
    this._config = { ...this._config, ...patch };
    this.dispatchEvent(
      new CustomEvent('config-changed', {
        detail: { config: { ...this._config } },
        bubbles: true,
        composed: true,
      })
    );
    this._syncControls();
  }

  private _ensureDom(): void {
    if (this._domReady) return;
    this._domReady = true;

    this._shadow.innerHTML = `
      <style>
        .wrap { display: grid; gap: 14px; font-family: system-ui, -apple-system, sans-serif; color: var(--primary-text-color, #1e293b); padding: 6px 0; }
        label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; }
        select, input {
          width: 100%; box-sizing: border-box;
          padding: 9px 12px; border-radius: 10px;
          border: 1px solid var(--divider-color, #cbd5e1);
          background: var(--card-background-color, #ffffff);
          color: var(--primary-text-color, #0f172a);
          font-size: 14px;
        }
        .hint { font-size: 12px; font-weight: 400; color: var(--secondary-text-color, #64748b); }
      </style>
      <div class="wrap">
        <label>
          Entité / Zone
          <select id="entity"></select>
          <span class="hint">Choisissez l’entité Globale ou une zone dédiée pour créer une carte par zone.</span>
        </label>
        <label>
          Style de carte
          <select id="variant">
            <option value="keypad">Clavier intégré (modes + PIN + Panic)</option>
            <option value="compact">Compacte (icônes + Panic, clavier au clic)</option>
          </select>
        </label>
        <label>
          Thème visuel
          <select id="theme">
            <option value="dark">Sombre — Obsidienne</option>
            <option value="light">Clair — Céramique</option>
          </select>
        </label>
        <label>
          Titre (optionnel)
          <input id="title" type="text" placeholder="Ex : Entrée principale" />
          <span class="hint">Laissez vide pour afficher le nom de la zone ou une carte ultra-épurée.</span>
        </label>
      </div>
    `;

    this._entitySelect = this._shadow.getElementById('entity') as HTMLSelectElement | null;
    this._variantSelect = this._shadow.getElementById('variant') as HTMLSelectElement | null;
    this._themeSelect = this._shadow.getElementById('theme') as HTMLSelectElement | null;
    this._titleInput = this._shadow.getElementById('title') as HTMLInputElement | null;

    this._entitySelect?.addEventListener('change', (e) => {
      const sel = e.target as HTMLSelectElement;
      const val = sel.value;
      const opt = this._currentOptions.find((o) => o.entityId === val);
      this._emit({
        entity: val,
        zone_id: opt?.zoneId && opt.zoneId !== 'global' ? opt.zoneId : undefined,
      });
    });
    this._variantSelect?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as LovelaceCardVariant;
      this._emit({ variant: val });
    });
    this._themeSelect?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as LovelaceCardTheme;
      this._emit({ theme: val });
    });
    this._titleInput?.addEventListener('change', (e) => {
      const val = (e.target as HTMLInputElement).value.trim();
      this._emit({ title: val || undefined });
    });
  }

  private _syncEntityOptions(): void {
    const sel = this._entitySelect;
    if (!sel) return;
    const options = this._getEntityOptions();
    const currentEntity = this._config.entity || 'alarm_control_panel.sentinelle';
    if (!options.some((o) => o.entityId === currentEntity)) {
      options.push({
        entityId: currentEntity,
        zoneId: typeof this._config.zone_id === 'string' ? this._config.zone_id : 'global',
        label: currentEntity,
      });
    }
    const key = options.map((o) => `${o.entityId}|${o.zoneId}|${o.label}`).join('||');
    if (key !== this._lastOptionsKey && this._shadow.activeElement !== sel) {
      this._lastOptionsKey = key;
      this._currentOptions = options;
      const frag = document.createDocumentFragment();
      for (const opt of options) {
        const el = document.createElement('option');
        el.value = opt.entityId;
        el.dataset.zoneId = opt.zoneId;
        el.textContent = `${opt.label} (${opt.entityId})`;
        frag.appendChild(el);
      }
      sel.replaceChildren(frag);
    }
    if (this._shadow.activeElement !== sel && sel.value !== currentEntity) {
      sel.value = currentEntity;
    }
  }

  private _syncControls(): void {
    this._syncEntityOptions();
    const variant = this._config.variant === 'compact' ? 'compact' : 'keypad';
    const theme = this._config.theme === 'light' ? 'light' : 'dark';
    const title = this._config.title || '';

    if (
      this._variantSelect &&
      this._shadow.activeElement !== this._variantSelect &&
      this._variantSelect.value !== variant
    ) {
      this._variantSelect.value = variant;
    }
    if (
      this._themeSelect &&
      this._shadow.activeElement !== this._themeSelect &&
      this._themeSelect.value !== theme
    ) {
      this._themeSelect.value = theme;
    }
    if (
      this._titleInput &&
      this._shadow.activeElement !== this._titleInput &&
      this._titleInput.value !== title
    ) {
      this._titleInput.value = title;
    }
  }
}

class SentinellePanelElement extends SentinelleCustomElementBase {
  constructor() {
    super('panel');
  }
}

class SentinelleCardElement extends SentinelleCustomElementBase {
  constructor() {
    super('card', 'keypad');
  }

  static getConfigElement() {
    return document.createElement('sentinelle-card-editor');
  }

  static getStubConfig(): Record<string, unknown> {
    return {
      entity: 'alarm_control_panel.sentinelle',
      variant: 'keypad',
      theme: 'dark',
    };
  }
}

class SentinelleCompactCardElement extends SentinelleCustomElementBase {
  constructor() {
    super('card', 'compact');
  }

  static getConfigElement() {
    return document.createElement('sentinelle-card-editor');
  }

  static getStubConfig(): Record<string, unknown> {
    return {
      entity: 'alarm_control_panel.sentinelle',
      variant: 'compact',
      theme: 'dark',
    };
  }
}

if (!customElements.get('sentinelle-card-editor')) {
  customElements.define('sentinelle-card-editor', SentinelleCardEditorElement);
}
if (!customElements.get('sentinelle-panel')) {
  customElements.define('sentinelle-panel', SentinellePanelElement);
}
if (!customElements.get('sentinelle-card')) {
  customElements.define('sentinelle-card', SentinelleCardElement);
}
if (!customElements.get('sentinelle-compact-card')) {
  customElements.define('sentinelle-compact-card', SentinelleCompactCardElement);
}

declare global {
  interface Window {
    customCards?: Array<{ type: string; name: string; description: string }>;
  }
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === 'sentinelle-card')) {
  window.customCards.push({
    type: 'sentinelle-card',
    name: "Sentinelle — Clavier d'alarme",
    description:
      'Carte Lovelace épurée avec clavier PIN intégré, sélection de mode et bouton Panic.',
  });
}
if (!window.customCards.some((c) => c.type === 'sentinelle-compact-card')) {
  window.customCards.push({
    type: 'sentinelle-compact-card',
    name: 'Sentinelle — Contrôle rapide (sans clavier)',
    description:
      'Carte Lovelace compacte avec icônes de mode et Panic ; ouvre le pavé PIN au clic.',
  });
}
