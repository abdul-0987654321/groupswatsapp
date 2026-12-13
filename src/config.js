'use strict';
/**
 * Central configuration loader:
 * - Catalog (universities, courses/packages, triggers, pricing, group links) comes from
 *   config/catalog.json (or legacy COACHINGS_FILE + MENUS_FILE when set for tests).
 * - Bank details & payment mode come from config/payment.json and are never produced by AI.
 * - Live prices can also be overridden in the database (`settings.pricingOverrides`) from
 *   the dashboard without code changes.
 */

const fs = require('fs');
const path = require('path');

const CATALOG_FILE = process.env.CATALOG_FILE || path.join(__dirname, '..', 'config', 'catalog.json');
const COACHINGS_FILE = process.env.COACHINGS_FILE || '';
const MENUS_FILE = process.env.MENUS_FILE || '';
const PAYMENT_FILE = process.env.PAYMENT_FILE || path.join(__dirname, '..', 'config', 'payment.json');

function loadPayment() {
  const raw = JSON.parse(fs.readFileSync(PAYMENT_FILE, 'utf8'));
  const mode = String(process.env.PAYMENT_MODE || raw.mode || 'live').toLowerCase();
  const profile = raw[mode];
  if (!profile) throw new Error(`config/payment.json: unknown mode "${mode}"`);
  for (const f of ['recipient', 'account', 'currency']) {
    if (!profile[f]) throw new Error(`config/payment.json: "${mode}.${f}" is empty`);
  }
  const toAccount = (a) =>
    Object.freeze({
      recipient: String(a.recipient),
      accountType: a.accountType === 'account' ? 'account' : 'iban',
      account: String(a.account),
      bic: a.bic ? String(a.bic) : '',
      bankName: a.bankName ? String(a.bankName) : '',
    });
  // Optional extra accounts that are also accepted as recipient (only the first one is shown to customers).
  const extra = (profile.extraAccounts || []).filter((a) => a.recipient && a.account).map(toAccount);
  return {
    mode,
    bank: toAccount(profile),
    accounts: Object.freeze([toAccount(profile), ...extra]),
    currency: String(profile.currency).toUpperCase(),
    prices: profile.prices || null,
    // time zone of the receipts (bank apps print local time): Pakistan for the test account, Germany live
    timezone: profile.timezone || (mode === 'test' ? 'Asia/Karachi' : 'Europe/Berlin'),
  };
}

const payment = loadPayment();
const MODE = payment.mode;
const BANK = payment.bank; // shown to customers
const ACCOUNTS = payment.accounts; // all accepted recipient accounts
const CURRENCY = payment.currency;
const TIMEZONE = payment.timezone;

function readPriceOverride(id) {
  if (MODE !== 'live') return null;
  try {
    const db = require('./storage/db');
    const row = db.get('settings', 'pricingOverrides');
    if (!row) return null;
    const overrides = JSON.parse(row.value);
    const val = overrides && overrides[id];
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
  } catch {
    return null;
  }
}

function makeCoaching({
  id,
  name,
  keywords = [],
  basePrice,
  testPrice,
  groupLink = '',
  universityId = 'DEFAULT',
  universityName = '',
  templateKey = null,
  isTrial = false,
  creditsTrial = false,
  grantsGroupAccess = true,
  referencePrefix = '',
}) {
  if (!name || typeof basePrice !== 'number' || !Number.isFinite(basePrice) || basePrice <= 0) {
    throw new Error(`Config: coaching "${id}" needs a name and a positive numeric price`);
  }
  const resolvedTestPrice =
    payment.prices && typeof payment.prices[id] === 'number'
      ? payment.prices[id]
      : typeof testPrice === 'number' && Number.isFinite(testPrice) && testPrice > 0
        ? testPrice
        : Math.max(1, Math.min(basePrice, 1));

  const obj = {
    id,
    name: String(name),
    keywords: (keywords || []).map((k) => String(k).toLowerCase()),
    _basePrice: basePrice,
    _testPrice: resolvedTestPrice,
    groupLink: String(groupLink || ''),
    universityId: String(universityId),
    universityName: String(universityName || universityId),
    templateKey: templateKey ? String(templateKey) : null,
    isTrial: Boolean(isTrial),
    creditsTrial: Boolean(creditsTrial),
    grantsGroupAccess: Boolean(grantsGroupAccess),
    referencePrefix: String(referencePrefix || ''),
  };
  Object.defineProperty(obj, 'price', {
    enumerable: true,
    get() {
      if (MODE !== 'live') return obj._testPrice;
      const override = readPriceOverride(obj.id);
      return override != null ? override : obj._basePrice;
    },
    set(val) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        obj._basePrice = val;
      }
    },
  });
  return obj;
}

