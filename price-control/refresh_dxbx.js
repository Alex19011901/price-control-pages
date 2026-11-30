const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const AUTH = process.env.DOCSINBOX_STORAGE_STATE;
const OUT = process.argv[2] || path.join(ROOT, 'current.json');
const OLD_PRICE_FILE = path.join(ROOT, 'price_20260826.json');
const PRICE_0902_FILE = path.join(ROOT, 'price_20260902.json');
const PRICE_0910_FILE = path.join(ROOT, 'price_20260910.json');
const PRICE_SLICES_FILE = path.join(ROOT, 'invoice_price_slices.json');
const SUPPLIER = 'парадис экзотика';
const SWITCH_0903 = '2026-09-03';
const SWITCH_0911 = '2026-09-11';
const SWITCH_0912 = '2026-09-12';
const SWITCH_0915 = '2026-09-15';
const SWITCH_0916 = '2026-09-16';
const SWITCH_0918 = '2026-09-18';
const SWITCH_0925 = '2026-09-25';
const SWITCH_1001 = '2026-10-01';
const SWITCH_1004 = '2026-10-04';
const SWITCH_1008 = '2026-10-08';
const SWITCH_1014 = '2026-10-14';
const SWITCH_1016 = '2026-10-16';
const SWITCH_1019 = '2026-10-19';
const SWITCH_1022 = '2026-10-22';
const SWITCH_1023 = '2026-10-23';
const SWITCH_1030 = '2026-10-30';
const SWITCH_1031 = '2026-10-31';
const SWITCH_1105 = '2026-11-05';
const SWITCH_1110 = '2026-11-10';
const SWITCH_1113 = '2026-11-13';
const SWITCH_1114 = '2026-11-14';
const SWITCH_1116 = '2026-11-16';
const INVOICE_LINE_EXCLUSIONS = new Set([
  'ПЭ-37391:21', // DocsInBox error: duplicate/incorrect basil line 34.58 kg; excluded by user instruction.
]);

function round2(v) {
  if (!Number.isFinite(v)) return null;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}
