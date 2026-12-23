import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  FolderOpen,
  HardDrive,
  Loader2,
  Network,
  Save,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AlarmSystemState, StorageConfig, StorageProviderId } from '../types/alarm';
import { useI18n } from '../translations';
import { SearchableSelect } from './SearchableSelect';
import { PasswordInput } from './PasswordInput';
import { SettingsTabHeader } from './SettingsSectionHeader';

interface StorageSettingsViewProps {
  system: AlarmSystemState;
  onSaveStorage: (patch: Partial<StorageConfig>) => Promise<void>;
  onTestStorage: (
    target: 'webdav' | 'ftp' | 'samba',
    config: Record<string, unknown>
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
}

interface StorageProviderDefinition {
  id: StorageProviderId;
  title: string;
  description: string;
  icon: React.ReactNode;
  enabled: boolean;
  summary: string;
  renderContent: () => React.ReactNode;
}

const DEFAULT_HA_FOLDERS = [
  '/media/sentinelle',
  '/media',
  '/share/sentinelle',
  '/share',
  '/backup',
];

export const StorageSettingsView: React.FC<StorageSettingsViewProps> = ({
  system,
  onSaveStorage,
  onTestStorage,
}) => {
  const { t } = useI18n();
  const initial = system.storageConfig;

  const [expandedId, setExpandedId] = useState<StorageProviderId | null>(null);

  const defaultRetention = (
    src?: {
      maxFiles?: number;
      maxSizeMb?: number;
      maxTriggerMinutes?: number;
      maxRetentionDays?: number;
      deleteOnMediaDelete?: boolean;
    },
    defaultDelete = false
  ) => ({
    maxFiles: String(src?.maxFiles ?? 200),
    maxSizeMb: String(src?.maxSizeMb ?? 1024),
    maxTriggerMinutes: String(src?.maxTriggerMinutes ?? 10),
    maxRetentionDays: String(src?.maxRetentionDays ?? 30),
    deleteOnMediaDelete:
      src?.deleteOnMediaDelete !== undefined ? Boolean(src.deleteOnMediaDelete) : defaultDelete,
  });

  const [localEnabled, setLocalEnabled] = useState(Boolean(initial?.local?.enabled));
  const [localFolder, setLocalFolder] = useState(initial?.local?.folder || '/media/sentinelle');
  const [retentionByProvider, setRetentionByProvider] = useState<
    Record<
      StorageProviderId,
      {
        maxFiles: string;
        maxSizeMb: string;
        maxTriggerMinutes: string;
        maxRetentionDays: string;
        deleteOnMediaDelete: boolean;
      }
    >
  >({
    local: defaultRetention(initial?.local, true),
    webdav: defaultRetention(initial?.webdav, false),
    ftp: defaultRetention(initial?.ftp, false),
    samba: defaultRetention(initial?.samba, false),
  });

  const [webdavEnabled, setWebdavEnabled] = useState(Boolean(initial?.webdav?.enabled));
  const [webdavUrl, setWebdavUrl] = useState(initial?.webdav?.url || '');
  const [webdavUsername, setWebdavUsername] = useState(initial?.webdav?.username || '');
  const [webdavPassword, setWebdavPassword] = useState('');
  const [webdavRemoteFolder, setWebdavRemoteFolder] = useState(
    initial?.webdav?.remoteFolder || '/sentinelle'
  );
  const [webdavVerifySsl, setWebdavVerifySsl] = useState(
    initial?.webdav?.verifySsl !== false
  );

  const [ftpEnabled, setFtpEnabled] = useState(Boolean(initial?.ftp?.enabled));
  const [ftpHost, setFtpHost] = useState(initial?.ftp?.host || '');
  const [ftpPort, setFtpPort] = useState(String(initial?.ftp?.port || 21));
  const [ftpUsername, setFtpUsername] = useState(initial?.ftp?.username || '');
  const [ftpPassword, setFtpPassword] = useState('');
  const [ftpRemoteFolder, setFtpRemoteFolder] = useState(
    initial?.ftp?.remoteFolder || '/sentinelle'
  );

  const [sambaEnabled, setSambaEnabled] = useState(Boolean(initial?.samba?.enabled));
  const [sambaHost, setSambaHost] = useState(initial?.samba?.host || '');
  const [sambaPort, setSambaPort] = useState(String(initial?.samba?.port || 445));
  const [sambaShare, setSambaShare] = useState(initial?.samba?.share || '');
  const [sambaDomain, setSambaDomain] = useState(initial?.samba?.domain || '');
  const [sambaUsername, setSambaUsername] = useState(initial?.samba?.username || '');
  const [sambaPassword, setSambaPassword] = useState('');
  const [sambaRemoteFolder, setSambaRemoteFolder] = useState(
    initial?.samba?.remoteFolder || '/sentinelle'
  );

  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const [testingTarget, setTestingTarget] = useState<'webdav' | 'ftp' | 'samba' | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<'webdav' | 'ftp' | 'samba', { ok: boolean; text: string }>>
  >({});

  const dirtyRef = useRef(false);

  useEffect(() => {
    const sc = system.storageConfig;
    if (!sc || dirtyRef.current) return;
    setLocalEnabled(Boolean(sc.local?.enabled));
    if (sc.local?.folder) setLocalFolder(sc.local.folder);
    setRetentionByProvider({
      local: defaultRetention(sc.local, true),
      webdav: defaultRetention(sc.webdav, false),
      ftp: defaultRetention(sc.ftp, false),
      samba: defaultRetention(sc.samba, false),
    });

    setWebdavEnabled(Boolean(sc.webdav?.enabled));
    setWebdavUrl(sc.webdav?.url || '');
    setWebdavUsername(sc.webdav?.username || '');
    setWebdavRemoteFolder(sc.webdav?.remoteFolder || '/sentinelle');
    setWebdavVerifySsl(sc.webdav?.verifySsl !== false);

    setFtpEnabled(Boolean(sc.ftp?.enabled));
    setFtpHost(sc.ftp?.host || '');
    setFtpPort(String(sc.ftp?.port || 21));
    setFtpUsername(sc.ftp?.username || '');
    setFtpRemoteFolder(sc.ftp?.remoteFolder || '/sentinelle');

    setSambaEnabled(Boolean(sc.samba?.enabled));
    setSambaHost(sc.samba?.host || '');
    setSambaPort(String(sc.samba?.port || 445));
    setSambaShare(sc.samba?.share || '');
    setSambaDomain(sc.samba?.domain || '');
    setSambaUsername(sc.samba?.username || '');
    setSambaRemoteFolder(sc.samba?.remoteFolder || '/sentinelle');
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

  const parseRetention = (id: StorageProviderId) => {
    const r = retentionByProvider[id];
    const parsedDays = Number(r.maxRetentionDays);
    return {
      maxFiles: Math.max(20, Math.min(5000, Math.round(Number(r.maxFiles) || 200))),
      maxSizeMb: Math.max(50, Math.min(51200, Math.round(Number(r.maxSizeMb) || 1024))),
      maxTriggerMinutes: Math.max(1, Math.min(120, Math.round(Number(r.maxTriggerMinutes) || 10))),
      maxRetentionDays: Number.isFinite(parsedDays)
        ? Math.max(0, Math.min(3650, Math.round(parsedDays)))
        : 30,
      deleteOnMediaDelete: Boolean(r.deleteOnMediaDelete),
    };
  };

  const formatRetentionSummary = (id: StorageProviderId) => {
    const r = parseRetention(id);
    const daysTxt =
      r.maxRetentionDays === 0
        ? t('settings.storageSection.retentionDaysUnlimited')
        : `${r.maxRetentionDays} j`;
    return `${r.maxFiles} fich. · ${r.maxSizeMb} Mo · ${r.maxTriggerMinutes} min · ${daysTxt}`;
  };

  const buildPayload = (overrides?: Partial<StorageConfig>): StorageConfig => {
    const parsedFtpPort = Math.max(1, Math.min(65535, Number(ftpPort) || 21));
    const parsedSambaPort = Math.max(1, Math.min(65535, Number(sambaPort) || 445));
    return {
      local: {
        enabled: overrides?.local?.enabled ?? localEnabled,
        folder: (overrides?.local?.folder ?? localFolder).trim() || '/media/sentinelle',
        ...parseRetention('local'),
        ...(overrides?.local?.maxFiles !== undefined ? { maxFiles: overrides.local.maxFiles } : {}),
        ...(overrides?.local?.maxSizeMb !== undefined ? { maxSizeMb: overrides.local.maxSizeMb } : {}),
        ...(overrides?.local?.maxTriggerMinutes !== undefined ? { maxTriggerMinutes: overrides.local.maxTriggerMinutes } : {}),
        ...(overrides?.local?.maxRetentionDays !== undefined ? { maxRetentionDays: overrides.local.maxRetentionDays } : {}),
      },
      webdav: {
        enabled: overrides?.webdav?.enabled ?? webdavEnabled,
        url: (overrides?.webdav?.url ?? webdavUrl).trim(),
        username: (overrides?.webdav?.username ?? webdavUsername).trim(),
        ...(webdavPassword ? { password: webdavPassword } : {}),
        remoteFolder: (overrides?.webdav?.remoteFolder ?? webdavRemoteFolder).trim() || '/sentinelle',
        verifySsl: overrides?.webdav?.verifySsl ?? webdavVerifySsl,
        ...parseRetention('webdav'),
      },
      ftp: {
        enabled: overrides?.ftp?.enabled ?? ftpEnabled,
        host: (overrides?.ftp?.host ?? ftpHost).trim(),
        port: overrides?.ftp?.port ?? parsedFtpPort,
        username: (overrides?.ftp?.username ?? ftpUsername).trim(),
        ...(ftpPassword ? { password: ftpPassword } : {}),
        remoteFolder: (overrides?.ftp?.remoteFolder ?? ftpRemoteFolder).trim() || '/sentinelle',
        ...parseRetention('ftp'),
      },
      samba: {
        enabled: overrides?.samba?.enabled ?? sambaEnabled,
        host: (overrides?.samba?.host ?? sambaHost).trim(),
        port: overrides?.samba?.port ?? parsedSambaPort,
        share: (overrides?.samba?.share ?? sambaShare).trim(),
        domain: (overrides?.samba?.domain ?? sambaDomain).trim(),
        username: (overrides?.samba?.username ?? sambaUsername).trim(),
        ...(sambaPassword ? { password: sambaPassword } : {}),
        remoteFolder: (overrides?.samba?.remoteFolder ?? sambaRemoteFolder).trim() || '/sentinelle',
        ...parseRetention('samba'),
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
      setSambaPassword('');
      setSaveSuccess(true);
      window.setTimeout(() => setSaveSuccess(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (target: StorageProviderId, nextVal: boolean) => {
    if (target === 'local') setLocalEnabled(nextVal);
    if (target === 'webdav') setWebdavEnabled(nextVal);
    if (target === 'ftp') setFtpEnabled(nextVal);
    if (target === 'samba') setSambaEnabled(nextVal);
    const payload = buildPayload({
      local: target === 'local' ? { enabled: nextVal, folder: localFolder } : undefined,
      webdav:
        target === 'webdav'
          ? {
              enabled: nextVal,
              url: webdavUrl,
              username: webdavUsername,
              remoteFolder: webdavRemoteFolder,
              verifySsl: webdavVerifySsl,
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
      samba:
        target === 'samba'
          ? {
              enabled: nextVal,
              host: sambaHost,
              port: Math.max(1, Math.min(65535, Number(sambaPort) || 445)),
              share: sambaShare,
              domain: sambaDomain,
              username: sambaUsername,
              remoteFolder: sambaRemoteFolder,
            }
          : undefined,
    });
    await onSaveStorage(payload);
    dirtyRef.current = false;
  };

  const runTest = async (
    target: 'webdav' | 'ftp' | 'samba',
    config: Record<string, unknown>
  ) => {
    setTestingTarget(target);
    setTestResults((prev) => ({ ...prev, [target]: undefined }));
    try {
      const res = await onTestStorage(target, config);
      setTestResults((prev) => ({
        ...prev,
        [target]: {
          ok: Boolean(res.ok),
          text: res.ok
            ? res.message || t('settings.storageSection.testSuccess')
            : res.error || t('settings.storageSection.testError'),
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [target]: {
          ok: false,
          text: err instanceof Error ? err.message : t('settings.storageSection.testError'),
        },
      }));
    } finally {
      setTestingTarget(null);
    }
  };

  const renderSwitch = (checked: boolean, label: string, onClick: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
        checked ? 'bg-emerald-600' : 'bg-slate-300'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );

  const renderTestFooter = (
    target: 'webdav' | 'ftp' | 'samba',
    label: string,
    disabled: boolean,
    onTest: () => void
  ) => {
    const result = testResults[target];
    const isTesting = testingTarget === target;
    return (
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2 border-t border-slate-100">
        <button
          type="button"
          disabled={isTesting || disabled}
          onClick={onTest}
          className="min-h-[34px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          {isTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>{label}</span>
        </button>

        {result && (
          <div
            className={`flex-1 min-w-0 rounded-lg border px-2.5 py-1.5 text-[11px] flex items-start gap-1.5 ${
              result.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {result.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
            )}
            <span className="break-words min-w-0">{result.text}</span>
          </div>
        )}
      </div>
    );
  };

  const inputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500';
  const monoInputCls = `${inputCls} font-mono`;
  const labelCls = 'block text-[11px] font-medium text-slate-700 mb-1';

  const updateRetention = (
    id: StorageProviderId,
    field: 'maxFiles' | 'maxSizeMb' | 'maxTriggerMinutes' | 'maxRetentionDays',
    value: string
  ) => {
    dirtyRef.current = true;
    setRetentionByProvider((prev) => ({
      ...prev,
      [id]: { ...prev[id], [field]: value },
    }));
  };

  // Reusable retention & auto-cleanup block available for every current and future storage provider.
  const renderRetentionControls = (id: StorageProviderId) => {
    const r = retentionByProvider[id];
    return (
      <div className="pt-2.5 border-t border-slate-200/80 space-y-2">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className={labelCls}>{t('settings.storageSection.maxFilesLabel')}</label>
            <input
              type="number"
              min={20}
              max={5000}
              value={r.maxFiles}
              onChange={(e) => updateRetention(id, 'maxFiles', e.target.value)}
              className={monoInputCls}
            />
          </div>
          <div>
            <label className={labelCls}>{t('settings.storageSection.maxSizeMbLabel')}</label>
            <input
              type="number"
              min={50}
              max={51200}
              value={r.maxSizeMb}
              onChange={(e) => updateRetention(id, 'maxSizeMb', e.target.value)}
              className={monoInputCls}
            />
          </div>
          <div>
            <label className={labelCls}>
              {t('settings.storageSection.maxTriggerMinutesLabel')}
            </label>
            <input
              type="number"
              min={1}
              max={120}
              value={r.maxTriggerMinutes}
              onChange={(e) => updateRetention(id, 'maxTriggerMinutes', e.target.value)}
              className={monoInputCls}
            />
          </div>
          <div>
            <label className={labelCls}>
              {t('settings.storageSection.maxRetentionDaysLabel')}
            </label>
            <input
              type="number"
              min={0}
              max={3650}
              value={r.maxRetentionDays}
              onChange={(e) => updateRetention(id, 'maxRetentionDays', e.target.value)}
              className={monoInputCls}
            />
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          {t('settings.storageSection.retentionHint')}
        </p>
        <label className="mt-2 pt-2.5 border-t border-slate-200/70 flex items-start gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(r.deleteOnMediaDelete)}
            onChange={(e) => {
              const checked = e.target.checked;
              dirtyRef.current = true;
              setRetentionByProvider((prev) => ({
                ...prev,
                [id]: { ...prev[id], deleteOnMediaDelete: checked },
              }));
            }}
            className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-0"
          />
          <span className="min-w-0">
            <span className="block text-[11px] font-medium text-slate-800">
              {t('settings.storageSection.deleteOnMediaDeleteLabel')}
            </span>
            <span className="block text-[11px] text-slate-500">
              {t('settings.storageSection.deleteOnMediaDeleteHint')}
            </span>
          </span>
        </label>
      </div>
    );
  };

  // Declarative provider registry: adding S3, SFTP, Google Drive, NFS, etc. only requires appending an entry.
  const providers: StorageProviderDefinition[] = [
    {
      id: 'local',
      title: t('settings.storageSection.localTitle'),
      description: t('settings.storageSection.localDesc'),
      icon: <HardDrive className="w-4 h-4" />,
      enabled: localEnabled,
      summary: `${localFolder || '/media/sentinelle'} · ${formatRetentionSummary('local')}`,
      renderContent: () => (
        <div className="space-y-3">
          <div>
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 mb-1">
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
                void onSaveStorage(
                  buildPayload({ local: { enabled: localEnabled, folder: next } })
                ).then(() => {
                  dirtyRef.current = false;
                });
              }}
              options={folderOptions}
              searchPlaceholder={t('common.searchPlaceholder')}
              emptyText={t('common.noResults')}
              className={monoInputCls}
            />
          </div>
          <p className="text-[11px] text-slate-500">
            {t('settings.storageSection.localFolderHint')}
          </p>
          {renderRetentionControls('local')}
        </div>
      ),
    },
    {
      id: 'webdav',
      title: t('settings.storageSection.webdavTitle'),
      description: t('settings.storageSection.webdavDesc'),
      icon: <Cloud className="w-4 h-4" />,
      enabled: webdavEnabled,
      summary: webdavUrl.trim()
        ? `${webdavUrl.trim()} → ${webdavRemoteFolder || '/sentinelle'} · ${formatRetentionSummary('webdav')}`
        : t('settings.storageSection.notConfigured'),
      renderContent: () => (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="md:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.webdavUrlLabel')}</label>
              <input
                type="text"
                value={webdavUrl}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavUrl(e.target.value);
                }}
                placeholder="https://cloud.exemple.fr/remote.php/dav/files/utilisateur/"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.remoteFolderLabel')}</label>
              <input
                type="text"
                value={webdavRemoteFolder}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavRemoteFolder(e.target.value);
                }}
                placeholder="/sentinelle"
                className={monoInputCls}
              />
            </div>
            <div className="flex items-end">
              <label className="w-full min-h-[32px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white flex items-center gap-2 text-[11px] font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={webdavVerifySsl}
                  onChange={(e) => {
                    dirtyRef.current = true;
                    setWebdavVerifySsl(e.target.checked);
                  }}
                  className="rounded border-slate-300 text-slate-900 focus:ring-0"
                />
                <ShieldCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">{t('settings.storageSection.verifySslLabel')}</span>
              </label>
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.usernameLabel')}</label>
              <input
                type="text"
                autoComplete="off"
                value={webdavUsername}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setWebdavUsername(e.target.value);
                }}
                placeholder="utilisateur"
                className={inputCls}
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.passwordLabel')}</label>
              <PasswordInput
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
                className={inputCls}
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {t('settings.storageSection.nextcloudHint')}
          </p>
          {renderRetentionControls('webdav')}
          {renderTestFooter(
            'webdav',
            t('settings.storageSection.testWebdavBtn'),
            !webdavUrl.trim(),
            () =>
              void runTest('webdav', {
                url: webdavUrl.trim(),
                username: webdavUsername.trim(),
                ...(webdavPassword ? { password: webdavPassword } : {}),
                remoteFolder: webdavRemoteFolder.trim() || '/sentinelle',
                verifySsl: webdavVerifySsl,
              })
          )}
        </div>
      ),
    },
    {
      id: 'ftp',
      title: t('settings.storageSection.ftpTitle'),
      description: t('settings.storageSection.ftpDesc'),
      icon: <Server className="w-4 h-4" />,
      enabled: ftpEnabled,
      summary: ftpHost.trim()
        ? `${ftpHost.trim()}:${ftpPort || 21} → ${ftpRemoteFolder || '/sentinelle'} · ${formatRetentionSummary('ftp')}`
        : t('settings.storageSection.notConfigured'),
      renderContent: () => (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.ftpHostLabel')}</label>
              <input
                type="text"
                value={ftpHost}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpHost(e.target.value);
                }}
                placeholder="ftp.exemple.fr"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.ftpPortLabel')}</label>
              <input
                type="text"
                inputMode="numeric"
                value={ftpPort}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpPort(e.target.value.replace(/[^0-9]/g, ''));
                }}
                placeholder="21"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.ftpFolderLabel')}</label>
              <input
                type="text"
                value={ftpRemoteFolder}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpRemoteFolder(e.target.value);
                }}
                placeholder="/sentinelle"
                className={monoInputCls}
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.usernameLabel')}</label>
              <input
                type="text"
                autoComplete="off"
                value={ftpUsername}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFtpUsername(e.target.value);
                }}
                placeholder="utilisateur"
                className={inputCls}
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.passwordLabel')}</label>
              <PasswordInput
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
                className={inputCls}
              />
            </div>
          </div>
          {renderRetentionControls('ftp')}
          {renderTestFooter('ftp', t('settings.storageSection.testFtpBtn'), !ftpHost.trim(), () =>
            void runTest('ftp', {
              host: ftpHost.trim(),
              port: Math.max(1, Math.min(65535, Number(ftpPort) || 21)),
              username: ftpUsername.trim(),
              ...(ftpPassword ? { password: ftpPassword } : {}),
              remoteFolder: ftpRemoteFolder.trim() || '/sentinelle',
            })
          )}
        </div>
      ),
    },
    {
      id: 'samba',
      title: t('settings.storageSection.sambaTitle'),
      description: t('settings.storageSection.sambaDesc'),
      icon: <Network className="w-4 h-4" />,
      enabled: sambaEnabled,
      summary:
        sambaHost.trim() && sambaShare.trim()
          ? `//${sambaHost.trim()}:${sambaPort || 445}/${sambaShare.trim()}${
              sambaRemoteFolder.trim()
                ? `/${sambaRemoteFolder.trim().replace(/^\/+/, '')}`
                : ''
            } · ${formatRetentionSummary('samba')}`
          : t('settings.storageSection.notConfigured'),
      renderContent: () => (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className={labelCls}>{t('settings.storageSection.sambaHostLabel')}</label>
              <input
                type="text"
                value={sambaHost}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaHost(e.target.value);
                }}
                placeholder="192.168.1.50"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.sambaPortLabel')}</label>
              <input
                type="text"
                inputMode="numeric"
                value={sambaPort}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaPort(e.target.value.replace(/[^0-9]/g, ''));
                }}
                placeholder="445"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.sambaShareLabel')}</label>
              <input
                type="text"
                value={sambaShare}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaShare(e.target.value);
                }}
                placeholder="camera"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.remoteFolderLabel')}</label>
              <input
                type="text"
                value={sambaRemoteFolder}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaRemoteFolder(e.target.value);
                }}
                placeholder="/sentinelle"
                className={monoInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.sambaDomainLabel')}</label>
              <input
                type="text"
                autoComplete="off"
                value={sambaDomain}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaDomain(e.target.value);
                }}
                placeholder="WORKGROUP"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{t('settings.storageSection.usernameLabel')}</label>
              <input
                type="text"
                autoComplete="off"
                value={sambaUsername}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaUsername(e.target.value);
                }}
                placeholder="utilisateur"
                className={inputCls}
              />
            </div>
            <div className="md:col-span-2">
              <label className={labelCls}>{t('settings.storageSection.passwordLabel')}</label>
              <PasswordInput
                autoComplete="new-password"
                value={sambaPassword}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setSambaPassword(e.target.value);
                }}
                placeholder={
                  system.storageConfig?.samba?.hasPassword
                    ? t('settings.storageSection.passwordSavedPlaceholder')
                    : '••••••••'
                }
                className={inputCls}
              />
            </div>
          </div>
          {renderRetentionControls('samba')}
          {renderTestFooter(
            'samba',
            t('settings.storageSection.testSambaBtn'),
            !sambaHost.trim() || !sambaShare.trim(),
            () =>
              void runTest('samba', {
                host: sambaHost.trim(),
                port: Math.max(1, Math.min(65535, Number(sambaPort) || 445)),
                share: sambaShare.trim(),
                domain: sambaDomain.trim(),
                username: sambaUsername.trim(),
                ...(sambaPassword ? { password: sambaPassword } : {}),
                remoteFolder: sambaRemoteFolder.trim() || '/sentinelle',
              })
          )}
        </div>
      ),
    },
  ];

  const activeCount = providers.filter((p) => p.enabled).length;

  return (
    <form onSubmit={handleSave} className="space-y-4">
      {/* Uniform Tab Header */}
      <SettingsTabHeader
        title={t('settings.storageSection.title')}
        subtitle={t('settings.storageSection.subtitle')}
        icon={<HardDrive className="w-5 h-5" />}
        actions={
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-700 tabular-nums">
              {t('settings.storageSection.activeSummary', {
                active: activeCount,
                total: providers.length,
              })}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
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
        }
      />

      {/* Compact, extensible expandable provider list */}
      <section className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100 overflow-hidden">
        {providers.map((provider) => {
          const isOpen = expandedId === provider.id;
          return (
            <div key={provider.id} className="transition-colors">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                onClick={() => setExpandedId(isOpen ? null : provider.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setExpandedId(isOpen ? null : provider.id);
                  }
                }}
                className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors cursor-pointer select-none"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                      provider.enabled
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    {provider.icon}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {provider.title}
                      </span>
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${
                          provider.enabled
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {provider.enabled
                          ? t('settings.storageSection.statusActive')
                          : t('settings.storageSection.statusInactive')}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                      {provider.summary}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {renderSwitch(provider.enabled, provider.title, () =>
                    void handleToggle(provider.id, !provider.enabled)
                  )}
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-slate-700' : ''
                    }`}
                  />
                </div>
              </div>

              {isOpen && (
                <div className="px-4 pb-4 pt-3 bg-slate-50/70 border-t border-slate-100">
                  <p className="text-[11px] text-slate-500 mb-3">{provider.description}</p>
                  {provider.renderContent()}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* Compact multi-destination replication note */}
      <p className="px-1 text-[11px] text-slate-500">
        {t('settings.storageSection.multiDestNote')}
      </p>
    </form>
  );
};
