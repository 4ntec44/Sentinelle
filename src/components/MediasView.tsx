import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { AlarmSystemState, MediaItem } from '../types/alarm';
import { useI18n } from '../translations';
import { useHaBridge } from '../services/haBridge';

interface MediasViewProps {
  system: AlarmSystemState;
}

type MediaFilter = 'all' | 'video' | 'snapshot';

interface MediaListResponse {
  ok?: boolean;
  items?: MediaItem[];
  folder?: string;
  localEnabled?: boolean;
  error?: string;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 o';
  if (bytes < 1024) return `${Math.round(bytes)} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg;
  }
  return fallback;
}

export const MediasView: React.FC<MediasViewProps> = ({ system }) => {
  const { t, languageMeta } = useI18n();
  const haBridge = useHaBridge();

  const [items, setItems] = useState<MediaItem[]>([]);
  const [folder, setFolder] = useState<string>(system.storageConfig?.local?.folder || '');
  const [localEnabled, setLocalEnabled] = useState<boolean>(
    Boolean(system.storageConfig?.local?.enabled)
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [selected, setSelected] = useState<MediaItem | null>(null);
  const [mediaSrc, setMediaSrc] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState<boolean>(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const blobUrlRef = useRef<string | null>(null);

  const revokeBlob = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeBlob();
    };
  }, [revokeBlob]);

  const loadMedias = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let data: MediaListResponse;
      if (haBridge?.isHaEmbedded && haBridge.hass) {
        data = await haBridge.hass.callWS<MediaListResponse>({
          type: 'sentinelle/list_media',
        });
      } else {
        const resp = await fetch('/api/media');
        data = (await resp.json()) as MediaListResponse;
        if (!resp.ok) {
          throw new Error(data.error || t('nav.serverError'));
        }
      }
      const list = Array.isArray(data.items) ? [...data.items] : [];
      list.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      setItems(list);
      if (typeof data.folder === 'string') setFolder(data.folder);
      if (typeof data.localEnabled === 'boolean') setLocalEnabled(data.localEnabled);
    } catch (err) {
      setError(getErrorMessage(err, t('nav.serverError')));
    } finally {
      setLoading(false);
    }
  }, [haBridge, t]);

  useEffect(() => {
    void loadMedias();
  }, [loadMedias, system.storageConfig?.local?.folder, system.storageConfig?.local?.enabled]);

  useEffect(() => {
    let cancelled = false;
    revokeBlob();
    setMediaSrc(null);
    setMediaError(null);

    if (!selected) {
      setMediaLoading(false);
      return;
    }

    const loadContent = async () => {
      if (haBridge?.isHaEmbedded && haBridge.hass) {
        setMediaLoading(true);
        try {
          const hass = haBridge.hass;
          let resp: Response;
          if (typeof hass.fetchWithAuth === 'function') {
            resp = await hass.fetchWithAuth(selected.url);
          } else {
            const token = hass.auth?.data?.access_token;
            resp = await fetch(selected.url, {
              headers: token ? { Authorization: `Bearer ${token}` } : {},
            });
          }
          if (!resp.ok) {
            throw new Error(t('medias.playerError'));
          }
          const blob = await resp.blob();
          if (cancelled) return;
          const objectUrl = URL.createObjectURL(blob);
          blobUrlRef.current = objectUrl;
          setMediaSrc(objectUrl);
        } catch {
          if (!cancelled) setMediaError(t('medias.playerError'));
        } finally {
          if (!cancelled) setMediaLoading(false);
        }
      } else {
        setMediaSrc(selected.url);
        setMediaLoading(false);
      }
    };

    void loadContent();
    return () => {
      cancelled = true;
    };
  }, [selected, haBridge, revokeBlob, t]);

  const handleOpenMedia = (item: MediaItem) => {
    setSelected(item);
  };

  const handleClosePlayer = useCallback(() => {
    setSelected(null);
    revokeBlob();
    setMediaSrc(null);
    setMediaError(null);
  }, [revokeBlob]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClosePlayer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, handleClosePlayer]);

  const handleDelete = async (item: MediaItem) => {
    setDeletingId(item.id);
    setError(null);
    try {
      if (haBridge?.isHaEmbedded && haBridge.hass) {
        const res = await haBridge.hass.callWS<{ ok?: boolean; error?: string }>({
          type: 'sentinelle/delete_media',
          filename: item.id,
        });
        if (res && res.ok === false) {
          throw new Error(res.error || t('nav.actionImpossible'));
        }
      } else {
        const resp = await fetch(`/api/media/${encodeURIComponent(item.name)}`, {
          method: 'DELETE',
        });
        const data = (await resp.json()) as { ok?: boolean; error?: string };
        if (!resp.ok || data.ok === false) {
          throw new Error(data.error || t('nav.actionImpossible'));
        }
      }
      if (selected?.id === item.id) {
        handleClosePlayer();
      }
      setItems((prev) => prev.filter((x) => x.id !== item.id));
    } catch (err) {
      setError(getErrorMessage(err, t('nav.actionImpossible')));
    } finally {
      setDeletingId(null);
    }
  };

  const counts = useMemo(() => {
    let videos = 0;
    let snapshots = 0;
    for (const item of items) {
      if (item.type === 'video') videos += 1;
      else snapshots += 1;
    }
    return { all: items.length, videos, snapshots };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.type === filter);
  }, [items, filter]);

  const formatDateTime = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(languageMeta.locale, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    });
  };

  return (
    <section className="rounded-2xl bg-white border border-slate-200 p-5 md:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Film className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-slate-900">{t('medias.title')}</h1>
            <p className="text-xs text-slate-500 mt-1">{t('medias.subtitle')}</p>
            {folder && (
              <div className="inline-flex items-center gap-1.5 mt-2 text-[11px] font-mono text-slate-600 bg-slate-100 border border-slate-200 rounded-md px-2 py-0.5">
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[320px]">
                  {t('medias.folderLabel', { folder })}
                </span>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadMedias()}
          disabled={loading}
          className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('medias.refresh')}</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ['all', t('medias.filterAll'), counts.all],
            ['video', t('medias.filterVideos'), counts.videos],
            ['snapshot', t('medias.filterSnapshots'), counts.snapshots],
          ] as Array<[MediaFilter, string, number]>
        ).map(([key, label, count]) => {
          const active = filter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-2 transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {key === 'video' && <Film className="w-3.5 h-3.5" />}
              {key === 'snapshot' && <ImageIcon className="w-3.5 h-3.5" />}
              <span>{label}</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Error */}
      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-900 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-1 text-red-700 hover:text-red-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Media list follows below; selected media opens in a centered modal overlay */}

      {/* List / Table */}
      {loading && items.length === 0 ? (
        <div className="py-14 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>{t('medias.loading')}</span>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <Camera className="w-6 h-6" />
          </div>
          <p className="text-sm font-medium text-slate-800">{t('medias.empty')}</p>
          {!localEnabled && (
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {t('medias.localDisabledHint')}
            </p>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wide text-slate-600">
                <th className="py-3 px-4">{t('medias.colName')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('medias.colDate')}</th>
                <th className="py-3 px-4 whitespace-nowrap">{t('medias.colSize')}</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">{t('medias.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredItems.map((item) => {
                const isSelected = selected?.id === item.id;
                const isDeleting = deletingId === item.id;
                return (
                  <tr
                    key={item.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleOpenMedia(item)}
                        className="group inline-flex items-center gap-2.5 text-left cursor-pointer min-w-0 max-w-full"
                      >
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                            item.type === 'video'
                              ? 'bg-red-50 border-red-200 text-red-700'
                              : 'bg-sky-50 border-sky-200 text-sky-700'
                          }`}
                        >
                          {item.type === 'video' ? (
                            <Play className="w-3.5 h-3.5" />
                          ) : (
                            <ImageIcon className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium text-slate-900 group-hover:underline truncate">
                            {item.name}
                          </span>
                          <span className="block text-[10px] uppercase tracking-wide text-slate-500">
                            {item.type === 'video'
                              ? t('medias.typeVideo')
                              : t('medias.typeSnapshot')}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-slate-700 font-mono tabular-nums whitespace-nowrap">
                      {formatDateTime(item.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-slate-700 font-mono tabular-nums whitespace-nowrap">
                      {formatFileSize(item.size)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDelete(item)}
                        aria-label={t('medias.deleteAria', { name: item.name })}
                        title={t('medias.deleteAria', { name: item.name })}
                        className="min-h-[34px] min-w-[34px] px-2.5 rounded-lg border border-slate-200 bg-white hover:border-red-300 hover:bg-red-50 text-slate-500 hover:text-red-600 disabled:opacity-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {/* Modal Media Player */}
      {selected && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selected.name}
          onClick={handleClosePlayer}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-3 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-slate-700 bg-slate-950 text-white overflow-hidden shadow-2xl flex flex-col"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {selected.type === 'video' ? (
                  <Film className="w-4 h-4 text-red-400 shrink-0" />
                ) : (
                  <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{selected.name}</div>
                  <div className="text-[11px] text-slate-300 font-mono tabular-nums">
                    {formatDateTime(selected.createdAt)} · {formatFileSize(selected.size)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDelete(selected)}
                  disabled={deletingId === selected.id}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {deletingId === selected.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">{t('medias.deleteAria', { name: selected.name })}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClosePlayer}
                  aria-label={t('medias.closePlayer')}
                  title={t('medias.closePlayer')}
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-[260px] p-3 sm:p-4 flex items-center justify-center bg-black overflow-auto">
              {mediaLoading ? (
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t('medias.loading')}</span>
                </div>
              ) : mediaError ? (
                <div className="text-xs text-red-300 px-4 py-6 text-center">{mediaError}</div>
              ) : mediaSrc ? (
                selected.type === 'video' ? (
                  <video
                    key={selected.id}
                    controls
                    autoPlay
                    playsInline
                    src={mediaSrc}
                    className="w-full max-h-[75vh] rounded-lg bg-black"
                  />
                ) : (
                  <img
                    key={selected.id}
                    src={mediaSrc}
                    alt={selected.name}
                    className="max-h-[75vh] max-w-full w-auto mx-auto object-contain rounded-lg"
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
