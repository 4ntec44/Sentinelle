import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileDown,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import type { AlarmEvent, EventSeverity, SelftestResult } from '../types/alarm';
import { useI18n } from '../translations';

interface JournalViewProps {
  events: AlarmEvent[];
  diagnosticEvents?: AlarmEvent[];
  pendingQueueCount?: number;
  lastSelftest?: SelftestResult | null;
  onClearEvents: () => Promise<void>;
  onClearDiagnostics?: () => Promise<void>;
  onFlushNetworkQueue?: () => Promise<void>;
  onRunSelftest?: () => Promise<void>;
  onExportSecurityJournal?: () => Promise<void>;
}

function isUserActionEvent(evt: AlarmEvent): boolean {
  if (evt.origin === 'user') return true;
  if (evt.origin === 'system') return false;
  if (evt.type === 'pin_auth' || evt.type === 'rfid_scan') return true;
  if (
    evt.source.includes('Configuration') ||
    evt.source.includes('Gestion Équipements') ||
    evt.source.includes('Sécurité & Accès') ||
    evt.source.includes('Action Utilisateur') ||
    evt.source.includes('Passerelle HA') ||
    evt.source.includes('PIN') ||
    evt.source.includes('Badge')
  ) {
    return true;
  }
  if (
    evt.title.startsWith('Alarme désarmée') ||
    evt.title.startsWith('Armement en cours') ||
    evt.title.startsWith('Alarme armée (Mode') ||
    evt.title === 'Journal effacé'
  ) {
    return true;
  }
  return false;
}

