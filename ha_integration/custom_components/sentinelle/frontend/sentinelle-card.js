/**
 * Sentinelle — Carte Lovelace & Panneau latéral JavaScript natif pour Home Assistant (v1.1.0)
 * Aucune dépendance externe requise (Web Component Shadow DOM + hass.callWS / hass.callService).
 */

const STATE_META = {
  disarmed: { label: "Désarmée", color: "#059669", bg: "#ECFDF5", border: "#A7F3D0" },
  arming: { label: "Armement en cours", color: "#D97706", bg: "#FFFBEB", border: "#FDE68A" },
  armed_home: { label: "Armée — Présent", color: "#2563EB", bg: "#EFF6FF", border: "#BFDBFE" },
  armed_away: { label: "Armée — Absent", color: "#0F172A", bg: "#F1F5F9", border: "#CBD5E1" },
  armed_night: { label: "Armée — Nuit", color: "#4338CA", bg: "#EEF2FF", border: "#C7D2FE" },
  pending: { label: "Délai d'entrée", color: "#EA580C", bg: "#FFF7ED", border: "#FED7AA" },
  triggered: { label: "ALARME DÉCLENCHÉE", color: "#DC2626", bg: "#FEF2F2", border: "#FECACA" },
};

const BEHAVIOR_LABELS = {
  off: "Ignoré",
  delayed: "Temporisé",
  instant: "Immédiat",
};

const MODE_LABELS = {
  armed_home: "Présent",
  armed_away: "Absent",
  armed_night: "Nuit",
};

