import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from './App';
import { I18nProvider } from './translations';
import {
  dispatchHaApiCall,
  HaBridgeProvider,
  mapHaPayloadToAlarmState,
  readHaCatalogFromStates,
  type HaBridgeValue,
  type HassLike,
} from './services/haBridge';
import type { AlarmSystemState } from './types/alarm';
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
    ? `:host { display: block; width: 100%; font-family: var(--font-sans, system-ui, -apple-system, sans-serif); color: #0f172a; line-height: 1.5; -webkit-font-smoothing: antialiased; }`
    : `:host { display: block; width: 100%; min-height: 100vh; background: #f8fafc; font-family: var(--font-sans, system-ui, -apple-system, sans-serif); color: #0f172a; line-height: 1.5; -webkit-font-smoothing: antialiased; }`;
  return `${hostBase}\n${scoped}`;
}

class SentinelleCustomElementBase extends HTMLElement {
  private _shadow: ShadowRoot;
  private _mountNode: HTMLDivElement;
  private _root: Root | null = null;
  private _hass: HassLike | null = null;
  private _narrow: boolean | undefined = undefined;
  private _config: Record<string, unknown> = { entity: 'alarm_control_panel.sentinelle' };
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

  constructor(mode: 'panel' | 'card') {
    super();
    this._mode = mode;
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
    this._config = { entity: 'alarm_control_panel.sentinelle', ...(config || {}) };
    this._renderReact();
  }

  getCardSize(): number {
    return 10;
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
                <App />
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
        <div style={{ padding: 20, fontFamily: 'system-ui, sans-serif', color: '#991b1b', background: '#fef2f2', borderRadius: 12, border: '1px solid #fecaca', margin: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Erreur d’affichage Sentinelle</div>
          <div style={{ fontSize: 12 }}>{this.state.error.message}</div>
        </div>
      );
    }
    return this.props.children;
  }
}

class SentinellePanelElement extends SentinelleCustomElementBase {
  constructor() {
    super('panel');
  }
}

class SentinelleCardElement extends SentinelleCustomElementBase {
  constructor() {
    super('card');
  }

  static getStubConfig(): Record<string, unknown> {
    return { entity: 'alarm_control_panel.sentinelle' };
  }
}

if (!customElements.get('sentinelle-panel')) {
  customElements.define('sentinelle-panel', SentinellePanelElement);
}
if (!customElements.get('sentinelle-card')) {
  customElements.define('sentinelle-card', SentinelleCardElement);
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
    name: "Sentinelle — Centrale d'alarme",
    description:
      "Tableau de bord complet Sentinelle : clavier PIN/RFID, capteurs, caméras, journal PDF et paramètres.",
  });
}