export const JournalView: React.FC<JournalViewProps> = ({
  events,
  diagnosticEvents = [],
  pendingQueueCount = 0,
  lastSelftest = null,
  onClearEvents,
  onClearDiagnostics,
  onFlushNetworkQueue,
  onRunSelftest,
  onExportSecurityJournal,
}) => {
  const { t, formatDateTime } = useI18n();
  const [activeTab, setActiveTab] = useState<'security' | 'diagnostic'>('security');
  const [query, setQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | EventSeverity>('all');
  const [clearing, setClearing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const activeList = activeTab === 'security' ? events : diagnosticEvents;

  const eventTypeLabel = (type: AlarmEvent['type']): string =>
    t(`journal.eventTypes.${type}`) || type;

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeList.filter((evt) => {
      if (severityFilter !== 'all' && evt.severity !== severityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        evt.title.toLowerCase().includes(q) ||
        evt.detail.toLowerCase().includes(q) ||
        evt.source.toLowerCase().includes(q) ||
        eventTypeLabel(evt.type).toLowerCase().includes(q)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeList, query, severityFilter, t]);

  const userActions = useMemo(
    () => filteredEvents.filter((evt) => isUserActionEvent(evt)),
    [filteredEvents]
  );

  const otherEvents = useMemo(
    () => filteredEvents.filter((evt) => !isUserActionEvent(evt)),
    [filteredEvents]
  );

  const handleExportPdf = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const maxWidth = pageWidth - margin * 2;
    let y = 18;

    const ensureSpace = (needed = 14) => {
      if (y + needed > pageHeight - 16) {
        doc.addPage();
        y = 18;
      }
    };

    // Header
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text("Rapport d'incident & d'intrusion", margin, 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    const exportDate = new Date();
    doc.text(
      `Sentinelle — Date et heure de l'export : ${formatDateTime(exportDate.toISOString(), true)}`,
      margin,
      21
    );

    y = 36;
    doc.setTextColor(15, 23, 42);

    // Find most recent alarm trigger event (events are newest-first)
    const triggerEvent =
      events.find((e) => e.title.toUpperCase().includes('ALARME DÉCLENCHÉE')) ||
      events.find(
        (e) =>
          e.severity === 'critical' &&
          (e.type === 'sensor_trigger' || e.type === 'tamper_alert' || e.type === 'technical_alert')
      ) ||
      null;

    // Trigger event box
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text("Événement déclencheur de l'alarme", margin, y);
    y += 5;

    if (triggerEvent) {
      const triggerDetailLines = doc.splitTextToSize(
        `${triggerEvent.detail} (Source : ${triggerEvent.source})`,
        maxWidth - 8
      );
      const boxHeight = 16 + triggerDetailLines.length * 4.5;
      doc.setFillColor(254, 242, 242);
      doc.setDrawColor(220, 38, 38);
      doc.roundedRect(margin, y, maxWidth, boxHeight, 2, 2, 'FD');

      doc.setTextColor(153, 27, 27);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(triggerEvent.title, margin + 4, y + 6);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.text(`Horodatage : ${formatDateTime(triggerEvent.timestamp, true)}`, margin + 4, y + 11);
      doc.setTextColor(51, 65, 85);
      doc.text(triggerDetailLines, margin + 4, y + 16);
      y += boxHeight + 8;
    } else {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(margin, y, maxWidth, 14, 2, 2, 'FD');
      doc.setTextColor(71, 85, 105);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.text("Aucun déclenchement d'alarme critique enregistré dans le journal actuel.", margin + 4, y + 8.5);
      y += 22;
    }

    // Timeline up to 1 hour prior to the triggering event (chronological order)
    const timelineSource = triggerEvent
      ? (() => {
          const triggerMs = new Date(triggerEvent.timestamp).getTime();
          const oneHourBeforeMs = triggerMs - 60 * 60 * 1000;
          return events
            .filter((evt) => {
              const ms = new Date(evt.timestamp).getTime();
              return ms >= oneHourBeforeMs && ms <= triggerMs;
            })
            .slice()
            .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        })()
      : events
          .slice()
          .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    ensureSpace(16);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(
      triggerEvent
        ? "Chronologie des événements (jusqu'à 1 heure avant le déclenchement)"
        : "Chronologie complète d'activité",
      margin,
      y
    );
    y += 3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${timelineSource.length} événement(s) inclus`, margin, y + 3);
    y += 8;

    for (const evt of timelineSource) {
      const detailLines = doc.splitTextToSize(
        `${evt.detail} — ${evt.source} [${eventTypeLabel(evt.type)}]`,
        maxWidth - 6
      );
      const itemHeight = 8 + detailLines.length * 4;
      ensureSpace(itemHeight + 3);

      doc.setDrawColor(
        evt.severity === 'critical' ? 220 : evt.severity === 'warning' ? 217 : 203,
        evt.severity === 'critical' ? 38 : evt.severity === 'warning' ? 119 : 213,
        evt.severity === 'critical' ? 38 : evt.severity === 'warning' ? 6 : 225
      );
      doc.setLineWidth(0.7);
      doc.line(margin, y, margin, y + itemHeight - 2);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      const timeStr = formatDateTime(evt.timestamp, true);
      doc.text(`${timeStr}  |  ${evt.title}`, margin + 3.5, y + 4);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text(detailLines, margin + 3.5, y + 8.5);

      y += itemHeight + 2.5;
    }

    const stamp = exportDate.toISOString().slice(0, 16).replace(/[:T]/g, '-');
    doc.save(`rapport-incident-sentinelle-${stamp}.pdf`);
  };

  const renderEventItem = (evt: AlarmEvent) => {
    const severityClass =
      evt.severity === 'critical'
        ? 'border-l-4 border-l-red-600 bg-red-50/40'
        : evt.severity === 'warning'
        ? 'border-l-4 border-l-amber-500 bg-amber-50/40'
        : 'border-l-4 border-l-slate-300 bg-white';

    return (
      <article
        key={evt.id}
        className={`rounded-xl border border-slate-200 p-3.5 space-y-1.5 ${severityClass}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {evt.severity === 'critical' ? (
              <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
            ) : evt.severity === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-slate-400 shrink-0" />
            )}
            <h3
              className={`text-xs font-semibold truncate ${
                evt.severity === 'critical'
                  ? 'text-red-800'
                  : evt.severity === 'warning'
                  ? 'text-amber-900'
                  : 'text-slate-900'
              }`}
            >
              {evt.title}
            </h3>
          </div>
          <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
            {formatDateTime(evt.timestamp, false)}
          </span>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">{evt.detail}</p>

        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-500">
          <span className="font-medium text-slate-700 truncate">{evt.source}</span>
          <span className="font-mono text-slate-500 shrink-0">
            {eventTypeLabel(evt.type)}
          </span>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Tab Bar: Security vs Technical Diagnostic */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'security'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t('journal.tabs.security')}</span>
            <span className="font-mono text-[11px] opacity-80">({events.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('diagnostic')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'diagnostic'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>{t('journal.tabs.diagnostic')}</span>
            <span className="font-mono text-[11px] opacity-80">({diagnosticEvents.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingQueueCount > 0 && onFlushNetworkQueue && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={async () => {
                setBusyAction('flush');
                try {
                  await onFlushNetworkQueue();
                } finally {
                  setBusyAction(null);
                }
              }}
              className="min-h-[34px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'flush' ? 'animate-spin' : ''}`} />
              <span>{t('journal.flushQueue', { count: pendingQueueCount })}</span>
            </button>
          )}
          {onRunSelftest && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={async () => {
                setBusyAction('selftest');
                try {
                  await onRunSelftest();
                } finally {
                  setBusyAction(null);
                }
              }}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Activity className={`w-3.5 h-3.5 ${busyAction === 'selftest' ? 'animate-pulse' : ''}`} />
              <span>{t('journal.runSelftest')}</span>
            </button>
          )}
          {onExportSecurityJournal && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={async () => {
                setBusyAction('export');
                try {
                  await onExportSecurityJournal();
                } finally {
                  setBusyAction(null);
                }
              }}
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('journal.exportJson')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Header & Filters */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            {activeTab === 'security' ? t('journal.title') : t('journal.diagnosticTitle')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeTab === 'security' ? t('journal.subtitle') : t('journal.diagnosticSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:flex-initial min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('journal.searchPlaceholder')}
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(
              [
                ['all', t('journal.filters.all')],
                ['critical', t('journal.filters.critical')],
                ['warning', t('journal.filters.warning')],
                ['info', t('journal.filters.info')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSeverityFilter(key)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  severityFilter === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'security' && (
            <button
              type="button"
              disabled={events.length === 0}
              onClick={handleExportPdf}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{t('journal.exportPdf')}</span>
            </button>
          )}

          <button
            type="button"
            disabled={clearing || activeList.length === 0}
            onClick={async () => {
              setClearing(true);
              try {
                if (activeTab === 'security') {
                  await onClearEvents();
                } else if (onClearDiagnostics) {
                  await onClearDiagnostics();
                }
              } finally {
                setClearing(false);
              }
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('journal.clear')}</span>
          </button>
        </div>
      </section>

      {activeTab === 'diagnostic' && lastSelftest && (
        <section
          className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            lastSelftest.status === 'ok'
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-amber-50/70 border-amber-200'
          }`}
        >
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-slate-900">
              {t('journal.lastSelftestTitle')} ·{' '}
              {lastSelftest.status === 'ok' ? 'OK' : t('journal.filters.warning')}
            </div>
            <p className="text-xs text-slate-700">{lastSelftest.summary}</p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
            {formatDateTime(lastSelftest.timestamp, true)}
          </span>
        </section>
      )}

      {activeTab === 'security' ? (
        /* Split 2 Columns: User Actions (Left) | Other Events (Right) */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* LEFT COLUMN: User Actions */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <UserCheck className="w-5 h-5 text-slate-800 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900">
                    {t('journal.userActionsTitle')}
                  </h2>
                  <p className="text-xs text-slate-500 truncate">
                    {t('journal.userActionsSubtitle')}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                {userActions.length > 1
                  ? t('journal.actionMany', { count: userActions.length })
                  : t('journal.actionOne', { count: userActions.length })}
              </span>
            </div>

            {userActions.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                {t('journal.noUserActions')}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[65vh] overflow-y-auto pr-1">
                {userActions.map(renderEventItem)}
              </div>
            )}
          </section>

          {/* RIGHT COLUMN: Other Events */}
          <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <Activity className="w-5 h-5 text-slate-800 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900">
                    {t('journal.otherEventsTitle')}
                  </h2>
                  <p className="text-xs text-slate-500 truncate">
                    {t('journal.otherEventsSubtitle')}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                {otherEvents.length > 1
                  ? t('journal.eventMany', { count: otherEvents.length })
                  : t('journal.eventOne', { count: otherEvents.length })}
              </span>
            </div>

            {otherEvents.length === 0 ? (
              <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                {t('journal.noOtherEvents')}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[65vh] overflow-y-auto pr-1">
                {otherEvents.map(renderEventItem)}
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2.5 min-w-0">
              <Wrench className="w-5 h-5 text-slate-800 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900">
                  {t('journal.diagnosticTitle')}
                </h2>
                <p className="text-xs text-slate-500 truncate">
                  {t('journal.diagnosticSubtitle')}
                </p>
              </div>
            </div>
            <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
              {filteredEvents.length > 1
                ? t('journal.eventMany', { count: filteredEvents.length })
                : t('journal.eventOne', { count: filteredEvents.length })}
            </span>
          </div>

          {filteredEvents.length === 0 ? (
            <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              {t('journal.noDiagnosticEvents')}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[65vh] overflow-y-auto pr-1">
              {filteredEvents.map(renderEventItem)}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