class SentinelleBase extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = { entity: "alarm_control_panel.sentinelle" };
    this._data = null;
    this._pin = "";
    this._selectedMode = "armed_away";
    this._ttsText = "";
    this._error = "";
    this._tab = "control";
    this._loading = false;
    this._lastFetchAt = 0;
  }

  set hass(hass) {
    this._hass = hass;
    const now = Date.now();
    if (!this._data || now - this._lastFetchAt > 2000) {
      this._refreshFromBackend();
    } else {
      this._render();
    }
  }

  setConfig(config) {
    this._config = { entity: "alarm_control_panel.sentinelle", ...(config || {}) };
    this._render();
  }

  getCardSize() {
    return 8;
  }

  async _refreshFromBackend() {
    if (!this._hass || this._loading) return;
    this._loading = true;
    this._lastFetchAt = Date.now();
    try {
      const res = await this._hass.callWS({ type: "sentinelle/get_state" });
      this._data = res;
      this._error = "";
    } catch (err) {
      this._error = err?.message || "En attente d'initialisation Sentinelle";
    } finally {
      this._loading = false;
      this._render();
    }
  }

  async _callAlarmService(action) {
    if (!this._hass) return;
    const entityId = this._config.entity || "alarm_control_panel.sentinelle";
    const serviceMap = {
      disarm: "alarm_disarm",
      armed_home: "alarm_arm_home",
      armed_away: "alarm_arm_away",
      armed_night: "alarm_arm_night",
    };
    const service = serviceMap[action];
    if (!service) return;
    try {
      this._error = "";
      await this._hass.callService("alarm_control_panel", service, {
        entity_id: entityId,
        code: this._pin,
      });
      this._pin = "";
      await this._refreshFromBackend();
    } catch (err) {
      this._error = err?.message || "Action refusée (vérifiez le code PIN ou les capteurs ouverts).";
      this._render();
    }
  }

  async _triggerPanic() {
    if (!this._hass) return;
    try {
      this._data = await this._hass.callWS({ type: "sentinelle/trigger_panic" });
      this._error = "";
    } catch (err) {
      this._error = err?.message || "Impossible de déclencher Panic.";
    }
    this._render();
  }

  async _updateSensorRule(entityId, mode, behavior) {
    if (!this._hass) return;
    try {
      this._data = await this._hass.callWS({
        type: "sentinelle/update_sensor_rule",
        entity_id: entityId,
        mode,
        behavior,
      });
      this._error = "";
    } catch (err) {
      this._error = err?.message || "Impossible de modifier la règle du capteur.";
    }
    this._render();
  }

  async _updateModeConfig(mode, patch) {
    if (!this._hass) return;
    try {
      this._data = await this._hass.callWS({
        type: "sentinelle/update_mode_config",
        mode,
        ...patch,
      });
      this._error = "";
    } catch (err) {
      this._error = err?.message || "Impossible de modifier le mode.";
    }
    this._render();
  }

  async _updateLogics(patch) {
    if (!this._hass) return;
    try {
      this._data = await this._hass.callWS({
        type: "sentinelle/update_logics",
        ...patch,
      });
      this._error = "";
    } catch (err) {
      this._error = err?.message || "Impossible de modifier les logiques.";
    }
    this._render();
  }

  async _setPush(enabled) {
    if (!this._hass) return;
    try {
      this._data = await this._hass.callWS({
        type: "sentinelle/set_push",
        enabled,
      });
      this._error = "";
    } catch (err) {
      this._error = err?.message || "Impossible de modifier le push mobile.";
    }
    this._render();
  }

  async _scanRfid(uid) {
    if (!this._hass) return;
    try {
      this._data = await this._hass.callWS({
        type: "sentinelle/scan_rfid",
        uid,
        target_mode: this._selectedMode,
      });
      this._error = "";
    } catch (err) {
      this._error = err?.message || "Badge RFID refusé.";
    }
    this._render();
  }

  async _announceTts() {
    if (!this._hass || !this._ttsText.trim()) return;
    await this._hass.callService("sentinelle", "announce_tts", {
      message: this._ttsText.trim(),
    });
    this._ttsText = "";
    this._render();
  }

  async _silenceSirens() {
    if (!this._hass) return;
    await this._hass.callService("sentinelle", "silence_sirens", {});
    await this._refreshFromBackend();
  }

  _render() {
    if (!this.shadowRoot) return;
    const d = this._data;
    const alarmState = d?.alarm_state || "disarmed";
    const meta = STATE_META[alarmState] || STATE_META.disarmed;

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          font-family: var(--paper-font-body1_-_font-family, system-ui, -apple-system, sans-serif);
          color: var(--primary-text-color, #0f172a);
        }
        .card {
          background: var(--card-background-color, #ffffff);
          border-radius: 16px;
          border: 1px solid var(--divider-color, #e2e8f0);
          padding: 18px;
          box-sizing: border-box;
        }
        .banner {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          padding: 14px 16px;
          border-radius: 12px;
          border: 1px solid ${meta.border};
          background: ${meta.bg};
          color: ${meta.color};
          margin-bottom: 14px;
        }
        .banner-title { font-size: 16px; font-weight: 700; }
        .banner-sub { font-size: 12px; opacity: 0.9; margin-top: 2px; }
        .countdown { font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; }
        .tabs { display: flex; gap: 6px; margin-bottom: 14px; flex-wrap: wrap; }
        .tab-btn {
          border: 1px solid #cbd5e1;
          background: #f8fafc;
          color: #334155;
          border-radius: 8px;
          padding: 7px 12px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .tab-btn.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }
        .modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
        .mode-btn {
          border: 1px solid #cbd5e1;
          background: #ffffff;
          border-radius: 10px;
          padding: 9px 8px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .mode-btn.selected { background: #0f172a; color: #ffffff; border-color: #0f172a; }
        .pin-display {
          font-family: monospace;
          font-size: 18px;
          letter-spacing: 6px;
          text-align: center;
          padding: 10px;
          border-radius: 10px;
          background: #f1f5f9;
          margin-bottom: 10px;
          min-height: 24px;
        }
        .keypad { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
        .key {
          padding: 11px;
          font-size: 15px;
          font-weight: 600;
          border-radius: 10px;
          border: 1px solid #e2e8f0;
          background: #f8fafc;
          cursor: pointer;
        }
        .key:hover { background: #e2e8f0; }
        .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .btn-primary {
          padding: 11px;
          border: none;
          border-radius: 10px;
          background: #0f172a;
          color: #ffffff;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
        }
        .btn-danger {
          padding: 11px;
          border: none;
          border-radius: 10px;
          background: #dc2626;
          color: #ffffff;
          font-weight: 600;
          font-size: 13px;
          cursor: pointer;
        }
        .btn-secondary {
          padding: 9px 12px;
          border: 1px solid #cbd5e1;
          border-radius: 10px;
          background: #ffffff;
          color: #0f172a;
          font-weight: 600;
          font-size: 12px;
          cursor: pointer;
        }
        .sensor-row {
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 10px;
          margin-bottom: 8px;
        }
        .sensor-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          margin-bottom: 6px;
        }
        .sensor-name { font-size: 13px; font-weight: 600; }
        .sensor-id { font-size: 11px; color: #64748b; font-family: monospace; }
        .rule-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
        select, input[type="text"], input[type="number"] {
          width: 100%;
          box-sizing: border-box;
          padding: 6px 8px;
          border-radius: 8px;
          border: 1px solid #cbd5e1;
          font-size: 12px;
          background: #ffffff;
        }
        .error {
          background: #fef2f2;
          color: #991b1b;
          border: 1px solid #fecaca;
          border-radius: 8px;
          padding: 8px 10px;
          font-size: 12px;
          margin-bottom: 10px;
        }
        .row-flex { display: flex; gap: 8px; align-items: center; }
        .toggle-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 8px 10px;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          margin-bottom: 8px;
          font-size: 12px;
        }
      </style>

      <div class="card">
        <div class="banner">
          <div>
            <div class="banner-title">${d?.name || "Sentinelle"} — ${meta.label}</div>
            <div class="banner-sub">${d?.trigger_reason || d?.last_auth_by || "Centrale prête"}</div>
          </div>
          ${d?.countdown_remaining > 0 ? `<div class="countdown">${d.countdown_remaining}s</div>` : ""}
        </div>

        ${this._error ? `<div class="error">${this._error}</div>` : ""}

        <div class="tabs">
          <button class="tab-btn ${this._tab === "control" ? "active" : ""}" data-tab="control">Clavier & Panic</button>
          <button class="tab-btn ${this._tab === "sensors" ? "active" : ""}" data-tab="sensors">Capteurs & Caméras</button>
          <button class="tab-btn ${this._tab === "logics" ? "active" : ""}" data-tab="logics">Logiques & Push</button>
          <button class="tab-btn ${this._tab === "tts" ? "active" : ""}" data-tab="tts">Sirènes & TTS</button>
        </div>

        ${this._tab === "control" ? this._renderControlTab(d, alarmState) : ""}
        ${this._tab === "sensors" ? this._renderSensorsTab(d) : ""}
        ${this._tab === "logics" ? this._renderLogicsTab(d) : ""}
        ${this._tab === "tts" ? this._renderTtsTab(d) : ""}
      </div>
    `;

    this._bindEvents();
  }

  _renderControlTab(d, alarmState) {
    const badges = d?.rfid_badges || [];
    const isArmed = alarmState !== "disarmed";
    const armLabel = isArmed
      ? `Basculer (${MODE_LABELS[this._selectedMode]})`
      : `Armer (${MODE_LABELS[this._selectedMode]})`;

    return `
      <div class="modes">
        ${["armed_home", "armed_away", "armed_night"]
          .map(
            (m) => `
          <button class="mode-btn ${this._selectedMode === m ? "selected" : ""}" data-mode="${m}">
            ${MODE_LABELS[m]}
          </button>`
          )
          .join("")}
      </div>

      <div class="pin-display">${this._pin ? "•".repeat(this._pin.length) : "******"}</div>

      <div class="keypad">
        ${["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"]
          .map((k) => `<button class="key" data-key="${k}">${k}</button>`)
          .join("")}
      </div>

      <div class="actions">
        <button class="btn-primary" id="btn-arm">${armLabel}</button>
        <button class="btn-secondary" id="btn-disarm">Désarmer</button>
      </div>

      <button class="btn-danger" id="btn-panic" style="width:100%;margin-top:8px;">
        Panic (Test déclenchement)
      </button>

      ${
        badges.length
          ? `<div style="margin-top:12px;">
              <div style="font-size:11px;font-weight:600;color:#64748b;margin-bottom:6px;">Badges RFID</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${badges
                  .map(
                    (b) =>
                      `<button class="btn-secondary" data-rfid="${b.uid}">${b.label || b.uid}</button>`
                  )
                  .join("")}
              </div>
            </div>`
          : ""
      }
    `;
  }

  _renderSensorsTab(d) {
    const sensors = d?.sensors || [];
    const cameras = d?.cameras_states || [];
    const modes = d?.mode_configs || {};
    const hasSirens = Boolean(d?.has_sirens);

    return `
      <div style="margin-bottom:12px;">
        ${["armed_home", "armed_away", "armed_night"]
          .map((m) => {
            const cfg = modes[m] || {};
            const hasDelays = m !== "armed_night";
            return `
            <div class="sensor-row">
              <div class="sensor-head">
                <span class="sensor-name">Mode ${MODE_LABELS[m]}</span>
                ${
                  hasDelays
                    ? `<span style="font-size:11px;color:#64748b;">Sortie ${cfg.exit_delay ?? 15}s / Entrée ${cfg.entry_delay ?? 15}s</span>`
                    : `<span style="font-size:11px;color:#64748b;">Armement immédiat</span>`
                }
              </div>
              <div class="rule-grid">
                ${
                  hasDelays
                    ? `<div>
                        <div style="font-size:10px;color:#64748b;">Sortie (s)</div>
                        <input type="number" min="0" max="120" value="${cfg.exit_delay ?? 15}" data-mode-field="${m}:exit_delay" />
                      </div>
                      <div>
                        <div style="font-size:10px;color:#64748b;">Entrée (s)</div>
                        <input type="number" min="0" max="120" value="${cfg.entry_delay ?? 15}" data-mode-field="${m}:entry_delay" />
                      </div>`
                    : ""
                }
                ${
                  hasSirens
                    ? `<div>
                        <div style="font-size:10px;color:#64748b;">Sirènes</div>
                        <select data-mode-field="${m}:siren_policy">
                          <option value="all" ${cfg.siren_policy === "all" ? "selected" : ""}>Toutes</option>
                          <option value="interior_only" ${cfg.siren_policy === "interior_only" ? "selected" : ""}>Intérieures</option>
                          <option value="silent" ${cfg.siren_policy === "silent" ? "selected" : ""}>Silencieux</option>
                        </select>
                      </div>`
                    : ""
                }
              </div>
            </div>`;
          })
          .join("")}
      </div>

      ${
        cameras.length
          ? `<div style="margin-bottom:12px;">
              <div style="font-size:12px;font-weight:700;margin-bottom:6px;">Caméras (${cameras.length})</div>
              ${cameras
                .map(
                  (c) => `
                  <div class="sensor-row">
                    <div class="sensor-head" style="margin-bottom:0;">
                      <div>
                        <div class="sensor-name">${c.name}</div>
                        <div class="sensor-id">${c.entity_id}</div>
                      </div>
                      <span style="font-size:11px;font-weight:600;color:#2563eb;">${c.state}</span>
                    </div>
                  </div>`
                )
                .join("")}
            </div>`
          : ""
      }

      ${sensors
        .map(
          (s) => `
        <div class="sensor-row">
          <div class="sensor-head">
            <div>
              <div class="sensor-name">${s.name}</div>
              <div class="sensor-id">${s.entity_id} • ${s.open ? "OUVERT / ACTIF" : "Fermé / Normal"}</div>
            </div>
            <span style="font-size:11px;font-weight:600;color:${s.always_24h ? "#dc2626" : "#475569"};">
              ${s.always_24h ? "24h/24" : s.category}
            </span>
          </div>
          ${
            s.always_24h
              ? `<div style="font-size:11px;color:#64748b;">Actif immédiatement 24h/24 dans tous les modes.</div>`
              : `<div class="rule-grid">
                  ${["armed_home", "armed_away", "armed_night"]
                    .map(
                      (m) => `
                    <div>
                      <div style="font-size:10px;color:#64748b;">${MODE_LABELS[m]}</div>
                      <select data-sensor-rule="${s.entity_id}|${m}">
                        ${["off", "delayed", "instant"]
                          .map(
                            (b) =>
                              `<option value="${b}" ${s.mode_rules?.[m] === b ? "selected" : ""}>${BEHAVIOR_LABELS[b]}</option>`
                          )
                          .join("")}
                      </select>
                    </div>`
                    )
                    .join("")}
                </div>`
          }
        </div>`
        )
        .join("")}
    `;
  }

  _renderLogicsTab(d) {
    const logics = d?.logics || {};
    const pushOn = Boolean(d?.push_enabled);
    return `
      <div class="toggle-row">
        <span>Push Mobile</span>
        <button class="btn-secondary" id="btn-toggle-push">${pushOn ? "Activé" : "Désactivé"}</button>
      </div>
      <div class="toggle-row">
        <span>Confirmation d'intrusion (>= 2 capteurs)</span>
        <button class="btn-secondary" data-logic-toggle="intrusion_confirmation_enabled">
          ${logics.intrusion_confirmation_enabled ? "Activé" : "Désactivé"}
        </button>
      </div>
      <div class="toggle-row">
        <span>Délai de confirmation (s)</span>
        <input type="number" min="5" max="300" style="width:90px;" id="input-intrusion-delay" value="${logics.intrusion_confirmation_delay_sec ?? 30}" />
      </div>
      <div class="toggle-row">
        <span>Contournement capteurs ouverts</span>
        <button class="btn-secondary" data-logic-toggle="bypass_open_sensors">
          ${logics.bypass_open_sensors ? "Activé" : "Désactivé"}
        </button>
      </div>
      <div class="toggle-row">
        <span>Armement auto géolocalisé</span>
        <button class="btn-secondary" data-logic-toggle="geo_auto_arm_enabled">
          ${logics.geo_auto_arm_enabled ? "Activé" : "Désactivé"}
        </button>
      </div>
      <div class="toggle-row">
        <span>Distance rappel (m)</span>
        <input type="number" min="20" max="5000" style="width:90px;" id="input-geo-distance" value="${logics.geo_reminder_distance_meters ?? 250}" />
      </div>
      <div class="toggle-row">
        <span>Désarmement auto géolocalisé</span>
        <button class="btn-secondary" data-logic-toggle="geo_auto_disarm_enabled">
          ${logics.geo_auto_disarm_enabled ? "Activé" : "Désactivé"}
        </button>
      </div>
    `;
  }

  _renderTtsTab(d) {
    return `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div class="row-flex">
          <input type="text" id="tts-input" placeholder="Annonce Google Home / Alexa..." value="${this._ttsText}" />
          <button class="btn-primary" id="btn-tts" style="white-space:nowrap;">Diffuser TTS</button>
        </div>
        <button class="btn-danger" id="btn-silence">Couper toutes les sirènes</button>
        <div style="font-size:11px;color:#64748b;">
          Sirènes : ${(d?.interior_sirens?.length || 0) + (d?.exterior_sirens?.length || 0)} •
          Enceintes Google/Alexa : ${(d?.google_speakers?.length || 0) + (d?.alexa_speakers?.length || 0)}
        </div>
      </div>
    `;
  }

  _bindEvents() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-tab]").forEach((el) => {
      el.addEventListener("click", () => {
        this._tab = el.getAttribute("data-tab");
        this._render();
      });
    });

    root.querySelectorAll("[data-mode]").forEach((el) => {
      el.addEventListener("click", () => {
        this._selectedMode = el.getAttribute("data-mode");
        this._render();
      });
    });

    root.querySelectorAll("[data-key]").forEach((el) => {
      el.addEventListener("click", () => {
        const k = el.getAttribute("data-key");
        if (k === "C") this._pin = "";
        else if (k === "⌫") this._pin = this._pin.slice(0, -1);
        else if (this._pin.length < 8) this._pin += k;
        this._render();
      });
    });

    root.getElementById("btn-arm")?.addEventListener("click", () => this._callAlarmService(this._selectedMode));
    root.getElementById("btn-disarm")?.addEventListener("click", () => this._callAlarmService("disarm"));
    root.getElementById("btn-panic")?.addEventListener("click", () => this._triggerPanic());
    root.getElementById("btn-silence")?.addEventListener("click", () => this._silenceSirens());
    root.getElementById("btn-toggle-push")?.addEventListener("click", () => this._setPush(!this._data?.push_enabled));

    root.querySelectorAll("[data-logic-toggle]").forEach((el) => {
      el.addEventListener("click", () => {
        const key = el.getAttribute("data-logic-toggle");
        const cur = Boolean(this._data?.logics?.[key]);
        this._updateLogics({ [key]: !cur });
      });
    });

    root.getElementById("input-intrusion-delay")?.addEventListener("change", (e) => {
      this._updateLogics({ intrusion_confirmation_delay_sec: Number(e.target.value) });
    });

    root.getElementById("input-geo-distance")?.addEventListener("change", (e) => {
      this._updateLogics({ geo_reminder_distance_meters: Number(e.target.value) });
    });

    const ttsInput = root.getElementById("tts-input");
    if (ttsInput) {
      ttsInput.addEventListener("input", (e) => {
        this._ttsText = e.target.value;
      });
    }
    root.getElementById("btn-tts")?.addEventListener("click", () => this._announceTts());

    root.querySelectorAll("[data-rfid]").forEach((el) => {
      el.addEventListener("click", () => this._scanRfid(el.getAttribute("data-rfid")));
    });

    root.querySelectorAll("[data-sensor-rule]").forEach((el) => {
      el.addEventListener("change", (e) => {
        const [entityId, mode] = el.getAttribute("data-sensor-rule").split("|");
        this._updateSensorRule(entityId, mode, e.target.value);
      });
    });

    root.querySelectorAll("[data-mode-field]").forEach((el) => {
      el.addEventListener("change", (e) => {
        const [mode, field] = el.getAttribute("data-mode-field").split(":");
        const val = field === "siren_policy" ? e.target.value : Number(e.target.value);
        this._updateModeConfig(mode, { [field]: val });
      });
    });
  }
}

class SentinelleCard extends SentinelleBase {
  static getStubConfig() {
    return { entity: "alarm_control_panel.sentinelle" };
  }
}

class SentinellePanel extends SentinelleBase {
  constructor() {
    super();
    this._config = { entity: "alarm_control_panel.sentinelle" };
  }
}

if (!customElements.get("sentinelle-card")) {
  customElements.define("sentinelle-card", SentinelleCard);
}
if (!customElements.get("sentinelle-panel")) {
  customElements.define("sentinelle-panel", SentinellePanel);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "sentinelle-card")) {
  window.customCards.push({
    type: "sentinelle-card",
    name: "Sentinelle — Centrale d'alarme",
    description: "Clavier PIN/RFID, bascule directe, Panic, capteurs, caméras, logiques et TTS.",
  });
}
