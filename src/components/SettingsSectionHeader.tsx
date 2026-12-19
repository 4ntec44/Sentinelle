import React from 'react';

interface SettingsTabHeaderProps {
  title: string;
  subtitle: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}

/**
 * Uniform top-level header used at the start of every Paramètres tab,
 * matching the clean layout established on Paramètres → Capteurs.
 */
export const SettingsTabHeader: React.FC<SettingsTabHeaderProps> = ({
  title,
  subtitle,
  icon,
  actions,
}) => (
  <div className="rounded-2xl bg-white border border-slate-200 px-5 py-4 md:px-6 md:py-5 flex flex-wrap items-center justify-between gap-4">
    <div className="flex items-start gap-3 min-w-0">
      {icon && (
        <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <h2 className="text-xl font-semibold text-slate-900 leading-tight">{title}</h2>
        <p className="text-xs text-slate-500 mt-1 max-w-3xl">{subtitle}</p>
      </div>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

interface SettingsCardHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  accent?: 'slate' | 'red';
}

/**
 * Distinct tinted header band for individual sections inside Paramètres cards,
 * clearly separating the section title from the white content body below.
 */
export const SettingsCardHeader: React.FC<SettingsCardHeaderProps> = ({
  title,
  subtitle,
  icon,
  actions,
  accent = 'slate',
}) => {
  const accentBorder = accent === 'red' ? 'border-l-red-600' : 'border-l-slate-900';
  const bandBg = accent === 'red' ? 'bg-red-50/70 border-red-100' : 'bg-slate-100/80 border-slate-200';
  const iconBox =
    accent === 'red'
      ? 'bg-red-100 text-red-700 border border-red-200'
      : 'bg-white text-slate-800 border border-slate-200 shadow-xs';

  return (
    <div
      className={`-mx-5 -mt-5 md:-mx-6 md:-mt-6 px-5 py-3.5 md:px-6 md:py-4 mb-4 rounded-t-2xl border-b border-l-4 ${bandBg} ${accentBorder} flex flex-wrap items-center justify-between gap-3`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon && (
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${iconBox}`}>
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900 leading-snug">
            {title}
          </h3>
          {subtitle && (
            <p className="text-xs text-slate-600 mt-0.5 leading-snug">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
};
