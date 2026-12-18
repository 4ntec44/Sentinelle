import React, { useMemo, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  Clock,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  GuestCategory,
  GuestPinUser,
  HaAvailableEntity,
} from '../types/alarm';
import { useI18n } from '../translations';
import { SearchableSelect } from './SearchableSelect';

interface GuestUsersSectionProps {
  guests: GuestPinUser[];
  recipients: string[];
  availableRecipients: HaAvailableEntity[];
  onAddGuest: (payload: Omit<GuestPinUser, 'id' | 'active' | 'createdAt' | 'lastUsedAt'>) => Promise<void>;
  onUpdateGuest: (
    id: string,
    patch: Partial<Omit<GuestPinUser, 'id' | 'createdAt' | 'lastUsedAt'>>
  ) => Promise<void>;
  onDeleteGuest: (id: string) => Promise<void>;
  onUpdateRecipients: (recipients: string[]) => Promise<void>;
}

const GUEST_CATEGORIES: GuestCategory[] = ['friend', 'cleaner', 'babysitter', 'works', 'family'];

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateFr(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '—';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export const GuestUsersSection: React.FC<GuestUsersSectionProps> = ({
  guests,
  recipients,
  availableRecipients,
  onAddGuest,
  onUpdateGuest,
  onDeleteGuest,
  onUpdateRecipients,
}) => {
  const { t } = useI18n();

  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState<GuestCategory>('friend');
  const [deleteAfterFirstDisarm, setDeleteAfterFirstDisarm] = useState(false);
  const [validFrom, setValidFrom] = useState(todayIsoDate());
  const [validTo, setValidTo] = useState(todayIsoDate());
  const [timeFrom, setTimeFrom] = useState('');
  const [timeTo, setTimeTo] = useState('');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 0]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dayItems: Array<{ day: number; label: string }> = [
    { day: 1, label: t('settings.logicsSection.days.mon') },
    { day: 2, label: t('settings.logicsSection.days.tue') },
    { day: 3, label: t('settings.logicsSection.days.wed') },
    { day: 4, label: t('settings.logicsSection.days.thu') },
    { day: 5, label: t('settings.logicsSection.days.fri') },
    { day: 6, label: t('settings.logicsSection.days.sat') },
    { day: 0, label: t('settings.logicsSection.days.sun') },
  ];

  const categoryOptions = useMemo(
    () =>
      GUEST_CATEGORIES.map((cat) => ({
        value: cat,
        label: t(`settings.guestsSection.categories.${cat}`),
      })),
    [t]
  );

  const recipientLabel = (id: string): string => {
    const match = availableRecipients.find((r) => r.entityId === id);
    return match ? match.name : id;
  };

  const remainingRecipients = useMemo(
    () => availableRecipients.filter((r) => !recipients.includes(r.entityId)),
    [availableRecipients, recipients]
  );

  const openCreateModal = () => {
    const today = todayIsoDate();
    setEditingId(null);
    setName('');
    setCode('');
    setCategory('friend');
    setDeleteAfterFirstDisarm(false);
    setValidFrom(today);
    setValidTo(today);
    setTimeFrom('');
    setTimeTo('');
    setDays([1, 2, 3, 4, 5, 6, 0]);
    setFormError(null);
    setShowModal(true);
  };

  const openEditModal = (guest: GuestPinUser) => {
    setEditingId(guest.id);
    setName(guest.name);
    setCode('');
    setCategory(guest.category || 'friend');
    setDeleteAfterFirstDisarm(Boolean(guest.deleteAfterFirstDisarm));
    setValidFrom(guest.validFrom || todayIsoDate());
    setValidTo(guest.validTo || guest.validFrom || todayIsoDate());
    setTimeFrom(guest.timeFrom || '');
    setTimeTo(guest.timeTo || '');
    setDays(Array.isArray(guest.days) && guest.days.length > 0 ? guest.days : [1, 2, 3, 4, 5, 6, 0]);
    setFormError(null);
    setShowModal(true);
  };

  const toggleDay = (d: number) => {
    setDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = name.trim();
    const trimmedCode = code.trim();

    if (!trimmedName) {
      setFormError(t('settings.guestsSection.errNameRequired'));
      return;
    }
    if (!editingId && !/^\d{4,8}$/.test(trimmedCode)) {
      setFormError(t('settings.guestsSection.errPinInvalid'));
      return;
    }
    if (editingId && trimmedCode && !/^\d{4,8}$/.test(trimmedCode)) {
      setFormError(t('settings.guestsSection.errPinInvalid'));
      return;
    }
    if (!validFrom || !validTo || validTo < validFrom) {
      setFormError(t('settings.guestsSection.errDateRange'));
      return;
    }
    if (days.length === 0) {
      setFormError(t('settings.guestsSection.errDaysRequired'));
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        const patch: Partial<Omit<GuestPinUser, 'id' | 'createdAt' | 'lastUsedAt'>> = {
          name: trimmedName,
          category,
          deleteAfterFirstDisarm,
          validFrom,
          validTo,
          timeFrom,
          timeTo,
          days,
        };
        if (trimmedCode) patch.code = trimmedCode;
        await onUpdateGuest(editingId, patch);
      } else {
        await onAddGuest({
          name: trimmedName,
          code: trimmedCode,
          category,
          deleteAfterFirstDisarm,
          validFrom,
          validTo,
          timeFrom,
          timeTo,
          days,
        });
      }
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
            <UserPlus className="w-5 h-5 text-slate-700" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t('settings.guestsSection.title')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('settings.guestsSection.subtitle')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
        >
          <Plus className="w-4 h-4" />
          <span>{t('settings.guestsSection.addGuest')}</span>
        </button>
      </div>

      {/* Out-of-period alert recipients selector */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-slate-600 shrink-0" />
          <div>
            <div className="text-xs font-semibold text-slate-900">
              {t('settings.guestsSection.alertRecipientsLabel')}
            </div>
            <p className="text-[11px] text-slate-500">
              {t('settings.guestsSection.alertRecipientsHint')}
            </p>
          </div>
        </div>

        <div className="max-w-md">
          <SearchableSelect
            value=""
            onChange={(val) => {
              if (!val || recipients.includes(val)) return;
              void onUpdateRecipients([...recipients, val]);
            }}
            placeholder={
              remainingRecipients.length > 0
                ? t('settings.guestsSection.addRecipientOption')
                : t('settings.guestsSection.noRecipientsAvailable')
            }
            searchPlaceholder={t('common.searchPlaceholder')}
            emptyText={t('common.noResults')}
            options={remainingRecipients.map((r) => ({
              value: r.entityId,
              label: `${r.name} (${r.entityId})`,
            }))}
            disabled={remainingRecipients.length === 0}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
          />
        </div>

        {recipients.length === 0 ? (
          <p className="text-[11px] text-slate-500 italic">
            {t('settings.guestsSection.noRecipientsSelected')}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {recipients.map((id) => (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs text-slate-800"
              >
                <span className="font-medium">{recipientLabel(id)}</span>
                <button
                  type="button"
                  onClick={() => void onUpdateRecipients(recipients.filter((r) => r !== id))}
                  aria-label={t('common.cancel')}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Guests list */}
      {guests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
          {t('settings.guestsSection.emptyList')}
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {guests.map((guest) => {
            const hoursText =
              guest.timeFrom || guest.timeTo
                ? `${guest.timeFrom || '00:00'} – ${guest.timeTo || '23:59'}`
                : t('settings.guestsSection.allDay');
            const activeDays = dayItems
              .filter((d) => guest.days.includes(d.day))
              .map((d) => d.label)
              .join(', ');
            return (
              <div
                key={guest.id}
                className="py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{guest.name}</span>
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                      {t(`settings.guestsSection.categories.${guest.category}`)}
                    </span>
                    {guest.deleteAfterFirstDisarm && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                        {t('settings.guestsSection.oneTimeBadge')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    <span className="font-mono">PIN : ******</span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="w-3.5 h-3.5 text-slate-400" />
                      <span>
                        {t('settings.guestsSection.validRangeDisplay', {
                          from: formatDateFr(guest.validFrom),
                          to: formatDateFr(guest.validTo),
                        })}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>{hoursText}</span>
                    </span>
                    {activeDays && <span>{activeDays}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(guest)}
                    title={t('settings.guestsSection.editGuest')}
                    className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteGuest(guest.id)}
                    aria-label={t('settings.usersSection.deleteAria', { name: guest.name })}
                    className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Add / Edit Guest */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingId
                    ? t('settings.guestsSection.editGuest')
                    : t('settings.guestsSection.addGuest')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('settings.guestsSection.nameLabel')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('settings.guestsSection.namePlaceholder')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('settings.guestsSection.pinLabel')} {!editingId ? '*' : ''}
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required={!editingId}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder={
                      editingId
                        ? t('settings.guestsSection.pinKeepPlaceholder')
                        : t('settings.usersSection.pinPlaceholder')
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('settings.guestsSection.categoryLabel')}
                </label>
                <SearchableSelect
                  value={category}
                  onChange={(val) => setCategory(val as GuestCategory)}
                  searchPlaceholder={t('common.searchPlaceholder')}
                  emptyText={t('common.noResults')}
                  options={categoryOptions}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteAfterFirstDisarm}
                  onChange={(e) => setDeleteAfterFirstDisarm(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-slate-900"
                />
                <span className="text-xs text-slate-800">
                  {t('settings.guestsSection.deleteAfterFirstDisarm')}
                </span>
              </label>

              {/* Validity date range with calendar picker */}
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-700">
                  {t('settings.guestsSection.dateRangeLabel')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {t('settings.guestsSection.validFromLabel')} ({formatDateFr(validFrom)})
                    </label>
                    <input
                      type="date"
                      required
                      value={validFrom}
                      onChange={(e) => setValidFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {t('settings.guestsSection.validToLabel')} ({formatDateFr(validTo)})
                    </label>
                    <input
                      type="date"
                      required
                      min={validFrom}
                      value={validTo}
                      onChange={(e) => setValidTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Allowed time range (empty = 24h/24) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    {t('settings.guestsSection.timeRangeLabel')}
                  </span>
                  {(timeFrom || timeTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setTimeFrom('');
                        setTimeTo('');
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-900 underline cursor-pointer"
                    >
                      {t('settings.guestsSection.allDay')}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {t('settings.guestsSection.timeFromLabel')}
                    </label>
                    <input
                      type="time"
                      value={timeFrom}
                      onChange={(e) => setTimeFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {t('settings.guestsSection.timeToLabel')}
                    </label>
                    <input
                      type="time"
                      value={timeTo}
                      onChange={(e) => setTimeTo(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {t('settings.guestsSection.timeRangeHint')}
                </p>
              </div>

              {/* Days of the week */}
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-700">
                  {t('settings.guestsSection.daysLabel')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {dayItems.map(({ day, label }) => {
                    const selected = days.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleDay(day)}
                        className={`min-w-[44px] px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{saving ? t('common.saving') : t('common.save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
