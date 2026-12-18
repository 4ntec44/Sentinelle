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
  const scoped = appCssRaw.replace(/:root/g, ':host, :root');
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
  private _config: Record<string, unknown> = { entity: 'alarm_control_panel.sentinelle' };
  private _subscribers = new Set<(next: AlarmSystemState) => void>();
  private _lastFetchAt = 0;
  private _fetching = false;
  protected _mode: 'panel' | 'card' = 'panel';

  constructor(mode: 'panel' | 'card') {
    super();
    this._mode = mode;
    this._shadow = this.attachShadow({ mode: 'open' });
    ensureGlobalShadowProperties();

    const styleEl = document.createElement('style');
    styleEl.textContent = buildShadowCss(mode === 'card');
    this._shadow.appendChild(styleEl);

    this._mountNode = document.createElement('div');
    this._mountNode.className = 'sentinelle-root';
    this._shadow.appendChild(this._mountNode);
  }

  connectedCallback(): void {
    if (!this._root) {
      this._root = createRoot(this._mountNode);
      this._renderReact();
    }
  }

  disconnectedCallback(): void {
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
      this._renderReact();
    }
    const now = Date.now();
    if (hass && (firstHass || now - this._lastFetchAt > 1500)) {
      void this._pullAndNotify();
    }
  }

  get hass(): HassLike | null {
    return this._hass;
  }

  private async _fetchMappedState(): Promise<AlarmSystemState | null> {
    if (!this._hass) return null;
    try {
      const raw = await this._hass.callWS<Record<string, unknown>>({
        type: 'sentinelle/get_state',
      });
      return mapHaPayloadToAlarmState(raw, this._hass);
    } catch {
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
        let unsubBus: (() => void) | null = null;
        let unsubStateChanged: (() => void) | null = null;
        let active = true;

        const subscribeEvents = this._hass?.connection?.subscribeEvents;
        if (subscribeEvents) {
          void subscribeEvents(
            () => {
              if (active) void this._pullAndNotify();
            },
            'sentinelle_state_updated'
          )
            .then((u) => {
              if (active) unsubBus = u;
              else u();
            })
            .catch(() => {
              // Ignore if bus subscription unavailable
            });

          void subscribeEvents(
            (ev: unknown) => {
              if (!active) return;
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
              if (active) unsubStateChanged = u;
              else u();
            })
            .catch(() => {
              // Ignore if state_changed subscription unavailable
            });
        }

        const timer = window.setInterval(() => {
          if (active) void this._pullAndNotify();
        }, 15000);

        return () => {
          active = false;
          this._subscribers.delete(onState);
          window.clearInterval(timer);
          if (unsubBus) unsubBus();
          if (unsubStateChanged) unsubStateChanged();
        };
      },
    };
  }

  private _renderReact(): void {
    if (!this._root) return;
    const bridge = this._createBridge();
    this._root.render(
      <React.StrictMode>
        <I18nProvider>
          <HaBridgeProvider value={bridge}>
            <App />
          </HaBridgeProvider>
        </I18nProvider>
      </React.StrictMode>
    );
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
