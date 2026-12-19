import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  FolderOpen,
  HardDrive,
  Loader2,
  Save,
  Server,
  XCircle,
} from 'lucide-react';
import type { AlarmSystemState, StorageConfig } from '../types/alarm';
import { useI18n } from '../translations';
import { SearchableSelect } from './SearchableSelect';

interface StorageSettingsViewProps {
  system: AlarmSystemState;
  onSaveStorage: (patch: Partial<StorageConfig>) => Promise<void>;
  onTestStorage: (
    target: 'webdav' | 'ftp',
    config: Record<string, unknown>
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
}

const DEFAULT_HA_FOLDERS = [
  '/media/sentinelle',
  '/media',
  '/share/sentinelle',
  '/share',
  '/config/www/sentinelle',
  '/config/www',
  '/backup',
];

export const StorageSettingsView: React.FC<StorageSettingsViewProps> = ({
  system,
  onSaveStorage,
  onTestStorage,
}) => {
  const { t } = useI18n();
  const initial = system.storageConfig;

  const [localEnabled, setLocalEnabled] = useState(Boolean(initial?.local?.enabled));
  const [localFolder, setLocalFolder] = useState(initial?.local?.folder || '/media/sentinelle');

  const [webdavEnabled, setWebdavEnabled] = useState(Boolean(initial?.webdav?.enabled));
  const [webdavUrl, setWebdavUrl] = useState(initial?.webdav?.url || '');
  const [webdavUsername, setWebdavUsername] = useState(initial?.webdav?.username || '');
  const [webdavPassword, setWebdavPassword] = useState('');
  const [webdavRemoteFolder, setWebdavRemoteFolder] = useState(
    initial?.webdav?.remoteFolder || '/sentinelle'
  );

  const [ftpEnabled, setFtpEnabled] = useState(Boolean(initial?.ftp?.enabled));
  const [ftpHost, setFtpHost] = useState(initial?.ftp?.host || '');
  const [ftpPort, setFtpPort] = useState(String(initial?.ftp?.port || 21));
  const [ftpUsername, setFtpUsername] = useState(initial?.ftp?.username || '');
  const [ftpPassword, setFtpPassword] = useState('');
  const [ftpRemoteFolder, setFtpRemoteFolder] = useState(
    initial?.ftp?.remoteFolder || '/sentinelle'
  );

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const [webdavTesting, setWebdavTesting] = useState(false);
  const [webdavTestResult, setWebdavTestResult] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  const [ftpTesting, setFtpTesting] = useState(false);
  const [ftpTestResult, setFtpTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    const sc = system.storageConfig;
    if (!sc || dirtyRef.current) return;
    setLocalEnabled(Boolean(sc.local?.enabled));
    if (sc.local?.folder) setLocalFolder(sc.local.folder);
    setWebdavEnabled(Boolean(sc.webdav?.enabled));
    setWebdavUrl(sc.webdav?.url || '');
    setWebdavUsername(sc.webdav?.username || '');
    setWebdavRemoteFolder(sc.webdav?.remoteFolder || '/sentinelle');
    setFtpEnabled(Boolean(sc.ftp?.enabled));
    setFtpHost(sc.ftp?.host || '');
    setFtpPort(String(sc.ftp?.port || 21));
    setFtpUsername(sc.ftp?.username || '');
    setFtpRemoteFolder(sc.ftp?.remoteFolder || '/sentinelle');
  }, [system.storageConfig]);

  const folderOptions = useMemo(() => {
    const fromBackend =
      system.availableStorageFolders && system.availableStorageFolders.length > 0
        ? system.availableStorageFolders
        : DEFAULT_HA_FOLDERS;
    const set = new Set<string>(fromBackend);
    if (localFolder && !set.has(localFolder)) {
      set.add(localFolder);
    }
    return Array.from(set).map((dir) => ({ value: dir, label: dir }));
  }, [system.availableStorageFolders, localFolder]);

