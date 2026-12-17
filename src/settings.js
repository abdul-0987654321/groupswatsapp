'use strict';
/** Small key/value settings changed from the dashboard (stored in the "settings" sheet tab). */

const db = require('./storage/db');

const DEFAULTS = {
  botEnabled: true, invoicingEnabled: true, botLanguage: 'de', adminNumbers: [], alertOnReview: true, alertOnVerified: true,
  // Next Probestunde: the Zoom link and when it starts (local wall time, "2026-11-24T19:30").
  // Packages whose menu entry has a "reminder" text get the link an hour beforehand.
  zoomLink: '', zoomMeetingAt: '', zoomSent: { at: '', jids: [] },
  // Central runtime pricing overrides: { [coachingId]: numericPrice }
  pricingOverrides: {},
  // Dashboard-managed universities, codewords, courses/packages (overrides config/catalog.json when set)
  catalogData: null,
  // Configurable business header & footer for automatic PDF invoices
  invoiceConfig: {
    companyName: 'Coaching Nachhilfe',
    address: '',
    email: '',
    taxNote: 'Zahlungsbestätigung / Rechnung über gebuchte Nachhilfeleistungen.',
    footerText: 'Vielen Dank für deine Buchung und viel Erfolg!',
    invoicePrefix: 'INV',
    logoDataUrl: '',
  },
};

// Validators return the cleaned value or throw.
const VALIDATE = {
  botLanguage: (v) => {
    if (!['de', 'en'].includes(v)) throw new Error('Ungültiger Wert für botLanguage');
    return v;
  },
  // "+49 170 1234567, 0092300…" → ["491701234567", "92300…"]
  adminNumbers: (v) => {
    const list = (Array.isArray(v) ? v : String(v || '').split(/[,;\n]/))
      .map((n) => String(n).replace(/\D/g, '').replace(/^00/, ''))
      .filter(Boolean);
    for (const n of list) {
      if (n.startsWith('0') || n.length < 8 || n.length > 15) throw new Error(`Ungültige Admin-Nummer: ${n} (bitte mit Ländervorwahl, z. B. 49 170 1234567)`);
    }
    return [...new Set(list)];
  },
  botEnabled: (v) => Boolean(v), // false = bot paused: messages are saved, but no replies
  invoicingEnabled: (v) => Boolean(v), // false = auto PDF invoicing paused while payments & group links keep working
  // last used customer/payment/participant/invoice numbers, so a number is never given out twice (even after deleting)
  counters: (v) => {
    const invByYear = {};
    if (v?.invByYear && typeof v.invByYear === 'object') {
      for (const [yr, n] of Object.entries(v.invByYear)) {
        if (/^\d{4}$/.test(yr)) invByYear[yr] = Math.max(0, Number(n) || 0);
      }
    }
    return { K: Number(v?.K) || 0, Z: Number(v?.Z) || 0, P: Number(v?.P) || 0, invByYear };
  },
  // salted scrypt hash, written only by auth.changePassword (never via the public settings API)
  dashboardPassword: (v) => {
    if (!v || typeof v.salt !== 'string' || typeof v.hash !== 'string') throw new Error('Ungültiges Passwort-Format');
    return { salt: v.salt, hash: v.hash, changedAt: v.changedAt || null };
  },
  alertOnReview: (v) => Boolean(v),
  alertOnVerified: (v) => Boolean(v),
  zoomLink: (v) => {
    const link = String(v || '').trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) throw new Error('Der Zoom-Link muss mit https:// beginnen');
    return link;
  },
  // Local wall time in the configured time zone, e.g. "2026-11-24T19:30". Empty = no meeting.
  zoomMeetingAt: (v) => {
    const at = String(v || '').trim();
    if (!at) return '';
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) throw new Error('Ungültiges Datum (erwartet: JJJJ-MM-TTThh:mm)');
    if (Number.isNaN(Date.parse(at + ':00'))) throw new Error('Ungültiges Datum');
    return at;
  },
  // internal bookkeeping: who already got the link, for which meeting
  zoomSent: (v) => ({ at: String(v?.at || ''), jids: [...new Set((v?.jids || []).map(String))] }),
  pricingOverrides: (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Ungültige Preis-Konfiguration');
    const out = {};
    for (const [id, raw] of Object.entries(v)) {
      if (raw == null || raw === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`Ungültiger Preis für ${id}: muss > 0 sein`);
      out[String(id)] = Math.round(n * 100) / 100;
    }
    return out;
  },
  catalogData: (v) => {
    if (v == null) return null;
    if (typeof v !== 'object' || Array.isArray(v)) throw new Error('Ungültige Katalog-Daten');
    return v;
  },
  invoiceConfig: (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Ungültige Rechnungseinstellungen');
    const prev = get('invoiceConfig') || DEFAULTS.invoiceConfig;
    const prefix = String(v.invoicePrefix ?? prev.invoicePrefix ?? 'INV')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 12) || 'INV';
    const logoRaw = v.logoDataUrl !== undefined ? String(v.logoDataUrl || '').trim() : (prev.logoDataUrl || '');
    if (logoRaw && !/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(logoRaw)) {
      throw new Error('Logo muss eine PNG- oder JPEG-Bilddatei sein.');
    }
    if (logoRaw.length > 300000) {
      throw new Error('Logo-Datei ist zu groß (bitte maximal ~200 KB verwenden).');
    }
    return {
      companyName: String(v.companyName ?? prev.companyName ?? 'Coaching Nachhilfe').trim().slice(0, 120) || 'Coaching Nachhilfe',
      address: String(v.address ?? prev.address ?? '').trim().slice(0, 400),
      email: String(v.email ?? prev.email ?? '').trim().slice(0, 120),
      taxNote: String(v.taxNote ?? prev.taxNote ?? '').trim().slice(0, 400),
      footerText: String(v.footerText ?? prev.footerText ?? '').trim().slice(0, 300),
      invoicePrefix: prefix,
      logoDataUrl: logoRaw,
    };
  },
};

function get(key) {
  const row = db.get('settings', key);
  return row ? JSON.parse(row.value) : DEFAULTS[key];
}

function set(key, value) {
  if (!VALIDATE[key]) throw new Error(`Unbekannte Einstellung: ${key}`);
  const clean = VALIDATE[key](value);
  db.put('settings', { key, value: JSON.stringify(clean) });
  return clean;
}

// Settings the dashboard may read and change through /api/settings.
const PUBLIC = ['botEnabled', 'invoicingEnabled', 'botLanguage', 'adminNumbers', 'alertOnReview', 'alertOnVerified', 'zoomLink', 'zoomMeetingAt', 'pricingOverrides', 'invoiceConfig'];

/** Next number for "K" (customers), "Z" (payments) or "P" (participants); never reuses a number, even after deletes. */
function nextNumber(prefix, existingMax) {
  const counters = { K: 0, Z: 0, P: 0, ...(get('counters') || {}) };
  const n = Math.max(1000, counters[prefix] || 0, existingMax || 0) + 1;
  set('counters', { ...counters, [prefix]: n });
  return n;
}

function all() {
  return Object.fromEntries(PUBLIC.map((k) => [k, get(k)]));
}

module.exports = { get, set, all, PUBLIC, nextNumber };
