'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

/** A row another good can be put inside, with the figures a person chooses by. */
export interface Host {
  key: string;
  no: number;
  name: string;
  marks: { text: string; red: boolean }[];
  /** Who clears it: only cargo of one declaration can be one row. */
  scope: string;
  code: string;
  m3: number | null;
  netto: number;
  brutto: number;
  places: number | null;
}

const num = (value: number) => String(Number(value.toFixed(3)));

function Facts({ row }: { row: Omit<Host, 'key' | 'no'> }) {
  const t = useTranslations('furaInvoys');
  return (
    <span className="flex flex-wrap gap-x-3 text-xs text-ink-700">
      <span>
        TNVED <b className={`font-mono ${row.code ? '' : 'text-warn'}`}>{row.code || t('fold.noCode')}</b>
      </span>
      <span>
        <b>{row.m3 === null ? '—' : num(row.m3)}</b> {t('m3')}
      </span>
      <span>
        {t('brutto').toLowerCase()} <b>{num(row.brutto)}</b> · {t('netto')} <b>{num(row.netto)}</b> kg
      </span>
      {row.places !== null && (
        <span>
          {t('places').toLowerCase()} <b>{num(row.places)}</b>
        </span>
      )}
    </span>
  );
}

/** «Boshqa tovarga qo'shish»: every candidate with its cubic metres, kilos and code; the same code stands first. */
export function FoldPicker({ self, hosts, onPick }: { self: Host; hosts: readonly Host[]; onPick: (key: string) => void }) {
  const t = useTranslations('furaInvoys');
  const [q, setQ] = useState('');
  const same = (h: Host) => h.code !== '' && h.code === self.code;
  const needle = q.trim().toLowerCase();
  const rows = hosts
    .filter((h) => h.key !== self.key && h.scope === self.scope)
    .filter((h) => !needle || [h.name, h.code, ...h.marks.map((m) => m.text)].some((v) => v.toLowerCase().includes(needle)))
    .sort((a, b) => Number(same(b)) - Number(same(a)) || a.no - b.no);
  return (
    <div className="space-y-2 rounded-lg bg-surface-sunken p-2 text-sm" data-testid="invoice-fold-panel">
      <div className="break-words border-b border-line pb-2">
        <p className="text-xs text-ink-500">{t('fold.this')}</p>
        <p className="font-semibold">
          № {self.no} · {self.name}
        </p>
        <Facts row={self} />
      </div>
      {hosts.length > 6 && (
        <input
          className="input text-base"
          placeholder={t('fold.search')}
          aria-label={t('fold.search')}
          value={q}
          data-testid="invoice-fold-search"
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      {rows.length === 0 && <p className="p-2 text-ink-500">{t('noRows')}</p>}
      <ul className="max-h-96 space-y-1 overflow-y-auto">
        {rows.map((h) => (
          <li key={h.key}>
            <button
              type="button"
              className="w-full rounded-lg border border-line bg-surface-raised p-2 text-left hover:border-line-strong"
              data-testid="invoice-fold-option"
              onClick={() => onPick(h.key)}
            >
              <span className="block break-words">
                № {h.no} · <span className="text-xs text-ink-500">{h.marks.map((m) => m.text).join(', ')}</span> <b>{h.name}</b>{' '}
                {self.code !== '' && h.code !== '' && (
                  <span className={`whitespace-nowrap text-xs font-semibold ${same(h) ? 'text-good' : 'text-ink-500'}`}>
                    {same(h) ? `✓ ${t('fold.same')}` : t('fold.other')}
                  </span>
                )}
              </span>
              <Facts row={h} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
