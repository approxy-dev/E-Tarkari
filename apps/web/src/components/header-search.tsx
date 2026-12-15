'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { localePath } from '../lib/i18n';
import type { SearchSuggestions } from '../lib/redesign';
import { useI18n } from './i18n-provider';
import { SearchIcon } from './icons';

/**
 * Header search (redesign Phase C, w1/w2): Daraz-style pill search
 * wired to `GET /home/search-suggestions`, so romanised/Nepali terms
 * (golbheda, aalu, pyaj) suggest real catalogue products. Submitting
 * lands on the cross-store catalog with the query; picking a
 * suggestion searches its catalogue name. Suggestions are an
 * enhancement only — the form works without them and a failed
 * suggestions call never blocks searching.
 */
export function HeaderSearch() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<SearchSuggestions['suggestions']>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestId = useRef(0);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const onChange = (value: string) => {
    setQuery(value);
    if (timer.current !== null) clearTimeout(timer.current);
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    timer.current = setTimeout(() => {
      const id = ++requestId.current;
      getApiClient()
        .operations.getSearchSuggestions({ query: { q: trimmed } })
        .then((result) => {
          if (requestId.current !== id) return;
          setSuggestions(result.suggestions.slice(0, 6));
          setOpen(result.suggestions.length > 0);
        })
        .catch(() => {
          if (requestId.current === id) setOpen(false);
        });
    }, 250);
  };

  const go = (value: string) => {
    setOpen(false);
    const trimmed = value.trim();
    router.push(
      trimmed === ''
        ? localePath(locale, '/catalog')
        : `${localePath(locale, '/catalog')}?q=${encodeURIComponent(trimmed)}`,
    );
  };

  return (
    <form
      role="search"
      className="relative min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        go(query);
      }}
    >
      <label htmlFor="header-search" className="sr-only">
        {t('web.header.searchLabel')}
      </label>
      <div className="flex overflow-hidden rounded-xl bg-surface shadow-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-lime">
        <span className="flex items-center pl-3 text-ink-muted">
          <SearchIcon className="h-4.5 w-4.5" />
        </span>
        <input
          id="header-search"
          type="search"
          value={query}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setOpen(suggestions.length > 0)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
          placeholder={t('web.header.searchPlaceholder')}
          role="combobox"
          aria-expanded={open}
          aria-controls="header-search-suggestions"
          aria-autocomplete="list"
          autoComplete="off"
          className="min-h-11 min-w-0 flex-1 px-2.5 py-2.5 text-[15px] text-ink placeholder:text-ink-muted focus:outline-none"
        />
        <button
          type="submit"
          className="min-h-11 shrink-0 bg-accent-500 px-4 text-[15px] font-bold text-white hover:bg-accent-600 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 sm:px-6"
        >
          {t('common.search')}
        </button>
      </div>
      {open ? (
        <ul
          id="header-search-suggestions"
          role="listbox"
          aria-label={t('web.header.suggestionsLabel')}
          className="absolute inset-x-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
        >
          {suggestions.map((suggestion) => {
            const name = locale === 'ne' ? suggestion.nameNe : suggestion.nameEn;
            const other = locale === 'ne' ? suggestion.nameEn : suggestion.nameNe;
            return (
              <li key={suggestion.productId} role="option" aria-selected="false">
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => go(suggestion.nameEn)}
                  className="flex min-h-11 w-full items-center gap-2 px-3.5 py-2 text-left text-[15px] text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
                >
                  <SearchIcon className="h-4 w-4 shrink-0 text-ink-muted" />
                  <span className="min-w-0 truncate font-medium">{name}</span>
                  {other !== name ? (
                    <span className="truncate text-sm text-ink-muted">{other}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </form>
  );
}