  const buildPayload = (overrides?: Partial<StorageConfig>): StorageConfig => {
    const parsedPort = Math.max(1, Math.min(65535, Number(ftpPort) || 21));
    return {
      local: {
        enabled: overrides?.local?.enabled ?? localEnabled,
        folder: (overrides?.local?.folder ?? localFolder).trim() || '/media/sentinelle',
      },
      webdav: {
        enabled: overrides?.webdav?.enabled ?? webdavEnabled,
        url: (overrides?.webdav?.url ?? webdavUrl).trim(),
        username: (overrides?.webdav?.username ?? webdavUsername).trim(),
        ...(webdavPassword ? { password: webdavPassword } : {}),
        remoteFolder: (overrides?.webdav?.remoteFolder ?? webdavRemoteFolder).trim() || '/sentinelle',
      },
      ftp: {
        enabled: overrides?.ftp?.enabled ?? ftpEnabled,
        host: (overrides?.ftp?.host ?? ftpHost).trim(),
        port: overrides?.ftp?.port ?? parsedPort,
        username: (overrides?.ftp?.username ?? ftpUsername).trim(),
        ...(ftpPassword ? { password: ftpPassword } : {}),
        remoteFolder: (overrides?.ftp?.remoteFolder ?? ftpRemoteFolder).trim() || '/sentinelle',
      },
    };
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    setSaveSuccess(false);
    try {
      await onSaveStorage(buildPayload());
      dirtyRef.current = false;
      setWebdavPassword('');
      setFtpPassword('');
      setSaveSuccess(true);
      window.setTimeout(() => setSaveSuccess(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (target: 'local' | 'webdav' | 'ftp', nextVal: boolean) => {
    if (target === 'local') setLocalEnabled(nextVal);
    if (target === 'webdav') setWebdavEnabled(nextVal);
    if (target === 'ftp') setFtpEnabled(nextVal);
    const payload = buildPayload({
      local: target === 'local' ? { enabled: nextVal, folder: localFolder } : undefined,
      webdav:
        target === 'webdav'
          ? {
              enabled: nextVal,
              url: webdavUrl,
              username: webdavUsername,
              remoteFolder: webdavRemoteFolder,
            }
          : undefined,
      ftp:
        target === 'ftp'
          ? {
              enabled: nextVal,
              host: ftpHost,
              port: Math.max(1, Math.min(65535, Number(ftpPort) || 21)),
              username: ftpUsername,
              remoteFolder: ftpRemoteFolder,
            }
          : undefined,
    });
    await onSaveStorage(payload);
    dirtyRef.current = false;
  };

  const handleTestWebDav = async () => {
    setWebdavTesting(true);
    setWebdavTestResult(null);
    try {
      const res = await onTestStorage('webdav', {
        url: webdavUrl.trim(),
        username: webdavUsername.trim(),
        ...(webdavPassword ? { password: webdavPassword } : {}),
        remoteFolder: webdavRemoteFolder.trim() || '/sentinelle',
      });
      setWebdavTestResult({
        ok: Boolean(res.ok),
        text: res.ok
          ? res.message || t('settings.storageSection.testSuccess')
          : res.error || t('settings.storageSection.testError'),
      });
    } catch (err) {
      setWebdavTestResult({
        ok: false,
        text: err instanceof Error ? err.message : t('settings.storageSection.testError'),
      });
    } finally {
      setWebdavTesting(false);
    }
  };

  const handleTestFtp = async () => {
    setFtpTesting(true);
    setFtpTestResult(null);
    try {
      const res = await onTestStorage('ftp', {
        host: ftpHost.trim(),
        port: Math.max(1, Math.min(65535, Number(ftpPort) || 21)),
        username: ftpUsername.trim(),
        ...(ftpPassword ? { password: ftpPassword } : {}),
        remoteFolder: ftpRemoteFolder.trim() || '/sentinelle',
      });
      setFtpTestResult({
        ok: Boolean(res.ok),
        text: res.ok
          ? res.message || t('settings.storageSection.testSuccess')
          : res.error || t('settings.storageSection.testError'),
      });
    } catch (err) {
      setFtpTestResult({
        ok: false,
        text: err instanceof Error ? err.message : t('settings.storageSection.testError'),
      });
    } finally {
      setFtpTesting(false);
    }
  };

  const renderSwitch = (checked: boolean, label: string, onClick: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
        checked ? 'bg-emerald-600' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {t('settings.storageSection.title')}
          </h2>
          <p className="text-xs text-slate-500 mt-1 max-w-3xl">
            {t('settings.storageSection.subtitle')}
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : saveSuccess ? (
            <Check className="w-4 h-4 text-emerald-400" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          <span>
            {saveSuccess
              ? t('settings.storageSection.saved')
              : t('settings.storageSection.saveBtn')}
          </span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* 1. Local Storage */}
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <HardDrive className="w-4 h-4 text-slate-700" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('settings.storageSection.localTitle')}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t('settings.storageSection.localDesc')}
                </p>
              </div>
            </div>
            {renderSwitch(localEnabled, t('settings.storageSection.localTitle'), () =>
              void handleToggle('local', !localEnabled)
            )}
          </div>

          <div className={localEnabled ? 'space-y-3' : 'space-y-3 opacity-60'}>
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
                <span>{t('settings.storageSection.localFolderLabel')}</span>
              </label>
              <SearchableSelect
                ariaLabel={t('settings.storageSection.localFolderLabel')}
                value={localFolder}
                onChange={(val) => {
                  const next = val.trim() || '/media/sentinelle';
                  dirtyRef.current = true;
                  setLocalFolder(next);
                  void onSaveStorage(buildPayload({ local: { enabled: localEnabled, folder: next } })).then(() => {
                    dirtyRef.current = false;
                  });
                }}
                options={folderOptions}
                searchPlaceholder={t('common.searchPlaceholder')}
                emptyText={t('common.noResults')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:border-slate-500"
              />
              <p className="text-[11px] text-slate-500 mt-1.5">
                {t('settings.storageSection.localFolderHint')}
              </p>
            </div>
          </div>
        </section>

        {/* 2. WebDAV Storage */}
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <Cloud className="w-4 h-4 text-slate-700" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('settings.storageSection.webdavTitle')}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t('settings.storageSection.webdavDesc')}
                </p>
              </div>
            </div>
            {renderSwitch(webdavEnabled, t('settings.storageSection.webdavTitle'), () =>
              void handleToggle('webdav', !webdavEnabled)
            )}
          </div>

          <div className={webdavEnabled ? 'space-y-3' : 'space-y-3 opacity-60'}>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.webdavUrlLabel')}
              </label>
              <input
                type="text"
                value={webdavUrl}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavUrl(e.target.value);
                }}
                placeholder="https://nas.local/remote.php/dav/files/user/"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.usernameLabel')}
              </label>
              <input
                type="text"
                autoComplete="off"
                value={webdavUsername}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavUsername(e.target.value);
                }}
                placeholder="utilisateur"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.passwordLabel')}
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={webdavPassword}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavPassword(e.target.value);
                }}
                placeholder={
                  system.storageConfig?.webdav?.hasPassword
                    ? t('settings.storageSection.passwordSavedPlaceholder')
                    : '••••••••'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.remoteFolderLabel')}
              </label>
              <input
                type="text"
                value={webdavRemoteFolder}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavRemoteFolder(e.target.value);
                }}
                placeholder="/sentinelle"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <button
              type="button"
              disabled={webdavTesting || !webdavUrl.trim()}
              onClick={() => void handleTestWebDav()}
              className="w-full min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {webdavTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{t('settings.storageSection.testWebdavBtn')}</span>
            </button>

            {webdavTestResult && (
              <div
                className={`rounded-lg border px-3 py-2 text-[11px] flex items-start gap-2 ${
                  webdavTestResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                {webdavTestResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                )}
                <span className="break-words min-w-0">{webdavTestResult.text}</span>
              </div>
            )}
          </div>
        </section>

        {/* 3. FTP Storage */}
        <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                <Server className="w-4 h-4 text-slate-700" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t('settings.storageSection.ftpTitle')}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {t('settings.storageSection.ftpDesc')}
                </p>
              </div>
            </div>
            {renderSwitch(ftpEnabled, t('settings.storageSection.ftpTitle'), () =>
              void handleToggle('ftp', !ftpEnabled)
            )}
          </div>

          <div className={ftpEnabled ? 'space-y-3' : 'space-y-3 opacity-60'}>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('settings.storageSection.ftpHostLabel')}
                </label>
                <input
                  type="text"
                  value={ftpHost}
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setFtpHost(e.target.value);
                  }}
                  placeholder="ftp.exemple.fr"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('settings.storageSection.ftpPortLabel')}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={ftpPort}
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setFtpPort(e.target.value.replace(/[^0-9]/g, ''));
                  }}
                  placeholder="21"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.usernameLabel')}
              </label>
              <input
                type="text"
                autoComplete="off"
                value={ftpUsername}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpUsername(e.target.value);
                }}
                placeholder="utilisateur"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.passwordLabel')}
              </label>
              <input
                type="password"
                autoComplete="new-password"
                value={ftpPassword}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpPassword(e.target.value);
                }}
                placeholder={
                  system.storageConfig?.ftp?.hasPassword
                    ? t('settings.storageSection.passwordSavedPlaceholder')
                    : '••••••••'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('settings.storageSection.ftpFolderLabel')}
              </label>
              <input
                type="text"
                value={ftpRemoteFolder}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpRemoteFolder(e.target.value);
                }}
                placeholder="/sentinelle"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
              />
            </div>

            <button
              type="button"
              disabled={ftpTesting || !ftpHost.trim()}
              onClick={() => void handleTestFtp()}
              className="w-full min-h-[38px] px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {ftpTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{t('settings.storageSection.testFtpBtn')}</span>
            </button>

            {ftpTestResult && (
              <div
                className={`rounded-lg border px-3 py-2 text-[11px] flex items-start gap-2 ${
                  ftpTestResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                {ftpTestResult.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                )}
                <span className="break-words min-w-0">{ftpTestResult.text}</span>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Note about multi-destination replication */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-600">
        {t('settings.storageSection.multiDestNote')}
      </div>
    </form>
  );
};
