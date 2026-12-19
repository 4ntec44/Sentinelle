import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SearchableSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  className?: string;
}

interface SearchableSelectProps {
  options: SearchableSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  ariaLabel?: string;
  searchThreshold?: number;
}

interface DropdownCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder = 'Rechercher...',
  emptyText = 'Aucun résultat',
  className = '',
  disabled = false,
  required = false,
  ariaLabel,
  searchThreshold = 10,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [coords, setCoords] = useState<DropdownCoords | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const shouldSearch = options.length > searchThreshold;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const normalizeText = (raw: string) =>
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const filteredOptions = useMemo(() => {
    const q = normalizeText(search.trim());
    if (!q) return options;
    return options.filter(
      (opt) =>
        normalizeText(opt.label).includes(q) || normalizeText(opt.value).includes(q)
    );
  }, [options, search]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const preferredMax = 290;
    const width = Math.min(Math.max(rect.width, 220), viewportW - 16);
    const left = Math.min(Math.max(8, rect.left), viewportW - width - 8);

    if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
      setCoords({
        top: rect.bottom + 4,
        left,
        width,
        maxHeight: Math.max(160, Math.min(preferredMax, spaceBelow)),
      });
    } else {
      setCoords({
        bottom: viewportH - rect.top + 4,
        left,
        width,
        maxHeight: Math.max(160, Math.min(preferredMax, spaceAbove)),
      });
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setSearch('');
      setCoords(null);
      return;
    }
    updatePosition();
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);

    const handleOutsideClick = (event: MouseEvent | TouchEvent) => {
      const targetEl = containerRef.current;
      const listEl = listboxRef.current;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (path.length > 0) {
        if (
          (targetEl && path.includes(targetEl)) ||
          (listEl && path.includes(listEl))
        ) {
          return;
        }
        setOpen(false);
        return;
      }
      const node = event.target as Node;
      if (targetEl?.contains(node) || listEl?.contains(node)) return;
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    const handleScrollOrResize = (event: Event) => {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (
        listboxRef.current &&
        (path.includes(listboxRef.current) ||
          (event.target instanceof Node && listboxRef.current.contains(event.target)))
      ) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  if (!shouldSearch) {
    return (
      <select
        aria-label={ariaLabel}
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={className}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((opt) => (
          <option
            key={`${opt.value}-${opt.label}`}
            value={opt.value}
            disabled={opt.disabled}
            className={opt.className}
          >
            {opt.label}
          </option>
        ))}
      </select>
    );
  }

  const displayLabel = selectedOption
    ? selectedOption.label
    : placeholder !== undefined
    ? placeholder
    : options[0]?.label || '';

  const dropdownNode =
    open && coords ? (
      <div
        ref={listboxRef}
        role="listbox"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: coords.top !== undefined ? `${coords.top}px` : undefined,
          bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
          left: `${coords.left}px`,
          width: `${coords.width}px`,
          zIndex: 9999,
        }}
        className="rounded-xl border border-slate-300 bg-white shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="p-2 border-b border-slate-100 bg-slate-50 flex items-center gap-2 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyPress={(e) => e.stopPropagation()}
            onKeyUp={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
                return;
              }
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = filteredOptions.find((o) => !o.disabled);
                if (first) {
                  onChange(first.value);
                  setOpen(false);
                }
              }
            }}
            placeholder={searchPlaceholder}
            className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSearch('');
                searchInputRef.current?.focus();
              }}
              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div
          style={{ maxHeight: `${Math.max(112, coords.maxHeight - 44)}px` }}
          className="overflow-y-auto py-1"
        >
          {placeholder !== undefined && !search.trim() && (
            <button
              type="button"
              role="option"
              aria-selected={value === ''}
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                value === ''
                  ? 'bg-slate-100 text-slate-900 font-medium'
                  : 'text-slate-500 hover:bg-slate-50'
              }`}
            >
              <span className="truncate">{placeholder}</span>
              {value === '' && <Check className="w-3.5 h-3.5 text-slate-700 shrink-0" />}
            </button>
          )}

          {filteredOptions.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-400 text-center italic">
              {emptyText}
            </div>
          ) : (
            filteredOptions.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={`${opt.value}-${opt.label}`}
                  type="button"
                  role="option"
                  disabled={opt.disabled}
                  aria-selected={isSelected}
                  onClick={() => {
                    if (opt.disabled) return;
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-slate-900 text-white font-medium'
                      : 'text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    ) : null;

  return (
    <div ref={containerRef} className="relative w-full">
      {required && (
        <input
          type="text"
          tabIndex={-1}
          required
          value={value}
          onChange={() => undefined}
          className="sr-only"
          aria-hidden="true"
        />
      )}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`${className} flex items-center justify-between gap-2 text-left cursor-pointer disabled:cursor-not-allowed`}
      >
        <span className="truncate">{displayLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-60 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {dropdownNode &&
        typeof document !== 'undefined' &&
        createPortal(
          dropdownNode,
          (() => {
            const root = containerRef.current?.getRootNode();
            if (root instanceof ShadowRoot) {
              return (root.querySelector('.sentinelle-root') as Element | null) || root;
            }
            return document.body;
          })()
        )}
    </div>
  );
};