function norm(v) {
  return String(v ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/ё/g, 'е')
    .toLowerCase()
    .replace(/^[!/*+\s]+/, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
function coreName(displayName, unit) {
  let s = String(displayName ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  const eu = String(unit ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (eu) {
    s = s.replace(new RegExp(',\\s*' + eu + '\\s*\\([^)]*\\)\\s*$', 'i'), '');
    s = s.replace(new RegExp(',\\s*' + eu + '\\s*$', 'i'), '');
  }
  return s.trim();
}
function ruToIso(s) {
  const m = String(s || '').match(/(\d{2})\.(\d{2})\.(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}
function buildPriceMap(priceDoc) {
  const buckets = new Map();
  for (const r of priceDoc.rows || []) {
    const key = norm(r.name) + '\u0000' + norm(r.unit);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(Number(r.price));
  }
  const map = new Map();
  for (const [key, vals] of buckets) {
    const uniq = [...new Set(vals.filter(Number.isFinite).map(v => round2(v)))];
    if (uniq.length === 1) map.set(key, uniq[0]);
    else map.set(key, null);
  }
  return map;
}
function loadInvoicePriceSlices() {
  if (!fs.existsSync(PRICE_SLICES_FILE)) return new Map();
  const payload = JSON.parse(fs.readFileSync(PRICE_SLICES_FILE, 'utf8'));
  const out = new Map();
  for (const slice of payload.slices || []) {
    if (!slice.invoice || !slice.supplyDate || !Array.isArray(slice.rows) || !slice.rows.length) {
      throw new Error('INVALID_INVOICE_PRICE_SLICE');
    }
    const map = new Map();
    for (const r of slice.rows) {
      const key = norm(r.name) + '\u0000' + norm(r.unit);
      let price = null;
      if (r.unmatched !== true) {
        price = round2(Number(r.price));
        if (!Number.isFinite(price)) throw new Error(`INVALID_INVOICE_PRICE:${slice.invoice}:${r.name}`);
      }
      if (map.has(key)) throw new Error(`DUPLICATE_INVOICE_PRICE_SLICE_KEY:${slice.invoice}:${r.name}:${r.unit}`);
      map.set(key, price);
    }
    if (out.has(slice.invoice)) throw new Error(`DUPLICATE_INVOICE_PRICE_SLICE:${slice.invoice}`);
    out.set(slice.invoice, {
      supplyDate: slice.supplyDate,
      source: slice.source || '',
      sourceValidDate: slice.sourceValidDate || '',
      map
    });
  }
  return out;
}

(async () => {
  const todayMoscow = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const cfg = todayMoscow >= '2026-11-29' ? {
    priceFile: null,
    weekKey: '2026-11-29',
    startIso: '2026-11-29',
    endIso: '2026-11-29',
    startRu: '29.11.2026',
    endRu: '29.11.2026',
    label: 'Поставка 29.11',
    priceDocumentDate: '24.11.2026',
    displayPriceDocumentDate: '24.11.2026',
    validFrom: '24.11.2026',
    supplierNeedle: 'айш гарден',
    supplierLabel: 'Айш Гарден',
    indexGroup: 'aish_garden',
    requiredInvoice: '3468',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= '2026-11-27' ? {
    priceFile: null,
    weekKey: '2026-11-27',
    startIso: '2026-11-27',
    endIso: '2026-11-27',
    startRu: '27.11.2026',
    endRu: '27.11.2026',
    label: 'Поставка 27.11',
    priceDocumentDate: '24.11.2026',
    displayPriceDocumentDate: '24.11.2026',
    validFrom: '24.11.2026',
    supplierNeedle: 'айш гарден',
    supplierLabel: 'Айш Гарден',
    indexGroup: 'aish_garden',
    requiredInvoice: 'УТАГ0003443',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= '2026-11-25' ? {
    // 24 November price list: no Aish Garden receipts on 24 November.
    priceFile: null,
    weekKey: '2026-11-25',
    startIso: '2026-11-24',
    endIso: '2026-11-25',
    startRu: '25.11.2026',
    endRu: '25.11.2026',
    label: 'Поставка 25.11',
    priceDocumentDate: '24.11.2026',
    displayPriceDocumentDate: '24.11.2026',
    validFrom: '24.11.2026',
    supplierNeedle: 'айш гарден',
    supplierLabel: 'Айш Гарден',
    indexGroup: 'aish_garden',
    requiredInvoice: 'УТАГ0003421',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= '2026-11-19' ? {
    priceFile: null,
    weekKey: '2026-11-19',
    startIso: '2026-11-19',
    endIso: '2026-11-19',
    startRu: '19.11.2026',
    endRu: '19.11.2026',
    label: 'Поставка 19.11',
    priceDocumentDate: '17.11.2026',
    displayPriceDocumentDate: '17.11.2026',
    validFrom: '18.11.2026',
    supplierNeedle: 'айш гарден',
    supplierLabel: 'Айш Гарден',
    indexGroup: 'aish_garden',
    requiredInvoice: 'УТАГ0003351',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= '2026-11-18' ? {
    // New supplier: require exact per-invoice price slices from 17 Nov Excel.
    // Never use a former Paradis price table for Aish Garden.
    priceFile: null,
    weekKey: '2026-11-18',
    startIso: '2026-11-18',
    endIso: '2026-11-18',
    startRu: '18.11.2026',
    endRu: '18.11.2026',
    label: 'Поставка 18.11',
    priceDocumentDate: '17.11.2026',
    displayPriceDocumentDate: '17.11.2026',
    validFrom: '18.11.2026',
    supplierNeedle: 'айш гарден',
    supplierLabel: 'Айш Гарден',
    indexGroup: 'aish_garden',
    requiredInvoice: 'УТАГ0003335',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1116 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-11-16',
    startIso: '2026-11-16',
    endIso: '2026-11-17',
    startRu: '16.11.2026',
    endRu: '17.11.2026',
    label: 'Поставки 16–17.11',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '13.11.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1114 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-11-14',
    startIso: '2026-11-14',
    endIso: '2026-11-14',
    startRu: '14.11.2026',
    endRu: '14.11.2026',
    label: 'Поставка 14.11',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '12.11.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1113 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-11-13',
    startIso: '2026-11-13',
    endIso: '2026-11-13',
    startRu: '13.11.2026',
    endRu: '13.11.2026',
    label: 'Поставка 13.11',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '10.11.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1110 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-11-10',
    startIso: '2026-11-10',
    endIso: null,
    startRu: '10.11.2026',
    endRu: null,
    label: 'Прайс с 10.11',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '06.11.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1105 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-11-05',
    startIso: '2026-11-05',
    endIso: null,
    startRu: '05.11.2026',
    endRu: null,
    label: 'Прайс с 05.11',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '03.11.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1031 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-31',
    startIso: '2026-10-31',
    endIso: null,
    startRu: '31.10.2026',
    endRu: null,
    label: 'Прайс с 31.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '29.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1030 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-30',
    startIso: '2026-10-30',
    endIso: null,
    startRu: '30.10.2026',
    endRu: null,
    label: 'Прайс с 30.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '27.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1023 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-23',
    startIso: '2026-10-23',
    endIso: null,
    startRu: '23.10.2026',
    endRu: null,
    label: 'Прайс с 23.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '23.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1022 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-22',
    startIso: '2026-10-22',
    endIso: null,
    startRu: '22.10.2026',
    endRu: null,
    label: 'Прайс с 22.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '20.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1019 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-19',
    startIso: '2026-10-19',
    endIso: null,
    startRu: '19.10.2026',
    endRu: null,
    label: 'Прайс с 19.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '16.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1016 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-16',
    startIso: '2026-10-16',
    endIso: null,
    startRu: '16.10.2026',
    endRu: null,
    label: 'Прайс с 16.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '14.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1014 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-14',
    startIso: '2026-10-14',
    endIso: null,
    startRu: '14.10.2026',
    endRu: null,
    label: 'Прайс с 14.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '13.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1008 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-08',
    startIso: '2026-10-08',
    endIso: null,
    startRu: '08.10.2026',
    endRu: null,
    label: 'Прайс с 08.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '06.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1004 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-04',
    startIso: '2026-10-04',
    endIso: null,
    startRu: '04.10.2026',
    endRu: null,
    label: 'Прайс с 04.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '02.10.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true,
    sumPositiveRowImpacts: true
  } : todayMoscow >= SWITCH_1001 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-10-01',
    startIso: '2026-10-01',
    endIso: null,
    startRu: '01.10.2026',
    endRu: null,
    label: 'Прайс с 01.10',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '30.09.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true
  } : todayMoscow >= SWITCH_0925 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-09-25',
    startIso: '2026-09-25',
    endIso: null,
    startRu: '25.09.2026',
    endRu: null,
    label: 'Прайс с 25.09',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '24.09.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true
  } : todayMoscow >= SWITCH_0918 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-09-18',
    startIso: '2026-09-18',
    endIso: null,
    startRu: '18.09.2026',
    endRu: null,
    label: 'Прайс с 18.09',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '17.09.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true
  } : todayMoscow >= SWITCH_0916 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-09-16',
    startIso: '2026-09-16',
    endIso: null,
    startRu: '16.09.2026',
    endRu: null,
    label: 'Прайс с 16.09',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '16.09.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true
  } : todayMoscow >= SWITCH_0915 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-09-15',
    startIso: '2026-09-15',
    endIso: null,
    startRu: '15.09.2026',
    endRu: null,
    label: 'Прайс с 15.09',
    priceDocumentDate: '10.09.2026',
    displayPriceDocumentDate: '14.09.2026',
    validFrom: '11.09.2026',
    requireInvoiceSlices: true
  } : todayMoscow >= SWITCH_0912 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-09-12',
    startIso: '2026-09-12',
    endIso: null,
    startRu: '12.09.2026',
    endRu: null,
    label: 'Прайс с 12.09',
    priceDocumentDate: '10.09.2026',
    validFrom: '11.09.2026'
  } : todayMoscow >= SWITCH_0911 ? {
    priceFile: PRICE_0910_FILE,
    weekKey: '2026-09-11',
    startIso: '2026-09-11',
    endIso: '2026-09-11',
    startRu: '11.09.2026',
    endRu: '11.09.2026',
    label: 'Прайс 11.09',
    priceDocumentDate: '10.09.2026',
    validFrom: '11.09.2026'
  } : todayMoscow >= SWITCH_0903 ? {
    priceFile: PRICE_0902_FILE,
    weekKey: '2026-09-03',
    startIso: '2026-09-03',
    endIso: '2026-09-10',
    startRu: '03.09.2026',
    endRu: '10.09.2026',
    label: 'Прайс 03.09 → 10.09',
    priceDocumentDate: '02.09.2026',
    validFrom: '03.09.2026'
  } : {
    priceFile: OLD_PRICE_FILE,
    weekKey: '2026-08-26',
    startIso: '2026-08-26',
    endIso: '2026-09-02',
    startRu: '26.08.2026',
    endRu: '02.09.2026',
    label: 'Прайс 26.08 → 02.09',
    priceDocumentDate: '26.08.2026',
    validOn: '2026-08-26'
  };

  if (!AUTH) throw new Error('DOCSINBOX_AUTH_PATH_MISSING');
  if (!fs.existsSync(AUTH)) throw new Error('DOCSINBOX_AUTH_MISSING');
  let priceMap = new Map();
  if (cfg.priceFile) {
    if (!fs.existsSync(cfg.priceFile)) throw new Error('PRICE_PAYLOAD_MISSING:' + cfg.priceFile);
    const priceDoc = JSON.parse(fs.readFileSync(cfg.priceFile, 'utf8'));
    if (!Array.isArray(priceDoc.rows) || !priceDoc.rows.length) throw new Error('PRICE_PAYLOAD_EMPTY');
    if (cfg.validOn) {
      if (priceDoc.valid_on !== cfg.validOn) throw new Error('OLD_PRICE_DATE_MISMATCH');
    } else if (priceDoc.documentDate !== cfg.priceDocumentDate || priceDoc.validFrom !== cfg.validFrom) {
      throw new Error('PRICE_DATE_MISMATCH');
    }
    priceMap = buildPriceMap(priceDoc);
  } else if (!cfg.requireInvoiceSlices) {
    throw new Error('PRICE_SOURCE_REQUIRED');
  }
  const invoicePriceSlices = loadInvoicePriceSlices();

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ storageState: AUTH });
  const page = await context.newPage();
  await page.goto('https://dxbx.ru/fe/supplies?offset=0', { waitUntil: 'domcontentloaded', timeout: 60000 });

  const selection = await page.evaluate(async ({supplierNeedle, startIso, endIso}) => {
    const ruToIso = s => {
      const m = String(s || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
      return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
    };
    const all = [];
    let offset = 0;
    for (let pageNo = 0; pageNo < 50; pageNo++) {
      const r = await fetch('/api/front/supplies?offset=' + offset, { credentials: 'include' });
      if (!r.ok) throw new Error('supplies HTTP ' + r.status);
      const j = await r.json();
      const rows = j.data || [];
      all.push(...rows);
      if (!rows.length) break;
      const isos = rows.map(x => ruToIso(x.date)).filter(Boolean);
      if (isos.length && isos.every(x => x < startIso)) break;
      offset += rows.length;
      if (rows.length < 10) break;
    }

    const selected = all
      .filter(s => {
        const iso = ruToIso(s.date);
        return iso >= startIso && (!endIso || iso <= endIso) &&
          String(s.supplier?.name || '').toLowerCase().includes(supplierNeedle);
      })
      .map(s => ({
        date: s.date,
        number: s.number,
        invoices: (s.invoices || []).map(i => ({ number: i.number, publicId: i.publicId, link: i.link }))
      }));
    return {
      allCount: all.length,
      sample: all.slice(0, 5).map(s => ({ date: s.date, supplier: s.supplier?.name || '', invoices: (s.invoices || []).length })),
      selected
    };
  }, {supplierNeedle: cfg.supplierNeedle || SUPPLIER, startIso: cfg.startIso, endIso: cfg.endIso});

  const selected = selection.selected || [];
  const docs = [];

  for (const supply of selected) {
    for (const inv of (supply.invoices || [])) {
      await page.goto(inv.link, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForFunction(() => {
        const heading = [...document.querySelectorAll('h1,h2,h3,h4')]
          .find(x => /Накладная №/i.test((x.textContent || '').replace(/\s+/g, ' ')));
        const table = [...document.querySelectorAll('table')].find(t => {
          const h = [...t.querySelectorAll('th')].map(x => (x.textContent || '').replace(/\s+/g, ' ').trim());
          return h.includes('Номер') && h.includes('Сумма') && h.includes('Кол.') &&
            h.some(x => /Номенклатура/i.test(x));
        });
        return Boolean(heading && table && [...table.querySelectorAll('tr')]
          .some(tr => tr.querySelectorAll(':scope > td').length >= 5));
      }, undefined, { timeout: 30000 });

      const detail = await page.evaluate(() => {
        const clean = v => String(v ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
        const num = v => {
          const z = Number(clean(v).replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
          return Number.isFinite(z) ? z : null;
        };
        const heading = [...document.querySelectorAll('h1,h2,h3,h4')]
          .find(x => /Накладная №/i.test(clean(x.textContent)));
        const table = [...document.querySelectorAll('table')].find(t => {
          const h = [...t.querySelectorAll('th')].map(x => clean(x.textContent));
          return h.includes('Номер') && h.includes('Сумма') && h.includes('Кол.') &&
            h.some(x => /Номенклатура/i.test(x));
        });
        if (!table) return { title: clean(heading?.textContent), items: [] };

        const items = [];
        for (const tr of table.querySelectorAll('tr')) {
          const td = [...tr.querySelectorAll(':scope > td')];
          if (td.length < 5) continue;
          const line = num(td[0]?.textContent);
          const sum = num(td[1]?.textContent);
          const count = num(td[2]?.textContent);
          const unit = clean(td[3]?.textContent);
          const name = clean(td[4]?.textContent);
          if (line === null || sum === null || count === null || !unit || !name) continue;
          items.push({ line, name, count, unit, sum });
        }
        return { title: clean(heading?.textContent), items };
      });

      if (!detail.items.length) {
        throw new Error(`INVOICE_ROWS_NOT_FOUND:${inv.number || supply.number}:${inv.publicId || ''}`);
      }
      const vm = detail.title.match(/\(вер\.(\d+)\)/i);
      docs.push({
        date: supply.date,
        number: inv.number || supply.number,
        publicId: inv.publicId,
        version: vm ? vm[1] : null,
        title: detail.title,
        items: detail.items
      });
      console.log('Invoice rows OK:', inv.number || supply.number, detail.items.length);
    }
  }

  await browser.close();

  const latestByNumber = new Map();
  for (const d of docs) {
    const versionNum = d.version == null ? null : Number(d.version);
    const prev = latestByNumber.get(d.number);
    if (!prev) {
      latestByNumber.set(d.number, { doc: d, versionNum });
      continue;
    }
    const prevNum = prev.versionNum;
    if (versionNum !== null && Number.isFinite(versionNum) &&
        (prevNum === null || !Number.isFinite(prevNum) || versionNum > prevNum)) {
      latestByNumber.set(d.number, { doc: d, versionNum });
    }
  }
  const activeDocs = [...latestByNumber.values()].map(x => x.doc);
  if (cfg.requiredInvoice && !activeDocs.some(d => d.number === cfg.requiredInvoice)) {
    throw new Error('REQUIRED_SUPPLIER_INVOICE_MISSING:' + cfg.requiredInvoice);
  }
  const droppedVersions = docs.length - activeDocs.length;
  if (droppedVersions > 0) console.log('Older invoice versions skipped:', droppedVersions);

  const rowsData = [];
  let overpayRaw = 0;

  for (const d of activeDocs.sort((a,b) => ruToIso(b.date).localeCompare(ruToIso(a.date)))) {
    const invoiceLabel = d.number;
    const invoiceSlice = invoicePriceSlices.get(invoiceLabel);
    if (cfg.requireInvoiceSlices && !invoiceSlice) {
      console.log('MISSING_INVOICE_JSON=' + JSON.stringify({
        date: d.date,
        invoice: invoiceLabel,
        version: d.version,
        items: d.items
      }));
      throw new Error(`INVOICE_PRICE_SLICE_REQUIRED:${invoiceLabel}`);
    }
    if (invoiceSlice && d.date !== invoiceSlice.supplyDate) {
      throw new Error(`INVOICE_PRICE_SLICE_DATE_MISMATCH:${invoiceLabel}:${d.date}:${invoiceSlice.supplyDate}`);
    }
    if (cfg.sumPositiveRowImpacts && invoiceSlice &&
        invoiceSlice.sourceValidDate !== cfg.displayPriceDocumentDate) {
      throw new Error(`INVOICE_PRICE_SOURCE_DATE_MISMATCH:${invoiceLabel}`);
    }
    const usedSliceKeys = new Set();
    for (const it of (d.items || []).sort((a,b) => (a.line || 0) - (b.line || 0))) {
      const exclusionKey = `${invoiceLabel}:${it.line}`;
      if (INVOICE_LINE_EXCLUSIONS.has(exclusionKey)) {
        console.log('INVOICE_LINE_EXCLUDED=' + exclusionKey);
        continue;
      }
      const qty = Number(it.count);
      const fact = qty && Number.isFinite(Number(it.sum)) ? round2(Number(it.sum) / qty) : null;
      const core = coreName(it.name, it.unit);
      const key = norm(core) + '\u0000' + norm(it.unit);
      let price;
      if (invoiceSlice) {
        if (!invoiceSlice.map.has(key)) {
          throw new Error(`INVOICE_PRICE_SLICE_MISSING:${invoiceLabel}:${core}:${it.unit}`);
        }
        price = invoiceSlice.map.get(key);
        usedSliceKeys.add(key);
      } else {
        price = priceMap.has(key) ? priceMap.get(key) : undefined;
      }
      let status = 'UNMATCHED', delta = null, impact = 0;
      if (price !== undefined && price !== null && fact !== null) {
        delta = round2(fact - price);
        const rawDifference = Number(it.sum) - price * qty;
        // Stabilize decimal arithmetic for new receipt periods only.
        const rawImpact = cfg.sumPositiveRowImpacts
          ? Math.round(rawDifference * 1e8) / 1e8 : rawDifference;
        if (cfg.sumPositiveRowImpacts) overpayRaw += Math.max(0, rawImpact);
        impact = round2(rawImpact);
        if (delta > 0) {
          status = 'ABOVE';
          if (!cfg.sumPositiveRowImpacts) overpayRaw += rawImpact;
        } else if (delta < 0) status = 'BELOW';
        else status = 'EQUAL';
      }
      rowsData.push([
        it.name || core, d.date, invoiceLabel, qty, it.unit,
        price === undefined || price === null ? null : price,
        fact, delta, status === 'UNMATCHED' ? 0 : impact, status
      ]);
    }
    if (invoiceSlice) {
      if (usedSliceKeys.size !== invoiceSlice.map.size) {
        const unused = [...invoiceSlice.map.keys()].filter(k => !usedSliceKeys.has(k));
        throw new Error(`INVOICE_PRICE_SLICE_UNUSED:${invoiceLabel}:${unused.join('|')}`);
      }
      console.log('Invoice price slice applied:', invoiceLabel, usedSliceKeys.size, invoiceSlice.source || '');
    }
  }

  const above = rowsData.filter(r => r[9] === 'ABOVE').length;
  const below = rowsData.filter(r => r[9] === 'BELOW').length;
  const equal = rowsData.filter(r => r[9] === 'EQUAL').length;
  const unmatched = rowsData.filter(r => r[9] === 'UNMATCHED').length;
  const overpay = round2(overpayRaw);
  if (activeDocs.length && rowsData.length === 0) throw new Error('NO_INVOICE_ROWS');

  const payload = {
    generatedAt: new Date().toISOString(),
    week: {
      key: cfg.weekKey,
      label: cfg.label,
      supplier: cfg.supplierLabel || 'Парадис Экзотика',
      start: cfg.startRu,
      end: cfg.endRu,
      docs: activeDocs.length,
      rows: rowsData.length,
      above, below, equal, unmatched, overpay,
      priceDocumentDate: cfg.displayPriceDocumentDate || cfg.priceDocumentDate,
      indexGroup: cfg.indexGroup || 'paradis',
      rowsData
    }
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2), 'utf8');
  console.log(JSON.stringify({docs:activeDocs.length,rows:rowsData.length,above,below,equal,unmatched,overpay,generatedAt:payload.generatedAt}));
})().catch(err => {
  console.error(err && (err.stack || err.message) || err);
  process.exit(1);
});