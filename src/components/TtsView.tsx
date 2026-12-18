import React, { useEffect, useState } from 'react';
import { Megaphone, Pencil, Plus, Speaker, Trash2, Volume2, X } from 'lucide-react';
import type { AlarmSystemState, HaAvailableEntity, TtsRule, TtsSpeaker } from '../types/alarm';
import { useI18n } from '../translations';
import { SearchableSelect } from './SearchableSelect';

interface TtsViewProps {
  system: AlarmSystemState;
  availableSpeakers: HaAvailableEntity[];
  onAddSpeaker: (payload: {
    name: string;
    entityId: string;
    platform: 'google_home' | 'alexa';
    room: string;
    volume?: number;
  }) => Promise<void>;
  onUpdateSpeaker: (
    id: string,
    patch: Partial<Pick<TtsSpeaker, 'enabled' | 'volume' | 'name' | 'entityId' | 'platform' | 'room'>>
  ) => Promise<void>;
  onDeleteSpeaker: (id: string) => Promise<void>;
  onUpdateRule: (id: string, patch: Partial<TtsRule>) => Promise<void>;
  onAnnounce: (message: string, speakerIds: string[]) => Promise<void>;
}

export const TtsView: React.FC<TtsViewProps> = ({
  system,
  availableSpeakers,
  onAddSpeaker,
  onUpdateSpeaker,
  onDeleteSpeaker,
  onUpdateRule,
  onAnnounce,
}) => {
  const { t, ttsPresets } = useI18n();
  const [customMessage, setCustomMessage] = useState(ttsPresets[0] || '');
  const [edited, setEdited] = useState(false);
  const [selectedSpeakers, setSelectedSpeakers] = useState<string[]>(() =>
    system.speakers.filter((s) => s.enabled).map((s) => s.id)
  );
  const [sending, setSending] = useState(false);

  // Add speaker state
  const [showAddSpeaker, setShowAddSpeaker] = useState(false);
  const [selectedHaEntity, setSelectedHaEntity] = useState('');
  const [newName, setNewName] = useState('');
  const [newEntityId, setNewEntityId] = useState('');
  const [newPlatform, setNewPlatform] = useState<'google_home' | 'alexa'>('google_home');
  const [newRoom, setNewRoom] = useState('');

  // Edit speaker state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEntityId, setEditEntityId] = useState('');
  const [editPlatform, setEditPlatform] = useState<'google_home' | 'alexa'>('google_home');
  const [editRoom, setEditRoom] = useState('');

  useEffect(() => {
    if (!edited && ttsPresets[0]) {
      setCustomMessage(ttsPresets[0]);
    }
  }, [edited, ttsPresets]);

  const toggleTargetSpeaker = (id: string) => {
    setSelectedSpeakers((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customMessage.trim() || selectedSpeakers.length === 0) return;
    setSending(true);
    try {
      await onAnnounce(customMessage.trim(), selectedSpeakers);
    } finally {
      setSending(false);
    }
  };

  const handlePickHaSpeaker = (entityId: string) => {
    setSelectedHaEntity(entityId);
    const match = availableSpeakers.find((s) => s.entityId === entityId);
    if (match) {
      setNewEntityId(match.entityId);
      setNewName(match.name);
      setNewRoom(match.room || 'Maison');
      setNewPlatform(
        match.entityId.toLowerCase().includes('echo') || match.entityId.toLowerCase().includes('alexa')
          ? 'alexa'
          : 'google_home'
      );
    }
  };

  const resetAddSpeaker = () => {
    setShowAddSpeaker(false);
    setSelectedHaEntity('');
    setNewName('');
    setNewEntityId('');
    setNewPlatform('google_home');
    setNewRoom('');
  };

  const handleCreateSpeaker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newEntityId.trim()) return;
    await onAddSpeaker({
      name: newName.trim(),
      entityId: newEntityId.trim(),
      platform: newPlatform,
      room: newRoom.trim() || 'Maison',
      volume: 65,
    });
    resetAddSpeaker();
  };

  const startEditSpeaker = (spk: TtsSpeaker) => {
    setEditingId(spk.id);
    setEditName(spk.name);
    setEditEntityId(spk.entityId);
    setEditPlatform(spk.platform);
    setEditRoom(spk.room);
  };

  const handleSaveEditSpeaker = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    if (!editName.trim() || !editEntityId.trim()) return;
    await onUpdateSpeaker(id, {
      name: editName.trim(),
      entityId: editEntityId.trim(),
      platform: editPlatform,
      room: editRoom.trim() || 'Maison',
    });
    setEditingId(null);
  };

  return (
    <div className="space-y-8">
      {/* Live Announcement Composer */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t('tts.title')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('tts.subtitle')}</p>
        </div>

        <form onSubmit={(e) => void handleBroadcast(e)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="tts-msg" className="block text-xs font-medium text-slate-700">
              {t('tts.messageLabel')}
            </label>
            <textarea
              id="tts-msg"
              rows={2}
              value={customMessage}
              onChange={(e) => {
                setEdited(true);
                setCustomMessage(e.target.value);
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-slate-500"
            />
            <div className="flex flex-wrap gap-2">
              {ttsPresets.map((preset, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setEdited(true);
                    setCustomMessage(preset);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-700 transition-colors cursor-pointer text-left"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700">{t('tts.targetSpeakers')}</div>
            <div className="flex flex-wrap gap-2">
              {system.speakers.map((spk) => {
                const active = selectedSpeakers.includes(spk.id);
                return (
                  <button
                    key={spk.id}
                    type="button"
                    onClick={() => toggleTargetSpeaker(spk.id)}
                    className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {spk.name} ({spk.platform === 'google_home' ? 'Google' : 'Alexa'})
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={sending || !customMessage.trim() || selectedSpeakers.length === 0}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Megaphone className="w-4 h-4" />
            <span>{sending ? t('tts.broadcasting') : t('tts.broadcastBtn')}</span>
          </button>
        </form>
      </section>

      {/* Speakers List & CRUD */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{t('tts.speakersTitle')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{t('tts.speakersManageHint')}</p>
          </div>
          <button
            type="button"
            onClick={() => (showAddSpeaker ? resetAddSpeaker() : setShowAddSpeaker(true))}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t('tts.addSpeakerBtn')}</span>
          </button>
        </div>

        {showAddSpeaker && (
          <form
            onSubmit={(e) => void handleCreateSpeaker(e)}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {availableSpeakers.length > 0 && (
                <div className="sm:col-span-2 lg:col-span-4">
                  <SearchableSelect
                    value={selectedHaEntity}
                    onChange={handlePickHaSpeaker}
                    placeholder={t('tts.pickHaSpeakerPlaceholder')}
                    searchPlaceholder={t('common.searchPlaceholder')}
                    emptyText={t('common.noResults')}
                    options={availableSpeakers.map((ent) => ({
                      value: ent.entityId,
                      label: `${ent.name} (${ent.entityId})`,
                    }))}
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              )}

              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('tts.speakerNamePlaceholder')}
                className="rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <input
                type="text"
                required
                value={newEntityId}
                onChange={(e) => setNewEntityId(e.target.value)}
                placeholder={t('tts.speakerEntityPlaceholder')}
                className="rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
              />
              <SearchableSelect
                value={newPlatform}
                onChange={(val) => setNewPlatform(val as 'google_home' | 'alexa')}
                searchPlaceholder={t('common.searchPlaceholder')}
                emptyText={t('common.noResults')}
                options={[
                  { value: 'google_home', label: 'Google Home / Cast' },
                  { value: 'alexa', label: 'Amazon Alexa' },
                ]}
                className="w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              <input
                type="text"
                value={newRoom}
                onChange={(e) => setNewRoom(e.target.value)}
                placeholder={t('tts.speakerRoomPlaceholder')}
                className="rounded-lg bg-white border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
              >
                {t('tts.saveSpeakerBtn')}
              </button>
              <button
                type="button"
                onClick={resetAddSpeaker}
                className="min-h-[38px] px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium cursor-pointer"
              >
                {t('tts.cancelBtn')}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {system.speakers.map((spk) => {
            const isEditing = editingId === spk.id;
            return (
              <div
                key={spk.id}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                      <Speaker className="w-4 h-4 text-slate-700" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{spk.name}</div>
                      <div className="text-xs text-slate-500 font-mono truncate">
                        {spk.entityId} · {spk.room} ·{' '}
                        {spk.platform === 'google_home' ? 'Google Cast TTS' : 'Alexa Media Player'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onUpdateSpeaker(spk.id, { enabled: !spk.enabled })}
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer shrink-0 ${
                        spk.enabled
                          ? 'bg-emerald-600 border-emerald-700 text-white'
                          : 'bg-white border-slate-300 text-slate-600'
                      }`}
                    >
                      {spk.enabled ? t('tts.active') : t('tts.inactive')}
                    </button>
                    <button
                      type="button"
                      onClick={() => (isEditing ? setEditingId(null) : startEditSpeaker(spk))}
                      aria-label={t('tts.editSpeakerAria', { name: spk.name })}
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
                    >
                      {isEditing ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteSpeaker(spk.id)}
                      aria-label={t('tts.deleteSpeakerAria', { name: spk.name })}
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-300 bg-white hover:border-red-300 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <form
                    onSubmit={(e) => void handleSaveEditSpeaker(e, spk.id)}
                    className="rounded-lg bg-white border border-slate-200 p-3 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder={t('tts.speakerNamePlaceholder')}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                      />
                      <input
                        type="text"
                        required
                        value={editEntityId}
                        onChange={(e) => setEditEntityId(e.target.value)}
                        placeholder={t('tts.speakerEntityPlaceholder')}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono text-slate-900"
                      />
                      <SearchableSelect
                        value={editPlatform}
                        onChange={(val) => setEditPlatform(val as 'google_home' | 'alexa')}
                        searchPlaceholder={t('common.searchPlaceholder')}
                        emptyText={t('common.noResults')}
                        options={[
                          { value: 'google_home', label: 'Google Home / Cast' },
                          { value: 'alexa', label: 'Amazon Alexa' },
                        ]}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                      />
                      <input
                        type="text"
                        value={editRoom}
                        onChange={(e) => setEditRoom(e.target.value)}
                        placeholder={t('tts.speakerRoomPlaceholder')}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        className="min-h-[34px] px-3 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer"
                      >
                        {t('tts.saveSpeakerBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="min-h-[34px] px-3 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                      >
                        {t('tts.cancelBtn')}
                      </button>
                    </div>
                  </form>
                )}

                <div className="flex items-center gap-3">
                  <Volume2 className="w-4 h-4 text-slate-500 shrink-0" />
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={spk.volume}
                    onChange={(e) =>
                      void onUpdateSpeaker(spk.id, { volume: Number(e.target.value) })
                    }
                    aria-label={t('tts.volumeAria', { name: spk.name })}
                    className="flex-1 accent-slate-900"
                  />
                  <span className="text-xs font-mono text-slate-700 w-10 text-right tabular-nums">
                    {spk.volume}%
                  </span>
                </div>

                {spk.lastMessage && (
                  <div className="text-xs text-slate-600 border-t border-slate-200 pt-2">
                    {t('tts.lastAnnouncement', { message: spk.lastMessage })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Automated TTS Rules */}
      <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('tts.rulesTitle')}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{t('tts.availableVars')}</p>
        </div>

        <div className="divide-y divide-slate-100">
          {system.ttsRules.map((rule) => (
            <div key={rule.id} className="py-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="text-sm font-medium text-slate-900">
                  {t(`tts.ruleEvents.${rule.event}`) || rule.label}
                </div>
                <button
                  type="button"
                  onClick={() => void onUpdateRule(rule.id, { enabled: !rule.enabled })}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                    rule.enabled
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-300 text-slate-600'
                  }`}
                >
                  {rule.enabled ? t('tts.ruleEnabled') : t('tts.ruleDisabled')}
                </button>
              </div>
              <input
                type="text"
                defaultValue={rule.template}
                onBlur={(e) => {
                  if (e.target.value !== rule.template) {
                    void onUpdateRule(rule.id, { template: e.target.value });
                  }
                }}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:bg-white focus:outline-none focus:border-slate-500"
              />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