const lang2 = (v, fallback) =>
  v ? Object.freeze({ de: String(v.de ?? fallback), en: String(v.en ?? v.de ?? fallback) }) : null;

function mergeTexts(base = {}, over = {}) {
  return Object.freeze({
    de: Object.freeze({ ...(base.de || {}), ...(over.de || {}) }),
    en: Object.freeze({ ...(base.en || base.de || {}), ...(over.en || over.de || {}) }),
  });
}

function readCatalogOverride() {
  if (useLegacy) return null;
  try {
    const db = require('./storage/db');
    const row = db.get('settings', 'catalogData');
    if (!row) return null;
    const parsed = JSON.parse(row.value);
    if (!parsed || typeof parsed !== 'object') return null;
    const rawUnis = Array.isArray(parsed.universities)
      ? parsed.universities
      : Object.entries(parsed.universities || {}).map(([id, u]) => ({ id, ...u }));
    if (!rawUnis.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readBaseCatalog(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function mergeCatalogRaw(baseRaw, overrideRaw) {
  if (!overrideRaw) return baseRaw;
  const hasTemplates = overrideRaw.packageTemplates && Object.keys(overrideRaw.packageTemplates).length > 0;
  return {
    packageTemplates: hasTemplates ? overrideRaw.packageTemplates : (baseRaw.packageTemplates || {}),
    defaultMenuTexts: overrideRaw.defaultMenuTexts || baseRaw.defaultMenuTexts || {},
    universities: overrideRaw.universities || baseRaw.universities || [],
  };
}

function loadFromCatalog(filePath, overrideRaw = null) {
  const baseRaw = readBaseCatalog(filePath);
  const raw = mergeCatalogRaw(baseRaw, overrideRaw);
  const label = overrideRaw ? 'dashboard catalog' : filePath;
  const templates = raw.packageTemplates || {};
  const defaultMenuTexts = raw.defaultMenuTexts || {};
  const rawUnis = Array.isArray(raw.universities)
    ? raw.universities
    : Object.entries(raw.universities || {}).map(([id, u]) => ({ id, ...u }));

  if (!rawUnis.length) throw new Error(`${label}: no universities configured`);

  const coachings = [];
  const menus = [];
  const universities = [];
  const seenUniIds = new Set();
  const seenCoachingIds = new Set();

  for (const u of rawUnis) {
    const uniId = String(u.id || '').trim();
    if (!uniId) throw new Error(`${filePath}: university entry missing "id"`);
    if (seenUniIds.has(uniId)) throw new Error(`${filePath}: duplicate university id "${uniId}"`);
    seenUniIds.add(uniId);

    const uniName = String(u.name || uniId);
    const shortName = String(u.shortName || uniName);
    const referencePrefix = String(u.referencePrefix || shortName);
    const pkgList = Array.isArray(u.packages) && u.packages.length ? u.packages : Object.keys(templates);
    if (!pkgList.length) throw new Error(`${filePath}: university "${uniId}" has no packages`);

    const uniCoachings = [];
    const options = [];
    const idPrefix = String(u.packageIdPrefix || uniId);

    pkgList.forEach((pkgEntry, idx) => {
      const isRef = typeof pkgEntry === 'string';
      const pkgKey = isRef ? pkgEntry : String(pkgEntry.key || pkgEntry.id || `PKG_${idx + 1}`);
      const tpl = isRef ? templates[pkgKey] : { ...(templates[pkgEntry.template] || {}), ...pkgEntry };
      if (!tpl) throw new Error(`${filePath}: university "${uniId}" references unknown package template "${pkgKey}"`);

      const coachingId = String(
        (!isRef && pkgEntry.id) ||
          u.packageIds?.[pkgKey] ||
          `${idPrefix}_${pkgKey}`
      );
      if (seenCoachingIds.has(coachingId)) {
        throw new Error(`${filePath}: duplicate package id "${coachingId}"`);
      }
      seenCoachingIds.add(coachingId);

      const grantsGroupAccess = tpl.grantsGroupAccess !== false;
      const pkgPrice =
        typeof u.prices?.[pkgKey] === 'number'
          ? u.prices[pkgKey]
          : typeof u.prices?.[coachingId] === 'number'
            ? u.prices[coachingId]
            : tpl.defaultPrice;
      const pkgTestPrice =
        typeof u.testPrices?.[pkgKey] === 'number'
          ? u.testPrices[pkgKey]
          : typeof tpl.trialTestPrice === 'number'
            ? tpl.trialTestPrice
            : idx + 1;
      const pkgGroupLink = grantsGroupAccess
        ? String(u.groupLinks?.[pkgKey] ?? u.groupLinks?.[coachingId] ?? tpl.groupLink ?? u.groupLink ?? '')
        : '';
      const pkgName = String(u.packageNames?.[pkgKey] || u.packageNames?.[coachingId] || (tpl.name ? `${shortName} ${tpl.name}` : coachingId));

      const coaching = makeCoaching({
        id: coachingId,
        name: pkgName,
        keywords: [], // menu packages are reached only via their university trigger/keywords
        basePrice: pkgPrice,
        testPrice: pkgTestPrice,
        groupLink: pkgGroupLink,
        universityId: uniId,
        universityName: uniName,
        templateKey: pkgKey,
        isTrial: Boolean(tpl.isTrial),
        creditsTrial: Boolean(tpl.creditsTrial),
        grantsGroupAccess,
        referencePrefix,
      });
      coachings.push(coaching);
      uniCoachings.push(coaching);

      const optTexts = mergeTexts(tpl.texts || {}, u.packageTexts?.[pkgKey] || {});
      options.push(
        Object.freeze({
          id: coachingId,
          templateKey: pkgKey,
          number: idx + 1,
          coaching,
          label: lang2(tpl.label, coaching.name) || Object.freeze({ de: coaching.name, en: coaching.name }),
          note: lang2(tpl.note, ''),
          texts: optTexts,
          keywords: (tpl.keywords || []).map((k) => String(k).toLowerCase()),
        })
      );
    });

    const texts = mergeTexts(defaultMenuTexts, u.texts || {});
    if (!texts.de?.intro) throw new Error(`${filePath}: university "${uniId}" needs texts.de.intro`);

    const menu = Object.freeze({
      id: uniId,
      universityId: uniId,
      name: uniName,
      shortName,
      referencePrefix,
      triggers: (u.triggers || []).map((t) => String(t).toLowerCase()),
      keywords: (u.keywords || []).map((k) => String(k).toLowerCase()),
      texts,
      options: Object.freeze(options),
    });
    menus.push(menu);

    universities.push(
      Object.freeze({
        id: uniId,
        name: uniName,
        shortName,
        referencePrefix,
        triggers: menu.triggers,
        keywords: menu.keywords,
        groupLink: String(u.groupLink || ''),
        menu,
        packages: Object.freeze(uniCoachings),
      })
    );
  }

  return { coachings, menus, universities, source: 'catalog' };
}

function loadFromLegacy() {
  const cFile = COACHINGS_FILE || path.join(__dirname, '..', 'config', 'coachings.json');
  const mFile = MENUS_FILE || path.join(__dirname, '..', 'config', 'menus.json');
  const rawCoachings = JSON.parse(fs.readFileSync(cFile, 'utf8'));
  const rawMenus = fs.existsSync(mFile) ? JSON.parse(fs.readFileSync(mFile, 'utf8')) : {};

  // Map coachingId -> menuId so each coaching knows its university
  const menuForId = new Map();
  for (const [mId, m] of Object.entries(rawMenus)) {
    for (const o of m.options || []) menuForId.set(o.id, mId);
  }

  const coachings = Object.entries(rawCoachings).map(([id, c], idx) => {
    const uniId = c.universityId || menuForId.get(id) || 'DEFAULT';
    const isTrial = typeof c.isTrial === 'boolean' ? c.isTrial : /probe|trial/i.test(id);
    const creditsTrial = typeof c.creditsTrial === 'boolean' ? c.creditsTrial : /komplett|complete/i.test(id);
    const grantsGroupAccess = typeof c.grantsGroupAccess === 'boolean' ? c.grantsGroupAccess : !isTrial;
    return makeCoaching({
      id,
      name: c.name,
      keywords: c.keywords || [],
      basePrice: c.price,
      testPrice: idx + 1,
      groupLink: c.groupLink || '',
      universityId: uniId,
      universityName: c.universityName || (uniId === 'DEFAULT' ? 'Einzelcoachings' : uniId),
      templateKey: id,
      isTrial,
      creditsTrial,
      grantsGroupAccess,
      referencePrefix: c.referencePrefix || '',
    });
  });
  if (!coachings.length) throw new Error('coachings config has no entries');

  const menus = Object.entries(rawMenus).map(([id, m]) => {
    const options = (m.options || []).map((o, i) => {
      const coaching = coachings.find((c) => c.id === o.id);
      if (!coaching) throw new Error(`menus config: "${id}" refers to unknown coaching "${o.id}"`);
      return Object.freeze({
        id: o.id,
        templateKey: o.id,
        number: i + 1,
        coaching,
        label: lang2(o.label, coaching.name) || Object.freeze({ de: coaching.name, en: coaching.name }),
        note: lang2(o.note, ''),
        texts: mergeTexts({}, o.texts || {}),
        keywords: (o.keywords || []).map((k) => String(k).toLowerCase()),
      });
    });
    if (!options.length) throw new Error(`menus config: "${id}" has no options`);
    if (!m.texts?.de?.intro) throw new Error(`menus config: "${id}" needs texts.de.intro`);
    return Object.freeze({
      id,
      universityId: id,
      name: m.name || id,
      shortName: m.shortName || m.name || id,
      referencePrefix: m.referencePrefix || id,
      triggers: (m.triggers || []).map((t) => String(t).toLowerCase()),
      keywords: (m.keywords || []).map((k) => String(k).toLowerCase()),
      texts: mergeTexts({}, m.texts),
      options: Object.freeze(options),
    });
  });

  const uniMap = new Map();
  for (const m of menus) {
    const pkgs = m.options.map((o) => o.coaching);
    uniMap.set(
      m.id,
      Object.freeze({
        id: m.id,
        name: m.name,
        shortName: m.shortName,
        referencePrefix: m.referencePrefix,
        triggers: m.triggers,
        keywords: m.keywords,
        groupLink: pkgs.find((p) => p.groupLink)?.groupLink || '',
        menu: m,
        packages: Object.freeze(pkgs),
      })
    );
  }
  const standalone = coachings.filter((c) => !menuForId.has(c.id));
  if (standalone.length) {
    uniMap.set(
      'DEFAULT',
      Object.freeze({
        id: 'DEFAULT',
        name: 'Einzelcoachings',
        shortName: 'Einzelcoachings',
        referencePrefix: '',
        triggers: [],
        keywords: [],
        groupLink: '',
        menu: null,
        packages: Object.freeze(standalone),
      })
    );
  }

  return { coachings, menus, universities: Array.from(uniMap.values()), source: 'legacy' };
}

const useLegacy = !process.env.CATALOG_FILE && (Boolean(COACHINGS_FILE) || Boolean(MENUS_FILE));

const coachings = [];
const menus = [];
const universities = [];
const detectableCoachings = [];
const menuByCoaching = new Map();
const entryByCoaching = new Map(); // coaching id → { menu, option }
let currentSource = 'catalog';

function applyLoaded(next) {
  coachings.splice(0, coachings.length, ...next.coachings);
  menus.splice(0, menus.length, ...next.menus);
  universities.splice(0, universities.length, ...next.universities);
  menuByCoaching.clear();
  entryByCoaching.clear();
  for (const menu of menus) {
    for (const o of menu.options) {
      menuByCoaching.set(o.id, menu);
      entryByCoaching.set(o.id, Object.freeze({ menu, option: o }));
    }
  }
  detectableCoachings.splice(0, detectableCoachings.length, ...coachings.filter((c) => !menuByCoaching.has(c.id)));
  currentSource = next.source;
}

function loadCurrent() {
  if (!useLegacy) {
    const override = readCatalogOverride();
    if (override || fs.existsSync(CATALOG_FILE)) {
      return loadFromCatalog(CATALOG_FILE, override);
    }
  }
  return loadFromLegacy();
}

function reloadCatalog() {
  const next = loadCurrent();
  applyLoaded(next);
  return {
    source: currentSource,
    isCustomized: Boolean(!useLegacy && readCatalogOverride()),
    universities: universities.length,
    coachings: coachings.length,
  };
}

function normalizeRawUniversity(u, fallbackId) {
  const id = String(u.id || fallbackId || '').trim();
  return {
    ...u,
    id,
    name: String(u.name || id),
    shortName: String(u.shortName || u.name || id),
    referencePrefix: String(u.referencePrefix || u.shortName || u.name || id),
    triggers: Array.isArray(u.triggers) ? u.triggers.map((t) => String(t).trim()).filter(Boolean) : [],
    keywords: Array.isArray(u.keywords) ? u.keywords.map((k) => String(k).trim()).filter(Boolean) : [],
    groupLink: String(u.groupLink || ''),
    packages: Array.isArray(u.packages) ? [...u.packages] : [],
    prices: { ...(u.prices || {}) },
    packageNames: { ...(u.packageNames || {}) },
  };
}

function getRawCatalog() {
  const baseRaw = readBaseCatalog(CATALOG_FILE);
  const override = !useLegacy ? readCatalogOverride() : null;
  const raw = mergeCatalogRaw(baseRaw, override);
  const rawUnis = Array.isArray(raw.universities)
    ? raw.universities.map((u) => normalizeRawUniversity(u))
    : Object.entries(raw.universities || {}).map(([id, u]) => normalizeRawUniversity(u, id));
  return {
    packageTemplates: JSON.parse(JSON.stringify(raw.packageTemplates || {})),
    defaultMenuTexts: JSON.parse(JSON.stringify(raw.defaultMenuTexts || baseRaw.defaultMenuTexts || {})),
    universities: rawUnis,
    isCustomized: Boolean(override),
  };
}

function validateCatalogObject(raw) {
  const baseRaw = readBaseCatalog(CATALOG_FILE);
  const built = loadFromCatalog(CATALOG_FILE, raw);
  const seenTriggers = new Map();
  for (const u of built.universities) {
    if (!u.triggers.length) {
      throw new Error(`Universität "${u.name}" braucht mindestens ein Codewort (Trigger).`);
    }
    for (const t of u.triggers) {
      const owner = seenTriggers.get(t);
      if (owner && owner !== u.id) {
        throw new Error(`Codewort "${t}" wird bereits von "${owner}" verwendet.`);
      }
      seenTriggers.set(t, u.id);
    }
  }
  return { ...built, defaultMenuTexts: raw.defaultMenuTexts || baseRaw.defaultMenuTexts || {} };
}

applyLoaded(loadCurrent());

const getCoaching = (id) => coachings.find((c) => c.id === id) || null;
const getUniversity = (id) => universities.find((u) => u.id === id) || null;
const getUniversityForCoaching = (coachingId) => {
  const c = getCoaching(coachingId);
  return c ? getUniversity(c.universityId) : null;
};

module.exports = {
  MODE,
  BANK,
  ACCOUNTS,
  CURRENCY,
  TIMEZONE,
  get CATALOG_SOURCE() {
    return currentSource;
  },
  coachings,
  menus,
  universities,
  getCoaching,
  getUniversity,
  getUniversityForCoaching,
  getMenuForCoaching: (id) => menuByCoaching.get(id) || null,
  getMenuEntry: (id) => entryByCoaching.get(id) || null,
  getMenu: (id) => menus.find((m) => m.id === id) || null,
  getBasePrice: (id) => getCoaching(id)?._basePrice ?? null,
  getEffectivePrice: (id) => getCoaching(id)?.price ?? null,
  detectableCoachings,
  reloadCatalog,
  getRawCatalog,
  validateCatalogObject,
};
