// ==UserScript==
// @name         卖家精灵查竞品多维分析采集器
// @namespace    https://www.sellersprite.com/v3/competitor-lookup
// @version      1.4.1
// @description  在卖家精灵查竞品页提供Apple浅色风格可拖动/可最小化浮窗：页面打开即主动监听返回；支持站点/月份/纯数字节点ID/分页器/排序自动执行并翻页抓取；开始前提示拖出为独立窗口；宽屏弹窗呈现多维销量贡献，支持导出交互式单HTML报告及全量完整字段格式化数据。
// @homepageURL  https://tools.aioz.cc/tampermonkey-scripts/
// @updateURL    https://tools.aioz.cc/tampermonkey-scripts/sellersprite-competitor-lookup-analyzer/sellersprite-competitor-lookup-analyzer.user.js
// @downloadURL  https://tools.aioz.cc/tampermonkey-scripts/sellersprite-competitor-lookup-analyzer/sellersprite-competitor-lookup-analyzer.user.js
// @match        https://www.sellersprite.com/v3/competitor-lookup*
// @run-at       document-start
// @sandbox      raw
// @noframes
// @grant        none
// ==/UserScript==
// Copyright (c) 2026 26eg. All rights reserved.
// Source and permissions: https://tools.aioz.cc/licenses.html

(function () {
  'use strict';

  const VERSION = '1.4.1';
  const PREF_KEY = 'ss_comp_lookup_analyzer_v1_prefs';
  const POS_KEY = 'ss_comp_lookup_analyzer_v1_pos';
  const API_PATH_MATCH = /\/(?:v3\/)?api\/competing-lookup(?:\b|\/|\?|$)/i;
  const MAX_LOGS = 180;
  const FILENAME_SEP = '丨';

  const MARKET_OPTIONS = [
    { value: '__keep__', label: '保持当前站点', code: '' },
    { value: '美国站', label: '美国站 (US)', code: 'US' },
    { value: '日本站', label: '日本站 (JP)', code: 'JP' },
    { value: '英国站', label: '英国站 (UK)', code: 'UK' },
    { value: '德国站', label: '德国站 (DE)', code: 'DE' },
    { value: '法国站', label: '法国站 (FR)', code: 'FR' },
    { value: '意大利', label: '意大利 (IT)', code: 'IT' },
    { value: '西班牙', label: '西班牙 (ES)', code: 'ES' },
    { value: '加拿大', label: '加拿大 (CA)', code: 'CA' },
    { value: '印度站', label: '印度站 (IN)', code: 'IN' },
    { value: '墨西哥', label: '墨西哥 (MX)', code: 'MX' }
  ];

  const MARKET_DOMAINS = {
    US: 'www.amazon.com',
    JP: 'www.amazon.co.jp',
    UK: 'www.amazon.co.uk',
    GB: 'www.amazon.co.uk',
    DE: 'www.amazon.de',
    FR: 'www.amazon.fr',
    IT: 'www.amazon.it',
    ES: 'www.amazon.es',
    CA: 'www.amazon.ca',
    IN: 'www.amazon.in',
    MX: 'www.amazon.com.mx'
  };

  function getMarketDomain(code) {
    return MARKET_DOMAINS[String(code || '').toUpperCase()] || 'www.amazon.com';
  }

  function formatYearMonthCompact(raw) {
    const s = str(raw).trim();
    if (!s || s === '__keep__') return '';
    if (s === 'bsr_sales_nearly' || s === '最近30天') return '最近30天';
    const m = /(20\d{2})[-/年.]?(0?[1-9]|1[0-2])(?:\D|$)/.exec(s);
    if (m) return `${m[1]}${String(Number(m[2])).padStart(2, '0')}`;
    return '';
  }

  function cleanNodeChineseName(raw, nodeId = '') {
    let s = cleanText(raw);
    if (!s) return '';
    const isPlaceholder = txt => /^(选择类目|请选择类目|全部类目|所有类目|类目|不限|清空|-|--)$/.test(txt);
    if (isPlaceholder(s)) return '';

    const parts = s.split(/[>›»→:：/\r\n]+/).map(p => cleanText(p)).filter(Boolean);
    let candidate = s;
    if (parts.length > 1) {
      let chosen = '';
      for (let i = parts.length - 1; i >= 0; i--) {
        const seg = parts[i];
        if (/^\d+$/.test(seg) || isPlaceholder(seg)) continue;
        chosen = seg;
        break;
      }
      if (chosen) candidate = chosen;
    }

    if (nodeId) {
      const escapedId = str(nodeId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      candidate = candidate.replace(new RegExp(`(?:[（(\\[]\\s*${escapedId}\\s*[）)\\]]|\\s+${escapedId})$`), '');
    }
    candidate = candidate.replace(/[（(\[]\s*\d{5,}\s*[）)\]]\s*$/, '');
    candidate = cleanText(candidate.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' '));
    if (!candidate || isPlaceholder(candidate) || /^\d+$/.test(candidate)) return '';
    return candidate;
  }

  function sanitizeFilenamePart(val, fallback) {
    const cleaned = cleanText(
      str(val)
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
        .replace(/\u4E28/g, '-')
    ).replace(/^\.+|\.+$/g, '');
    return cleaned || fallback;
  }

  function buildExportFilename(ctx, fileType, ext, asinCount = undefined) {
    const c = ctx || {};
    const rawCount = Number.isFinite(Number(asinCount)) ? Number(asinCount)
      : Number.isFinite(Number(c.asinCount)) ? Number(c.asinCount)
        : 0;
    const countLabel = `${Math.max(0, Math.floor(rawCount))}个ASIN`;
    const parts = [
      sanitizeFilenamePart(c.market, '未知站点'),
      sanitizeFilenamePart(c.yearMonth, '未知年月'),
      sanitizeFilenamePart(c.nodeName, '未指定类目'),
      sanitizeFilenamePart(c.nodeId, '全部节点'),
      countLabel,
      sanitizeFilenamePart(fileType, '导出数据')
    ];
    const safeExt = sanitizeFilenamePart(ext, 'txt').replace(/^\.+/, '');
    return `${parts.join(FILENAME_SEP)}.${safeExt}`;
  }

  function buildMonthOptions(urlString = (typeof location !== 'undefined' ? location.href : '')) {
    const now = new Date();
    const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    let anchorYear = prevMonthDate.getUTCFullYear();
    let anchorMonth = prevMonthDate.getUTCMonth() + 1;

    try {
      const u = new URL(urlString || 'https://www.sellersprite.com');
      const m = /bsr_sales_monthly_(\d{4})(\d{2})$/.exec(u.searchParams.get('monthName') || '');
      if (m) {
        const uy = Number(m[1]);
        const um = Number(m[2]);
        if (uy >= 2020 && um >= 1 && um <= 12 && (uy * 12 + um) > (anchorYear * 12 + anchorMonth)) {
          anchorYear = uy;
          anchorMonth = um;
        }
      }
    } catch { /* ignore */ }

    const opts = [
      { value: '__keep__', label: '保持当前月份' },
      { value: '最近30天', label: '最近30天' }
    ];
    for (let i = 0; i < 25; i++) {
      const d = new Date(Date.UTC(anchorYear, (anchorMonth - 1) - i, 1));
      const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      opts.push({ value: ym, label: ym });
    }
    return opts;
  }

  function readCurrentUrlFilters(urlString = (typeof location !== 'undefined' ? location.href : '')) {
    try {
      const u = new URL(urlString || 'https://www.sellersprite.com');
      const marketCode = (u.searchParams.get('market') || '').trim().toUpperCase();
      const marketEntry = MARKET_OPTIONS.find(m => m.code && m.code === marketCode);
      const marketLabel = marketEntry ? marketEntry.value : (marketCode || '');

      const monthName = (u.searchParams.get('monthName') || '').trim();
      let monthLabel = '';
      if (monthName === 'bsr_sales_nearly') monthLabel = '最近30天';
      else {
        const mm = /(\d{4})(\d{2})$/.exec(monthName);
        if (mm) monthLabel = `${mm[1]}-${mm[2]}`;
      }

      let leafNodeId = '';
      const rawPaths = u.searchParams.get('nodeIdPaths') || '';
      if (rawPaths) {
        try {
          const parsed = JSON.parse(rawPaths);
          if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'string') {
            const segs = parsed[0].split(':').map(s => s.trim()).filter(Boolean);
            const lastSeg = segs[segs.length - 1] || '';
            if (/^\d+$/.test(lastSeg)) leafNodeId = lastSeg;
          }
        } catch {
          const m = /(\d+)/.exec(rawPaths);
          if (m) leafNodeId = m[1];
        }
      }

      return { marketCode, marketLabel, monthLabel, leafNodeId };
    } catch {
      return { marketCode: '', marketLabel: '', monthLabel: '', leafNodeId: '' };
    }
  }

  function validateNodeId(raw) {
    const trimmed = str(raw).trim();
    if (!trimmed) return { ok: true, value: '' };
    if (/^\d+$/.test(trimmed)) return { ok: true, value: trimmed };
    return { ok: false, value: trimmed, error: '节点 ID 必须为纯数字（留空则保持当前类目）' };
  }

  const SORT_OPTIONS = [
    { value: '__keep__', label: '保持当前排序' },
    { value: '子体销量', label: '子体销量' },
    { value: '月销量', label: '月销量' },
    { value: '月销售额', label: '月销售额' },
    { value: 'BSR排名', label: 'BSR排名' },
    { value: '毛利率', label: '毛利率' },
    { value: '价格', label: '价格' },
    { value: '上架时间', label: '上架时间' },
    { value: '评分数', label: '评分数' },
    { value: '评分', label: '评分' },
    { value: '月新增评分数', label: '月新增评分数' },
    { value: '变体数', label: '变体数' },
    { value: 'FBA', label: 'FBA' },
    { value: '留评率', label: '留评率' },
    { value: '卖家数', label: '卖家数' },
    { value: 'LQS', label: 'LQS' },
    { value: '买家运费', label: '买家运费' },
    { value: '环比增长率', label: '环比增长率' },
    { value: '近7天BSR增长数', label: '近7天BSR增长数' },
    { value: '近7天BSR增长率', label: '近7天BSR增长率' }
  ];

  const KNOWN_PAGE_SORTS = new Set([
    '--排序方式--', '--增长指标--',
    '月销量', '月销售额', 'BSR排名', '子体销量', '变体数', '价格', 'Q&A',
    '评分数', '评分', '留评率', 'FBA', '买家运费', '毛利率', '上架时间',
    '卖家数', 'LQS', '月新增评分数', '环比增长率', '近7天BSR增长数', '近7天BSR增长率'
  ]);

  const PREF_DEFAULT = {
    market: '__keep__',
    month: '__keep__',
    nodeId: '',
    newMonths: 6,
    pageSize: 100,
    pageCount: 3,
    sortField: '子体销量',
    sortDesc: true,
    delayMin: 2,
    delayMax: 4,
    refDateMode: 'month'
  };

  // ==================== Basic Utilities ====================

  const str = v => (v === null || v === undefined ? '' : String(v));
  const cleanText = v => str(v).replace(/\s+/g, ' ').trim();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const fmtInt = n => Math.round(Number(n || 0)).toLocaleString('zh-CN');
  const fmtPct = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v)) ? '--' : `${v.toFixed(d)}%`;
  const fmtMoney = v => (v === null || v === undefined || !Number.isFinite(v)) ? '--' : `$${v.toFixed(2)}`;
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');

  function escHtml(v) {
    return str(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function csvSafeCell(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return `"${String(v)}"`;
    const s = str(v).replace(/\r?\n/g, ' ');
    if (/^-?\d+(?:\.\d+)?%?$/.test(s)) return `"${s}"`;
    const guarded = /^[=+@\-\t\r]/.test(s) ? `'${s}` : s;
    return `"${guarded.replace(/"/g, '""')}"`;
  }

  function loadPrefs() {
    try {
      const raw = JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(PREF_KEY)) || '{}');
      const market = MARKET_OPTIONS.some(o => o.value === raw.market) ? raw.market : '__keep__';
      const rawMonth = str(raw.month).trim();
      const month = (rawMonth === '__keep__' || rawMonth === '最近30天' || /^\d{4}-\d{2}$/.test(rawMonth)) ? rawMonth : '__keep__';
      const nodeRes = validateNodeId(raw.nodeId);
      const nodeId = nodeRes.ok ? nodeRes.value : '';
      const newMonths = [1, 3, 6, 12].includes(Number(raw.newMonths)) ? Number(raw.newMonths) : 6;
      const pageSize = [20, 60, 100].includes(Number(raw.pageSize)) ? Number(raw.pageSize) : 100;
      const pageCount = Math.max(1, Math.min(50, Math.floor(Number(raw.pageCount) || 3)));
      const sortField = SORT_OPTIONS.some(o => o.value === raw.sortField) ? raw.sortField : '子体销量';
      const sortDesc = typeof raw.sortDesc === 'boolean' ? raw.sortDesc : true;
      const delayMin = Number.isFinite(Number(raw.delayMin)) ? Math.max(1, Math.min(30, Number(raw.delayMin))) : 2;
      const delayMax = Number.isFinite(Number(raw.delayMax)) ? Math.max(delayMin, Math.min(60, Number(raw.delayMax))) : Math.max(delayMin, 4);
      const refDateMode = raw.refDateMode === 'today' ? 'today' : 'month';
      return { market, month, nodeId, newMonths, pageSize, pageCount, sortField, sortDesc, delayMin, delayMax, refDateMode };
    } catch {
      return { ...PREF_DEFAULT };
    }
  }

  function savePrefs() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch { /* ignore */ }
  }

  function loadPos() {
    try {
      const raw = JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(POS_KEY)) || '{}');
      return {
        left: Number.isFinite(Number(raw.left)) ? Number(raw.left) : null,
        top: Number.isFinite(Number(raw.top)) ? Number(raw.top) : 16,
        collapsed: raw.collapsed === true
      };
    } catch {
      return { left: null, top: 16, collapsed: false };
    }
  }

  function savePos() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(POS_KEY, JSON.stringify(panelPos));
    } catch { /* ignore */ }
  }

  // ==================== Custom Errors ====================

  class StopError extends Error {
    constructor(msg = '已手动停止抓取') {
      super(msg);
      this.name = 'StopError';
    }
  }

  class BlockedError extends Error {
    constructor(msg) {
      super(msg);
      this.name = 'BlockedError';
    }
  }

  // ==================== Parsing & Normalizers ====================

  function parseNumber(val) {
    if (val === null || val === undefined || val === '' || val === '-' || val === '--') return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    const s = str(val).replace(/[$,￥€£¥,\s]/g, '').trim();
    if (!s || s === '-' || s === '--' || /^n\/a$/i.test(s)) return null;
    const m = /^(-?\d+(?:\.\d+)?)(%?)$/.exec(s);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
  }

  function parseSalesValue(val) {
    const raw = cleanText(val);
    if (val === null || val === undefined || raw === '' || raw === '-' || raw === '--' || /^n\/a$/i.test(raw)) {
      return { value: 0, known: false, isUnbadged: true, raw: raw || '--' };
    }
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || val < 0) return { value: 0, known: false, isUnbadged: true, raw: str(val) };
      return { value: Math.round(val), known: true, isUnbadged: false, raw: str(val) };
    }
    const compact = raw.replace(/[,+\s]/g, '');
    const m = /^(-?\d+(?:\.\d+)?)(k|w|m|万)?$/i.exec(compact);
    if (!m) {
      return { value: 0, known: false, isUnbadged: true, raw };
    }
    let n = Number(m[1]);
    if (!Number.isFinite(n) || n < 0) {
      return { value: 0, known: false, isUnbadged: true, raw };
    }
    const suffix = (m[2] || '').toLowerCase();
    if (suffix === 'k') n *= 1000;
    else if (suffix === 'w' || suffix === '万') n *= 10000;
    else if (suffix === 'm') n *= 1000000;
    return { value: Math.round(n), known: true, isUnbadged: false, raw };
  }

  function normalizeProfitValue(val, scaleMultiplier = 1) {
    if (val === null || val === undefined || val === '' || val === '-' || val === '--') return null;
    if (typeof val === 'string') {
      const s = val.trim();
      if (!s || s === '-' || s === '--') return null;
      const hasPct = s.includes('%');
      const n = parseNumber(s);
      if (n === null) return null;
      return hasPct ? n : n * scaleMultiplier;
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      // Negative sentinel like -999 sometimes used for N/A
      if (val <= -100 && scaleMultiplier === 1) return null;
      return val * scaleMultiplier;
    }
    return null;
  }

  function detectBatchProfitMultiplier(rawItems, getter) {
    let maxAbs = 0;
    let hasStrictDecimalRatio = false;
    for (const item of rawItems) {
      const v = getter(item);
      if (typeof v === 'number' && Number.isFinite(v) && v > -10 && v < 1000) {
        const abs = Math.abs(v);
        if (abs > maxAbs) maxAbs = abs;
        if (abs > 0 && abs < 1) hasStrictDecimalRatio = true;
      }
    }
    // If all numeric margin values lie in [-1.5, 1.5] and there is at least one fractional value (e.g. 0.48), treat as ratio -> *100
    return hasStrictDecimalRatio && maxAbs <= 1.5 ? 100 : 1;
  }

  function parseDateStr(val) {
    if (val === null || val === undefined || val === '' || val === '-' || val === '--') return null;
    if (typeof val === 'number' && Number.isFinite(val)) {
      const ms = val > 1e11 ? val : val > 1e8 ? val * 1000 : null;
      if (!ms) return null;
      const d = new Date(ms);
      if (Number.isNaN(d.getTime())) return null;
      return d.toISOString().slice(0, 10);
    }
    const s = cleanText(val);
    const iso = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
    if (iso) {
      const y = Number(iso[1]);
      const m = Number(iso[2]);
      const day = Number(iso[3]);
      if (y >= 1995 && y <= 2100 && m >= 1 && m <= 12 && day >= 1 && day <= 31) {
        return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    return null;
  }

  function parseUtcDate(yyyyMmDd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(yyyyMmDd));
    if (!m) return null;
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  }

  function subtractMonthsUtc(dateUtc, months) {
    const y = dateUtc.getUTCFullYear();
    const m = dateUtc.getUTCMonth();
    const d = dateUtc.getUTCDate();
    const targetMonthIndex = m - months;
    const probe = new Date(Date.UTC(y, targetMonthIndex + 1, 0));
    const maxDay = probe.getUTCDate();
    return new Date(Date.UTC(probe.getUTCFullYear(), probe.getUTCMonth(), Math.min(d, maxDay)));
  }

  function getUrlMonthEndUtc(urlString) {
    try {
      const u = new URL(urlString || (typeof location !== 'undefined' ? location.href : 'https://www.sellersprite.com'));
      const monthName = u.searchParams.get('monthName') || '';
      const m = /(\d{4})(\d{2})$/.exec(monthName);
      if (m) {
        const y = Number(m[1]);
        const mo = Number(m[2]);
        if (mo >= 1 && mo <= 12) {
          // Last day of that data month in UTC
          return {
            dateUtc: new Date(Date.UTC(y, mo, 0)),
            label: `${y}-${String(mo).padStart(2, '0')} 月末`
          };
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  function getReferenceDateInfo(refDateMode, urlString) {
    const now = new Date();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (refDateMode === 'month') {
      const mInfo = getUrlMonthEndUtc(urlString);
      if (mInfo) return { dateUtc: mInfo.dateUtc, label: mInfo.label, mode: 'month' };
    }
    return {
      dateUtc: todayUtc,
      label: `${todayUtc.toISOString().slice(0, 10)} (今日)`,
      mode: 'today'
    };
  }

  function normalizeFulfillment(val) {
    const s = cleanText(val).toUpperCase();
    if (!s || s === '-' || s === '--' || s === 'NA' || s === 'N/A') return 'UNKNOWN';
    if (s === 'AMZ' || s.includes('AMAZON')) return 'AMZ';
    if (s.includes('FBA')) return 'FBA';
    if (s.includes('FBM')) return 'FBM';
    return 'UNKNOWN';
  }

  function normalizeNationCode(val) {
    const s = cleanText(val).toUpperCase();
    if (!s || s === '-' || s === '--' || s === 'UNKNOWN') return '';
    if (/^(CN|CHN|CHINA|中国)$/.test(s)) return 'CN';
    if (/^(HK|HKG|HONG\s*KONG|中国香港|香港)$/.test(s)) return 'HK';
    if (/^(TW|TWN|TAIWAN|中国台湾|台湾)$/.test(s)) return 'TW';
    if (/^(US|USA|UNITED\s*STATES|美国)$/.test(s)) return 'US';
    if (/^(UK|GB|GBR|UNITED\s*KINGDOM|英国)$/.test(s)) return 'GB';
    if (/^(DE|DEU|GERMANY|德国)$/.test(s)) return 'DE';
    if (/^(JP|JPN|JAPAN|日本)$/.test(s)) return 'JP';
    if (/^(CA|CAN|CANADA|加拿大)$/.test(s)) return 'CA';
    if (/^[A-Z]{2}$/.test(s)) return s;
    return s.slice(0, 8);
  }

  function normalizeSellerGroup(item) {
    const fulfillment = normalizeFulfillment(item.fulfillment);
    const sellerType = cleanText(item.sellerType).toUpperCase();
    const buyboxSeller = cleanText(item.buyboxSeller);
    const nation = normalizeNationCode(item.sellerNation);

    if (
      fulfillment === 'AMZ' ||
      sellerType === 'AMZ' ||
      sellerType === 'AMAZON' ||
      /^amazon(\.(com|co\.uk|de|jp|ca|fr|it|es))?$/i.test(buyboxSeller)
    ) {
      return { key: 'AMZ', label: 'AMZ 自营', nation: 'AMZ' };
    }

    if (nation === 'CN') return { key: '3P_CN', label: '第三方 · 中国 (CN)', nation: 'CN' };
    if (nation === 'HK') return { key: '3P_HK', label: '第三方 · 香港 (HK)', nation: 'HK' };
    if (nation === 'US') return { key: '3P_US', label: '第三方 · 美国 (US)', nation: 'US' };
    if (nation) return { key: '3P_OTHER', label: '第三方 · 其他国家', nation };

    if (fulfillment === 'FBA' || fulfillment === 'FBM' || buyboxSeller || sellerType) {
      return { key: '3P_UNKNOWN', label: '第三方 · 归属地未知', nation: '' };
    }
    return { key: 'UNKNOWN', label: '未知', nation: '' };
  }

  function normalizeSizeTier(val) {
    const s = cleanText(val).replace(/^[（(]|[)）]$/g, '').trim();
    if (!s || s === '-' || s === '--') return 'UNKNOWN';
    if (/小号标准|small[\s_-]*standard|^ss$/i.test(s)) return 'SS';
    if (/大号标准|large[\s_-]*standard|^ls$/i.test(s)) return 'LS';
    if (/小号大件|small[\s_-]*oversize|small[\s_-]*bulky|large[\s_-]*bulky|^sb$/i.test(s)) return 'SB';
    if (/大号大件|中号大件|medium[\s_-]*oversize|large[\s_-]*oversize|^lb$|^mo$/i.test(s)) return 'LB';
    if (/超大|special[\s_-]*oversize|extra[\s_-]*large|oversize[\s_-]*plus|^el$/i.test(s)) return 'EL';
    return 'UNKNOWN';
  }

  const SIZE_TIER_META = [
    { key: 'SS', label: '小号标准尺寸', group: 'STANDARD' },
    { key: 'LS', label: '大号标准尺寸', group: 'STANDARD' },
    { key: 'SB', label: '小号大件', group: 'OVERSIZE' },
    { key: 'LB', label: '大号大件', group: 'OVERSIZE' },
    { key: 'EL', label: '超大件', group: 'OVERSIZE' },
    { key: 'UNKNOWN', label: '未知', group: 'UNKNOWN' }
  ];

  const SIZE_TIER_LABEL_MAP = new Map(SIZE_TIER_META.map(m => [m.key, m.label]));

  function sizeTierLabel(key) {
    return SIZE_TIER_LABEL_MAP.get(key) || '未知';
  }

  function pickFirst(obj, keys) {
    if (!obj || typeof obj !== 'object') return undefined;
    for (const k of keys) {
      if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
    }
    return undefined;
  }

  function parseRankOrInt(val) {
    if (val === null || val === undefined || val === '' || val === '-' || val === '--') return null;
    const cleaned = typeof val === 'number' ? val : str(val).replace(/^[#\s+]+/, '');
    const n = parseNumber(cleaned);
    return n === null ? null : Math.round(n);
  }

  function parseBoolFlag(val) {
    const s = str(val).trim();
    if (val === true || val === 1 || val === '1' || /^(true|yes|y|是|有)$/i.test(s)) return true;
    if (val === false || val === 0 || val === '0' || /^(false|no|n|否|无)$/i.test(s)) return false;
    return null;
  }

  function normalizeBadgesText(raw) {
    const out = [];
    const add = v => {
      const s = cleanText(v);
      if (s && s !== '-' && s !== '--' && !out.includes(s)) out.push(s);
    };
    const rawBadge = pickFirst(raw, ['badges', 'badge', 'tagList', 'tags', 'productTags']);
    if (Array.isArray(rawBadge)) {
      for (const item of rawBadge) {
        if (typeof item === 'string') add(item);
        else if (item && typeof item === 'object') add(item.name || item.label || item.text || item.code);
      }
    } else if (typeof rawBadge === 'string') {
      add(rawBadge);
    }
    const bs = raw.bestSeller ?? raw.isBestSeller ?? raw.bsBadge;
    if (typeof bs === 'string' && bs.trim() && !/^(false|no|n|0|否|无)$/i.test(bs.trim())) add(bs);
    else if (parseBoolFlag(bs) === true) add('Best Seller');

    const ac = raw.amazonChoice ?? raw.isAmazonChoice ?? raw.acBadge;
    if (typeof ac === 'string' && ac.trim() && !/^(false|no|n|0|否|无)$/i.test(ac.trim())) add(ac);
    else if (parseBoolFlag(ac) === true) add("Amazon's Choice");

    const nr = raw.newRelease;
    if (typeof nr === 'string' && nr.trim() && !/^(false|no|n|0|否|无)$/i.test(nr.trim())) add(nr);
    else if (parseBoolFlag(nr) === true) add('New Release');

    return out.join(' / ');
  }

  function parseMonthlyTrendMap(arr, jsonStr) {
    const map = {};
    if (Array.isArray(arr)) {
      for (const entry of arr) {
        if (!entry || typeof entry !== 'object') continue;
        const k = str(entry.dk ?? entry.month ?? entry.date ?? '').trim();
        const v = Number(entry.sales ?? entry.units ?? entry.value);
        if (/^\d{6}$/.test(k) && Number.isFinite(v)) map[k] = v;
      }
    }
    if (typeof jsonStr === 'string' && jsonStr.trim().startsWith('{')) {
      try {
        const obj = JSON.parse(jsonStr);
        if (obj && typeof obj === 'object') {
          for (const [k, rawV] of Object.entries(obj)) {
            const v = Number(rawV);
            if (/^\d{6}$/.test(k) && Number.isFinite(v) && map[k] === undefined) {
              map[k] = v;
            }
          }
        }
      } catch { /* ignore */ }
    }
    const sorted = {};
    for (const k of Object.keys(map).sort()) sorted[k] = map[k];
    return sorted;
  }

  function formatOverviewsText(raw) {
    if (!raw) return '';
    let obj = raw;
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (!s) return '';
      if (s.startsWith('{')) {
        try { obj = JSON.parse(s); } catch { return cleanText(s); }
      } else {
        return cleanText(s);
      }
    }
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return Object.entries(obj)
        .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
        .map(([k, v]) => `${cleanText(k)}: ${cleanText(v)}`)
        .join(' | ');
    }
    return '';
  }

  function formatWeightVal(val, unit = '') {
    if (val === null || val === undefined || val === '' || val === '-' || val === '--') return '';
    if (typeof val === 'number' && Number.isFinite(val)) {
      return unit ? `${val} ${cleanText(unit)}` : String(val);
    }
    const s = cleanText(val);
    if (!s || s === '-' || s === '--') return '';
    return unit && !/[a-zA-Z]/.test(s) ? `${s} ${cleanText(unit)}` : s;
  }

  function formatDimVal(val, unit = '') {
    if (val === null || val === undefined || val === '' || val === '-' || val === '--') return '';
    const s = cleanText(val);
    if (!s || s === '-' || s === '--') return '';
    return unit && !/[a-zA-Z]/.test(s) ? `${s} ${cleanText(unit)}` : s;
  }

  function parseWeightAndDimensions(lines) {
    const joined = (lines || []).map(cleanText).filter(Boolean).join(' ');
    if (!joined) return { weight: '', dimensions: '' };
    const wMatch = /\b\d+(?:\.\d+)?\s*(?:pounds?|lbs?|ounces?|oz|kilograms?|kgs?|grams?|g)\b/i.exec(joined);
    const dMatch = /\b\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?(?:\s*(?:inches?|inch|in|cm|mm))?\b/i.exec(joined);
    return {
      weight: wMatch ? cleanText(wMatch[0]) : '',
      dimensions: dMatch ? cleanText(dMatch[0]) : ''
    };
  }

  function normalizeApiItems(rawItems) {
    if (!Array.isArray(rawItems) || !rawItems.length) return [];
    const profitMult = detectBatchProfitMultiplier(rawItems, x =>
      pickFirst(x, ['profit', 'profitRate', 'grossMargin', 'margin', 'profitMargin'])
    );
    const growthMult = detectBatchProfitMultiplier(rawItems, x =>
      pickFirst(x, ['totalUnitsGrowth', 'unitsGrowth', 'salesGrowth', 'monthlyUnitsGrowth', 'growthRate', 'momGrowth', 'unitsMom'])
    );
    const amountGrowthMult = detectBatchProfitMultiplier(rawItems, x => x.totalAmountGrowth);
    const reviewRateMult = detectBatchProfitMultiplier(rawItems, x =>
      pickFirst(x, ['reviewsRate', 'reviewRate', 'commentRate'])
    );

    const out = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object') continue;
      const asin = cleanText(pickFirst(raw, ['asin', 'childAsin', 'asinCode'])).toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(asin)) continue;

      const parentRaw = cleanText(pickFirst(raw, ['parent', 'parentAsin', 'pAsin'])).toUpperCase();
      const parent = /^[A-Z0-9]{10}$/.test(parentRaw) ? parentRaw : '';
      const title = cleanText(pickFirst(raw, ['title', 'productTitle', 'name']));
      const brand = cleanText(pickFirst(raw, ['brand', 'brandName']));
      const sku = cleanText(pickFirst(raw, ['sku', 'variationAttr']));
      const imageUrl = cleanText(pickFirst(raw, ['imageUrl', 'image', 'imgUrl', 'picUrl', 'mainImage', 'productImg']));
      const bigImageUrl = cleanText(raw.bigImageUrl);
      const hasAPlus = parseBoolFlag(pickFirst(raw, ['ebc', 'aPlus', 'hasAPlus', 'aplus', 'isAPlus']));
      const hasVideo = parseBoolFlag(pickFirst(raw, ['video', 'hasVideo']));
      const badges = normalizeBadgesText(raw);

      const bsrRank = parseRankOrInt(pickFirst(raw, ['bsrRank', 'bsr', 'rank', 'bigCategoryRank', 'rootBsr']));
      const bsrCategory = cleanText(pickFirst(raw, ['bsrLabel', 'categoryName', 'bsrCategory', 'rootCategory', 'bigCategory', 'department']));
      const bsrRankCv = parseRankOrInt(pickFirst(raw, ['bsrRankCv', 'bsrChange']));
      const bsrRankCr = parseNumber(pickFirst(raw, ['bsrRankCr', 'bsrChangeRate']));

      let subBsrRank = parseRankOrInt(pickFirst(raw, ['subBsr', 'subBsrRank', 'smallBsr', 'nodeRank', 'subRank', 'leafBsr']));
      let subBsrCategory = cleanText(pickFirst(raw, ['subBsrCategory', 'subCategory', 'leafCategory', 'smallCategory']));
      const subList = Array.isArray(raw.subcategories) ? raw.subcategories
        : (Array.isArray(raw.ranks) ? raw.ranks : (Array.isArray(raw.subRanks) ? raw.subRanks : null));
      if (subList && subList.length) {
        const firstSub = subList[0];
        if (firstSub && typeof firstSub === 'object') {
          if (subBsrRank === null) subBsrRank = parseRankOrInt(pickFirst(firstSub, ['rank', 'bsr', 'subBsr']));
          if (!subBsrCategory) subBsrCategory = cleanText(pickFirst(firstSub, ['label', 'category', 'name', 'nodeName']));
        }
      }

      const childSalesRawVal = pickFirst(raw, ['amzUnit', 'amz_unit', 'childUnits', 'childUnit', 'amzBought', 'childSales']);
      const childSalesParsed = parseSalesValue(childSalesRawVal);
      const childRevenue = parseNumber(pickFirst(raw, ['subTotalAmount', 'amzRevenue', 'amzAmt', 'childRevenue', 'childSalesAmount', 'childAmt', 'amzSalesAmount']));
      const parentUnitsParsed = parseSalesValue(pickFirst(raw, ['totalUnits', 'units', 'monthlyUnits', 'sales', 'monthUnits']));
      const parentSalesGrowth = normalizeProfitValue(
        pickFirst(raw, ['totalUnitsGrowth', 'unitsGrowth', 'salesGrowth', 'monthlyUnitsGrowth', 'growthRate', 'momGrowth', 'unitsMom']),
        growthMult
      );
      const parentSalesGrowthYoy = parseNumber(raw.totalUnitsGrowthYoy);
      const parentRevenue = parseNumber(pickFirst(raw, ['totalAmount', 'revenue', 'monthlyRevenue', 'salesAmount', 'amt', 'monthRevenue', 'parentRevenue']));
      const parentAmountGrowth = normalizeProfitValue(raw.totalAmountGrowth, amountGrowthMult);
      const averagePrice = parseNumber(raw.averagePrice);
      const variations = parseRankOrInt(pickFirst(raw, ['variations', 'variationCount', 'variants', 'variantCount', 'childrenCount']));

      const parentSalesTrend = parseMonthlyTrendMap(raw.trends, raw.salesTrend);
      const childSalesTrend = parseMonthlyTrendMap(raw.amzUnitTrends, raw.amzUnitTrend);

      const price = parseNumber(pickFirst(raw, ['price', 'buyboxPrice', 'salePrice']));
      const rawPrimePrice = parseNumber(raw.primeExclusivePrice);
      const primeExclusivePrice = rawPrimePrice !== null && rawPrimePrice >= 0 ? rawPrimePrice : null;
      const coupon = cleanText(raw.coupon);
      const qaCount = parseRankOrInt(pickFirst(raw, ['qa', 'qaCount', 'questions', 'questionCount', 'answeredQuestions']));
      const reviews = parseRankOrInt(pickFirst(raw, ['reviews', 'reviewCount', 'ratings', 'ratingCount']));
      const monthlyReviews = parseRankOrInt(pickFirst(raw, ['reviewsIncreasement', 'monthlyReviews', 'reviewsIncrease', 'monthReviews', 'newReviews', 'reviewsIncrement', 'ratingsInc']));
      const reviewsDelta = parseRankOrInt(raw.reviewsDelta);
      const rating = parseNumber(pickFirst(raw, ['rating', 'star', 'stars', 'score', 'avgRating']));
      const reviewRate = normalizeProfitValue(
        pickFirst(raw, ['reviewsRate', 'reviewRate', 'commentRate']),
        reviewRateMult
      );

      const fbaFee = parseNumber(pickFirst(raw, ['fba', 'fbaFee', 'fbaFees']));
      const profitRaw = pickFirst(raw, ['profit', 'profitRate', 'grossMargin', 'margin', 'profitMargin']);
      const profitPct = normalizeProfitValue(profitRaw, profitMult);
      const availableDate = parseDateStr(pickFirst(raw, ['availableDate', 'available_date', 'listedDate', 'dateFirstAvailable', 'openDate']));
      const availableDays = parseRankOrInt(raw.availableDays);
      const firstReviewDate = parseDateStr(raw.firstReviewDate);

      const sellerCount = parseRankOrInt(pickFirst(raw, ['sellers', 'sellerCount', 'offerCount', 'offers', 'merchantCount']));
      const fulfillment = normalizeFulfillment(pickFirst(raw, ['fulfillment', 'delivery', 'shipType', 'fulfillmentType', 'deliveryType', 'sellerType']));
      const rawShip = parseNumber(pickFirst(raw, ['deliveryPrice', 'shippingFee', 'buyerShipping', 'freight', 'deliveryFee', 'shipping']));
      const shippingFee = rawShip !== null && rawShip >= 0 ? rawShip : null;
      const sellerId = cleanText(raw.sellerId || raw.sellerDto?.sellerId);
      const buyboxSeller = cleanText(pickFirst(raw, ['buyboxSeller', 'sellerName', 'buyBoxSeller', 'seller']));
      const sellerType = cleanText(pickFirst(raw, ['sellerType', 'buyboxType', 'sellerRole']));
      const sellerNation = normalizeNationCode(
        pickFirst(raw, ['sellerNation', 'nation', 'country', 'sellerCountry', 'buyboxNation', 'sellerLocation']) ||
        raw.sellerDto?.nation
      );
      const sellerBusinessName = cleanText(raw.sellerDto?.businessName);
      const sellerBusinessAddress = cleanText(raw.sellerDto?.businessAddress);
      const sellerRating = parseNumber(raw.sellerDto?.rating);
      const sellerPositiveRate = parseNumber(raw.sellerDto?.positive);
      const sellerReviewCount = parseRankOrInt(raw.sellerDto?.reviews);
      const sellerProductCount = parseRankOrInt(raw.sellerDto?.products);
      const lqs = parseNumber(pickFirst(raw, ['lqs', 'listingQualityScore', 'qualityScore']));

      const itemWeight = formatWeightVal(
        pickFirst(raw, ['weight', 'itemWeight', 'productWeight', 'itemWeightStr']),
        pickFirst(raw, ['itemWeightUnit', 'weightUnit'])
      );
      const itemWeightMetric = cleanText(raw.weightTag);
      const itemDimensions = formatDimVal(
        pickFirst(raw, ['dimensions', 'itemDimensions', 'productDimensions', 'itemDimension', 'itemSize']),
        pickFirst(raw, ['itemDimensionUnit', 'dimensionUnit'])
      );
      const itemDimensionsMetric = cleanText(raw.dimensionsTag);
      const pkgWeight = formatWeightVal(
        pickFirst(raw, ['pkgWeight', 'packageWeight', 'pkgWeightStr', 'shippingWeight']),
        pickFirst(raw, ['pkgWeightUnit'])
      );
      const pkgWeightMetric = cleanText(raw.pkgWeightTag);
      const sizeTierRaw = pickFirst(raw, ['dimensionsTypeDesc', 'pkgDimensionType', 'packageDimensionType', 'dimensionsType', 'sizeTier', 'packageSizeTier', 'dimensionType']);
      const sizeTier = normalizeSizeTier(sizeTierRaw);
      const pkgDimensions = formatDimVal(
        pickFirst(raw, ['pkgDimensions', 'packageDimensions']),
        pickFirst(raw, ['pkgDimensionUnit'])
      );
      const pkgDimensionsMetric = cleanText(raw.pkgDimensionsTag);
      const pkgVolumeWeight = parseNumber(raw.pkgVolumeWeights);

      const nodeIdPath = cleanText(raw.nodeIdPath);
      const categoryPathEn = cleanText(pickFirst(raw, ['nodeLabelPath', 'categoryPathEn', 'enCategoryPath', 'browseNodePath']));
      const categoryPathZh = cleanText(pickFirst(raw, ['nodeLabelPathLocale', 'nodeLabelPathZh', 'nodeLabelPathCn', 'cnNodeLabelPath', 'categoryPathZh', 'nodeLabelLocale']));
      const overviews = formatOverviewsText(raw.overviews);

      const sellerGroup = normalizeSellerGroup({ fulfillment, sellerType, buyboxSeller, sellerNation });

      let rawApi = null;
      try { rawApi = JSON.parse(JSON.stringify(raw)); } catch { rawApi = { ...raw }; }

      out.push({
        asin,
        parent: parent || asin,
        title,
        brand,
        sku,
        imageUrl,
        bigImageUrl,
        hasAPlus,
        hasVideo,
        badges,
        bsrRank,
        bsrCategory,
        bsrRankCv,
        bsrRankCr,
        subBsrRank,
        subBsrCategory,
        childSales: childSalesParsed.value,
        childSalesKnown: childSalesParsed.known,
        childSalesUnbadged: childSalesParsed.isUnbadged,
        childSalesRaw: childSalesParsed.raw,
        childRevenue,
        parentUnits: parentUnitsParsed.value,
        parentUnitsKnown: parentUnitsParsed.known,
        parentSalesGrowth,
        parentSalesGrowthYoy,
        parentRevenue,
        parentAmountGrowth,
        averagePrice,
        variations,
        parentSalesTrend,
        childSalesTrend,
        price,
        primeExclusivePrice,
        coupon,
        qaCount,
        reviews,
        monthlyReviews,
        reviewsDelta,
        rating,
        reviewRate,
        fbaFee,
        profitPct,
        availableDate,
        availableDays,
        firstReviewDate,
        sellerCount,
        fulfillment,
        shippingFee,
        sellerId,
        buyboxSeller,
        sellerType,
        sellerNation: sellerGroup.nation,
        sellerGroupKey: sellerGroup.key,
        sellerGroupLabel: sellerGroup.label,
        sellerBusinessName,
        sellerBusinessAddress,
        sellerRating,
        sellerPositiveRate,
        sellerReviewCount,
        sellerProductCount,
        lqs,
        itemWeight,
        itemWeightMetric,
        itemDimensions,
        itemDimensionsMetric,
        pkgWeight,
        pkgWeightMetric,
        sizeTier,
        sizeTierRaw: cleanText(sizeTierRaw),
        pkgDimensions,
        pkgDimensionsMetric,
        pkgVolumeWeight,
        nodeIdPath,
        categoryPathEn,
        categoryPathZh,
        overviews,
        rawApi,
        source: 'api'
      });
    }
    return out;
  }

  function extractRowsAndMetaFromJson(json) {
    if (!json || typeof json !== 'object') return null;
    const candidates = [
      json?.data?.items,
      json?.data?.list,
      json?.data?.records,
      json?.data?.rows,
      json?.items,
      json?.list,
      json?.records,
      json?.result?.items,
      json?.result?.list
    ];
    const items = candidates.find(arr => Array.isArray(arr));
    if (!items) return null;

    const metaRoot = (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) ? json.data : json;
    const page = parseNumber(pickFirst(metaRoot, ['page', 'pageNum', 'current', 'currentPage']));
    const size = parseNumber(pickFirst(metaRoot, ['size', 'pageSize', 'limit']));
    const total = parseNumber(pickFirst(metaRoot, ['total', 'totalCount', 'totalNum', 'recordsTotal']));
    const pages = parseNumber(pickFirst(metaRoot, ['pages', 'totalPages']));

    return {
      rawItems: items,
      meta: {
        page: page || null,
        size: size || null,
        total: total || null,
        pages: pages || (total && size ? Math.ceil(total / size) : null)
      }
    };
  }

  // ==================== DOM Scraper (Live `.el-table`) ====================

  function findColumnIndexMap(doc) {
    const ths = Array.from(doc.querySelectorAll('.el-table__header-wrapper thead th'));
    const headers = ths.map(th => cleanText(th.textContent));
    const idx = {
      info: headers.findIndex(h => h.includes('产品信息')),
      bsr: headers.findIndex(h => h.includes('大类BSR') || (h.includes('BSR') && !h.includes('增长'))),
      parentUnits: headers.findIndex(h => h.includes('销量(父)') || h === '销量'),
      parentRevenue: headers.findIndex(h => h.includes('销售额') && !h.includes('子体')),
      childSales: headers.findIndex(h => h.includes('子体销量')),
      variations: headers.findIndex(h => h.includes('变体数')),
      price: headers.findIndex(h => h.includes('价格')),
      reviews: headers.findIndex(h => h.includes('评分数')),
      rating: headers.findIndex(h => h.includes('评分') && !h.includes('评分数')),
      fbaProfit: headers.findIndex(h => h.includes('FBA') && h.includes('毛利率')),
      availableDate: headers.findIndex(h => h.includes('上架时间')),
      sellers: headers.findIndex(h => h.includes('卖家数')),
      fulfillment: headers.findIndex(h => h.includes('配送')),
      buybox: headers.findIndex(h => /BuyBox/i.test(h)),
      lqs: headers.findIndex(h => /LQS/i.test(h)),
      itemDim: headers.findIndex(h => h.includes('商品重量') || h.includes('商品尺寸')),
      pkgDim: headers.findIndex(h => h.includes('包装重量') || h.includes('包装尺寸'))
    };
    return {
      info: idx.info >= 0 ? idx.info : 3,
      bsr: idx.bsr,
      parentUnits: idx.parentUnits >= 0 ? idx.parentUnits : 6,
      parentRevenue: idx.parentRevenue >= 0 ? idx.parentRevenue : 7,
      childSales: idx.childSales >= 0 ? idx.childSales : 8,
      variations: idx.variations,
      price: idx.price >= 0 ? idx.price : 10,
      reviews: idx.reviews,
      rating: idx.rating,
      fbaProfit: idx.fbaProfit >= 0 ? idx.fbaProfit : 13,
      availableDate: idx.availableDate >= 0 ? idx.availableDate : 14,
      sellers: idx.sellers,
      fulfillment: idx.fulfillment >= 0 ? idx.fulfillment : 15,
      buybox: idx.buybox,
      lqs: idx.lqs,
      itemDim: idx.itemDim,
      pkgDim: idx.pkgDim
    };
  }

  function cellLines(td) {
    if (!td) return [];
    const txt = str(td.innerText || td.textContent || '');
    return txt.split(/\r?\n/).map(s => cleanText(s)).filter(Boolean);
  }

  function parseExpandedDetailRow(expandTr) {
    if (!expandTr) return {};
    const items = Array.from(expandTr.querySelectorAll('.info-item, span.info-item'));
    let buyboxSeller = '';
    let sellerType = '';
    let sellerNation = '';
    let fulfillmentHint = '';
    let pkgDimensions = '';
    let pkgWeight = '';
    let sizeTierRaw = '';
    let categoryPathEn = '';
    let categoryPathZh = '';
    let subBsrRank = null;
    let subBsrCategory = '';

    for (const el of items) {
      const txt = cleanText(el.textContent);
      if (txt.includes('BuyBox卖家') || txt.includes('BuyBox')) {
        const afterColon = cleanText(txt.replace(/^.*?BuyBox(?:卖家)?\s*[:：]\s*/i, ''));
        const paren = /\(([^)]+)\)/.exec(afterColon);
        if (paren) {
          const inside = cleanText(paren[1]).toUpperCase();
          if (inside.includes('AMZ')) {
            fulfillmentHint = 'AMZ';
            sellerType = 'AMZ';
          } else if (inside.includes('FBA')) {
            fulfillmentHint = 'FBA';
          } else if (inside.includes('FBM')) {
            fulfillmentHint = 'FBM';
          }
        }
        buyboxSeller = cleanText(afterColon.replace(/\([^)]*\)/g, ''));
        if (/^amazon$/i.test(buyboxSeller)) {
          sellerType = 'AMZ';
          if (!fulfillmentHint) fulfillmentHint = 'AMZ';
        }
        const useEl = el.querySelector('svg use');
        if (useEl) {
          const href = useEl.getAttribute('xlink:href') || useEl.getAttribute('href') || '';
          const nm = /#icon-([a-z]{2})/i.exec(href);
          if (nm) sellerNation = normalizeNationCode(nm[1]);
        }
      } else if (txt.includes('包装尺寸')) {
        const valSpan = el.querySelector('.info, .el-tooltip');
        const mutedSpan = el.querySelector('.text-muted');
        if (valSpan) pkgDimensions = cleanText(valSpan.textContent);
        if (mutedSpan) {
          sizeTierRaw = cleanText(mutedSpan.textContent);
        } else {
          const pm = /\(([^)]+)\)\s*$/.exec(txt);
          if (pm) sizeTierRaw = pm[1];
        }
      } else if (txt.includes('浏览同类目')) {
        categoryPathEn = cleanText(txt.replace(/^.*?浏览同类目\s*[:：]\s*/i, '').replace(/\s*(BS榜单|新品榜|市场分析|找相似|查专利).*$/i, ''));
      } else if (txt.includes('中文类目名')) {
        const afterZh = cleanText(txt.replace(/^.*?中文类目名\s*[:：]\s*/i, ''));
        const subM = /#([\d,]+)\s+in\s+([^\n]+)$/i.exec(afterZh);
        if (subM) {
          subBsrRank = parseRankOrInt(subM[1]);
          subBsrCategory = cleanText(subM[2]);
          categoryPathZh = cleanText(afterZh.slice(0, subM.index));
        } else {
          categoryPathZh = afterZh;
        }
      }
    }

    const full = str(expandTr.innerText || expandTr.textContent || '');
    if (!sizeTierRaw) {
      const sm = /包装尺寸\s*[:：][^()]*\(([^)]+)\)/.exec(cleanText(full));
      if (sm) sizeTierRaw = sm[1];
    }
    if (!categoryPathEn) {
      const em = /浏览同类目\s*[:：]\s*([^\n]+)/.exec(full);
      if (em) categoryPathEn = cleanText(em[1].replace(/\s*(BS榜单|新品榜|市场分析|找相似|查专利).*$/i, ''));
    }
    if (!categoryPathZh) {
      const zm = /中文类目名\s*[:：]\s*([^\n#]+)/.exec(full);
      if (zm) categoryPathZh = cleanText(zm[1]);
    }
    if (subBsrRank === null) {
      const bm = /#([\d,]+)\s+in\s+([^\n]+)/i.exec(full);
      if (bm) {
        subBsrRank = parseRankOrInt(bm[1]);
        subBsrCategory = cleanText(bm[2]);
      }
    }

    return {
      buyboxSeller,
      sellerType,
      sellerNation,
      fulfillmentHint,
      pkgWeight,
      pkgDimensions,
      sizeTierRaw,
      sizeTier: normalizeSizeTier(sizeTierRaw),
      categoryPathEn,
      categoryPathZh,
      subBsrRank,
      subBsrCategory
    };
  }

  function scrapeDomTable(doc = (typeof document !== 'undefined' ? document : null)) {
    if (!doc) return [];
    const tbody = doc.querySelector('.el-table__body-wrapper tbody');
    if (!tbody) return [];
    const trs = Array.from(tbody.children).filter(el => el.tagName === 'TR');
    const col = findColumnIndexMap(doc);
    const rows = [];

    for (let i = 0; i < trs.length; i++) {
      const tr = trs[i];
      if (tr.querySelector('td.el-table__expanded-cell')) continue;
      const tds = Array.from(tr.children).filter(el => el.tagName === 'TD');
      if (tds.length < 10) continue;

      const infoTd = tds[col.info] || tds[3];
      const infoText = cleanText(infoTd?.innerText || infoTd?.textContent || '');
      let asin = (/ASIN\s*[:：]\s*([A-Z0-9]{10})/i.exec(infoText) || [])[1] || '';
      if (!asin) {
        const dpLink = infoTd?.querySelector('a[href*="/dp/"]');
        const lm = /\/dp\/([A-Z0-9]{10})/i.exec(dpLink?.getAttribute('href') || '');
        if (lm) asin = lm[1];
      }
      asin = asin.toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(asin)) continue;

      const parent = ((/父\s*ASIN\s*[:：]\s*([A-Z0-9]{10})/i.exec(infoText) || [])[1] || '').toUpperCase();
      const titleEl = infoTd?.querySelector('.title[title], div.title');
      const title = cleanText(titleEl?.getAttribute('title') || titleEl?.textContent || '');
      const brandMatch = /品牌\s*[:：]\s*([^\n]+?)(?:\s+(?:类目|BSR|上架|$)|$)/.exec(str(infoTd?.innerText || infoTd?.textContent || ''));
      const brand = cleanText(brandMatch ? brandMatch[1] : '');
      const imgEl = infoTd?.querySelector('img');
      const imageUrl = cleanText(imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || '');
      const hasAPlus = /\bA\+\b/.test(infoText) || Boolean(infoTd?.querySelector('[class*="a-plus"], [class*="aplus"]'));
      const badgeTexts = Array.from(infoTd?.querySelectorAll('.badge, .tag, .el-tag, [class*="badge"]') || [])
        .map(el => cleanText(el.textContent))
        .filter(t => t && t !== 'A+');
      if (/\b畅销\b/.test(infoText) && !badgeTexts.includes('畅销')) badgeTexts.push('畅销');
      const badges = [...new Set(badgeTexts)].join(' / ');

      const bsrLines = col.bsr >= 0 ? cellLines(tds[col.bsr]) : [];
      const bsrRank = parseRankOrInt(bsrLines[0]);
      const bsrRankCv = parseRankOrInt(bsrLines[1]);
      const bsrRankCr = parseNumber(bsrLines[2]);
      let bsrCategory = '';

      const parentUnitsLines = cellLines(tds[col.parentUnits]);
      const parentRevenueLines = cellLines(tds[col.parentRevenue]);
      const childSalesLines = cellLines(tds[col.childSales]);
      const variationsLines = col.variations >= 0 ? cellLines(tds[col.variations]) : [];
      const priceLines = cellLines(tds[col.price]);
      const reviewsLines = col.reviews >= 0 ? cellLines(tds[col.reviews]) : [];
      const ratingLines = col.rating >= 0 ? cellLines(tds[col.rating]) : [];
      const fbaLines = cellLines(tds[col.fbaProfit]);
      const dateLines = cellLines(tds[col.availableDate]);
      const sellerCountLines = col.sellers >= 0 ? cellLines(tds[col.sellers]) : [];
      const fulfillLines = cellLines(tds[col.fulfillment]);
      const lqsLines = col.lqs >= 0 ? cellLines(tds[col.lqs]) : [];
      const itemDimLines = col.itemDim >= 0 ? cellLines(tds[col.itemDim]) : [];

      const childSalesParsed = parseSalesValue(childSalesLines[0] ?? '--');
      const childRevenue = parseNumber(childSalesLines[1]);
      const parentUnitsParsed = parseSalesValue(parentUnitsLines[0] ?? '--');
      const parentSalesGrowth = parseNumber(parentUnitsLines[1]);
      const parentRevenue = parseNumber(parentRevenueLines[0]);
      const variations = parseRankOrInt(variationsLines[0]);

      const price = parseNumber(priceLines[0]);
      const qaCount = parseRankOrInt(priceLines[1]);
      const reviews = parseRankOrInt(reviewsLines[0]);
      const monthlyReviews = parseRankOrInt(reviewsLines[1]);
      const rating = parseNumber(ratingLines[0]);
      const reviewRate = parseNumber(ratingLines[1]);

      const fbaFee = parseNumber(fbaLines[0]);
      const fbaFullText = cleanText(tds[col.fbaProfit]?.textContent || '');
      const profitMatch = /(-?\d+(?:\.\d+)?)\s*%/.exec(fbaFullText);
      const profitPct = profitMatch ? Number(profitMatch[1]) : parseNumber(fbaLines[1]);

      const availableDate = parseDateStr(dateLines.join('')) || parseDateStr(dateLines[0] || tds[col.availableDate]?.textContent);
      const sellerCount = parseRankOrInt(sellerCountLines[0]);
      let fulfillment = normalizeFulfillment(fulfillLines[0]);
      const shippingFee = parseNumber(fulfillLines[1]);
      const lqs = parseNumber(lqsLines[0]);
      const itemParsedDim = parseWeightAndDimensions(itemDimLines);

      let colBuyboxSeller = '';
      let colSellerNation = '';
      if (col.buybox >= 0 && tds[col.buybox]) {
        const bbLines = cellLines(tds[col.buybox]);
        if (bbLines[0] && bbLines[0] !== '-' && bbLines[0] !== '--') colBuyboxSeller = bbLines[0];
        const useEl = tds[col.buybox].querySelector('svg use');
        if (useEl) {
          const href = useEl.getAttribute('xlink:href') || useEl.getAttribute('href') || '';
          const nm = /#icon-([a-z]{2})/i.exec(href);
          if (nm) colSellerNation = normalizeNationCode(nm[1]);
        }
      }

      const nextTr = trs[i + 1];
      const hasExpanded = Boolean(nextTr && nextTr.querySelector('td.el-table__expanded-cell'));
      const expanded = hasExpanded ? parseExpandedDetailRow(nextTr) : {};
      if (hasExpanded) i++;

      let sizeTier = expanded.sizeTier || 'UNKNOWN';
      let sizeTierRaw = expanded.sizeTierRaw || '';
      let pkgWeight = expanded.pkgWeight || '';
      let pkgDimensions = expanded.pkgDimensions || '';
      if (col.pkgDim >= 0 && tds[col.pkgDim]) {
        const pkgLines = cellLines(tds[col.pkgDim]);
        const pkgParsed = parseWeightAndDimensions(pkgLines);
        if (!pkgWeight && pkgParsed.weight) pkgWeight = pkgParsed.weight;
        if (!pkgDimensions && pkgParsed.dimensions) pkgDimensions = pkgParsed.dimensions;
        if (sizeTier === 'UNKNOWN') {
          for (const line of pkgLines) {
            const detected = normalizeSizeTier(line);
            if (detected !== 'UNKNOWN') {
              sizeTier = detected;
              if (!sizeTierRaw) sizeTierRaw = line;
              break;
            }
          }
        }
      }

      if (fulfillment === 'UNKNOWN' && expanded.fulfillmentHint) {
        fulfillment = expanded.fulfillmentHint;
      }
      if (!bsrCategory && expanded.categoryPathEn) {
        bsrCategory = cleanText(expanded.categoryPathEn.split(':')[0]);
      }

      const finalBuybox = colBuyboxSeller || expanded.buyboxSeller || '';
      const finalNation = colSellerNation || expanded.sellerNation || '';
      const sellerGroup = normalizeSellerGroup({
        fulfillment,
        sellerType: expanded.sellerType,
        buyboxSeller: finalBuybox,
        sellerNation: finalNation
      });

      rows.push({
        asin,
        parent: parent || asin,
        title,
        brand,
        sku: '',
        imageUrl,
        bigImageUrl: '',
        hasAPlus,
        hasVideo: null,
        badges,
        bsrRank,
        bsrCategory,
        bsrRankCv,
        bsrRankCr,
        subBsrRank: expanded.subBsrRank ?? null,
        subBsrCategory: expanded.subBsrCategory || '',
        childSales: childSalesParsed.value,
        childSalesKnown: childSalesParsed.known,
        childSalesUnbadged: childSalesParsed.isUnbadged,
        childSalesRaw: childSalesParsed.raw,
        childRevenue,
        parentUnits: parentUnitsParsed.value,
        parentUnitsKnown: parentUnitsParsed.known,
        parentSalesGrowth,
        parentSalesGrowthYoy: null,
        parentRevenue,
        parentAmountGrowth: null,
        averagePrice: null,
        variations,
        parentSalesTrend: {},
        childSalesTrend: {},
        price,
        primeExclusivePrice: null,
        coupon: '',
        qaCount,
        reviews,
        monthlyReviews,
        reviewsDelta: null,
        rating,
        reviewRate,
        fbaFee,
        profitPct: Number.isFinite(profitPct) ? profitPct : null,
        availableDate,
        availableDays: null,
        firstReviewDate: null,
        sellerCount,
        fulfillment,
        shippingFee,
        sellerId: '',
        buyboxSeller: finalBuybox,
        sellerType: expanded.sellerType || '',
        sellerNation: sellerGroup.nation,
        sellerGroupKey: sellerGroup.key,
        sellerGroupLabel: sellerGroup.label,
        sellerBusinessName: '',
        sellerBusinessAddress: '',
        sellerRating: null,
        sellerPositiveRate: null,
        sellerReviewCount: null,
        sellerProductCount: null,
        lqs,
        itemWeight: itemParsedDim.weight,
        itemWeightMetric: '',
        itemDimensions: itemParsedDim.dimensions,
        itemDimensionsMetric: '',
        pkgWeight,
        pkgWeightMetric: '',
        sizeTier,
        sizeTierRaw,
        pkgDimensions,
        pkgDimensionsMetric: '',
        pkgVolumeWeight: null,
        nodeIdPath: '',
        categoryPathEn: expanded.categoryPathEn || '',
        categoryPathZh: expanded.categoryPathZh || '',
        overviews: '',
        rawApi: null,
        source: 'dom'
      });
    }

    return rows;
  }

  function mergePageData(apiItems, domItems, pageNum) {
    const domByAsin = new Map((domItems || []).map(item => [item.asin, item]));
    const baseList = (apiItems && apiItems.length > 0) ? apiItems : (domItems || []);
    const merged = [];

    for (const item of baseList) {
      const dom = domByAsin.get(item.asin);
      const combined = { ...item };
      if (dom) {
        if (!combined.parent && dom.parent) combined.parent = dom.parent;
        if (!combined.title && dom.title) combined.title = dom.title;
        if (!combined.brand && dom.brand) combined.brand = dom.brand;
        if (!combined.imageUrl && dom.imageUrl) combined.imageUrl = dom.imageUrl;
        if ((combined.hasAPlus === null || combined.hasAPlus === undefined) && dom.hasAPlus !== null && dom.hasAPlus !== undefined) combined.hasAPlus = dom.hasAPlus;
        if (!combined.badges && dom.badges) combined.badges = dom.badges;
        if ((combined.bsrRank === null || combined.bsrRank === undefined) && dom.bsrRank !== null && dom.bsrRank !== undefined) combined.bsrRank = dom.bsrRank;
        if (!combined.bsrCategory && dom.bsrCategory) combined.bsrCategory = dom.bsrCategory;
        if ((combined.bsrRankCv === null || combined.bsrRankCv === undefined) && dom.bsrRankCv !== null && dom.bsrRankCv !== undefined) combined.bsrRankCv = dom.bsrRankCv;
        if ((combined.bsrRankCr === null || combined.bsrRankCr === undefined) && dom.bsrRankCr !== null && dom.bsrRankCr !== undefined) combined.bsrRankCr = dom.bsrRankCr;
        if ((combined.subBsrRank === null || combined.subBsrRank === undefined) && dom.subBsrRank !== null && dom.subBsrRank !== undefined) combined.subBsrRank = dom.subBsrRank;
        if (!combined.subBsrCategory && dom.subBsrCategory) combined.subBsrCategory = dom.subBsrCategory;
        if (!combined.childSalesKnown && dom.childSalesKnown) {
          combined.childSales = dom.childSales;
          combined.childSalesKnown = dom.childSalesKnown;
          combined.childSalesUnbadged = dom.childSalesUnbadged;
          combined.childSalesRaw = dom.childSalesRaw;
        }
        if ((combined.childRevenue === null || combined.childRevenue === undefined) && dom.childRevenue !== null && dom.childRevenue !== undefined) combined.childRevenue = dom.childRevenue;
        if (!combined.parentUnitsKnown && dom.parentUnitsKnown) {
          combined.parentUnits = dom.parentUnits;
          combined.parentUnitsKnown = dom.parentUnitsKnown;
        }
        if ((combined.parentSalesGrowth === null || combined.parentSalesGrowth === undefined) && dom.parentSalesGrowth !== null && dom.parentSalesGrowth !== undefined) combined.parentSalesGrowth = dom.parentSalesGrowth;
        if ((combined.parentRevenue === null || combined.parentRevenue === undefined) && dom.parentRevenue !== null && dom.parentRevenue !== undefined) combined.parentRevenue = dom.parentRevenue;
        if ((combined.variations === null || combined.variations === undefined) && dom.variations !== null && dom.variations !== undefined) combined.variations = dom.variations;
        if (combined.price === null && dom.price !== null) combined.price = dom.price;
        if ((combined.qaCount === null || combined.qaCount === undefined) && dom.qaCount !== null && dom.qaCount !== undefined) combined.qaCount = dom.qaCount;
        if ((combined.reviews === null || combined.reviews === undefined) && dom.reviews !== null && dom.reviews !== undefined) combined.reviews = dom.reviews;
        if ((combined.monthlyReviews === null || combined.monthlyReviews === undefined) && dom.monthlyReviews !== null && dom.monthlyReviews !== undefined) combined.monthlyReviews = dom.monthlyReviews;
        if ((combined.rating === null || combined.rating === undefined) && dom.rating !== null && dom.rating !== undefined) combined.rating = dom.rating;
        if ((combined.reviewRate === null || combined.reviewRate === undefined) && dom.reviewRate !== null && dom.reviewRate !== undefined) combined.reviewRate = dom.reviewRate;
        if (combined.fbaFee === null && dom.fbaFee !== null) combined.fbaFee = dom.fbaFee;
        if (combined.profitPct === null && dom.profitPct !== null) combined.profitPct = dom.profitPct;
        if (!combined.availableDate && dom.availableDate) combined.availableDate = dom.availableDate;
        if ((combined.sellerCount === null || combined.sellerCount === undefined) && dom.sellerCount !== null && dom.sellerCount !== undefined) combined.sellerCount = dom.sellerCount;
        if (combined.fulfillment === 'UNKNOWN' && dom.fulfillment !== 'UNKNOWN') combined.fulfillment = dom.fulfillment;
        if ((combined.shippingFee === null || combined.shippingFee === undefined) && dom.shippingFee !== null && dom.shippingFee !== undefined) combined.shippingFee = dom.shippingFee;
        if (!combined.buyboxSeller && dom.buyboxSeller) combined.buyboxSeller = dom.buyboxSeller;
        if (!combined.sellerNation && dom.sellerNation) combined.sellerNation = dom.sellerNation;
        if ((combined.lqs === null || combined.lqs === undefined) && dom.lqs !== null && dom.lqs !== undefined) combined.lqs = dom.lqs;
        if (!combined.itemWeight && dom.itemWeight) combined.itemWeight = dom.itemWeight;
        if (!combined.itemDimensions && dom.itemDimensions) combined.itemDimensions = dom.itemDimensions;
        if (!combined.pkgWeight && dom.pkgWeight) combined.pkgWeight = dom.pkgWeight;
        if (combined.sizeTier === 'UNKNOWN' && dom.sizeTier !== 'UNKNOWN') {
          combined.sizeTier = dom.sizeTier;
          combined.sizeTierRaw = dom.sizeTierRaw;
        }
        if (!combined.pkgDimensions && dom.pkgDimensions) combined.pkgDimensions = dom.pkgDimensions;
        if (!combined.categoryPathEn && dom.categoryPathEn) combined.categoryPathEn = dom.categoryPathEn;
        if (!combined.categoryPathZh && dom.categoryPathZh) combined.categoryPathZh = dom.categoryPathZh;

        const sg = normalizeSellerGroup({
          fulfillment: combined.fulfillment,
          sellerType: combined.sellerType || dom.sellerType,
          buyboxSeller: combined.buyboxSeller,
          sellerNation: combined.sellerNation
        });
        combined.sellerGroupKey = sg.key;
        combined.sellerGroupLabel = sg.label;
        combined.sellerNation = sg.nation;
        if (item.source === 'api') combined.source = 'api+dom';
      }
      combined.page = pageNum;
      merged.push(combined);
    }
    return merged;
  }

  // ==================== Multi-Dimensional Analytics Engine ====================

  function createBucket(key, label, extra = {}) {
    return {
      key,
      label,
      ...extra,
      count: 0,
      countShare: 0,
      sales: 0,
      salesShare: 0,
      unbadgedCount: 0,
      avgSales: 0,
      marginSalesNum: 0,
      marginSalesDen: 0,
      marginSimpleSum: 0,
      marginSimpleCount: 0,
      weightedMargin: null,
      simpleMargin: null,
      priceSum: 0,
      priceCount: 0,
      avgPrice: null,
      contribIndex: null
    };
  }

  function addItemToBucket(b, item) {
    b.count += 1;
    b.sales += item.childSales;
    if (item.childSalesUnbadged) b.unbadgedCount += 1;
    if (Number.isFinite(item.profitPct)) {
      b.marginSimpleSum += item.profitPct;
      b.marginSimpleCount += 1;
      if (item.childSales > 0) {
        b.marginSalesNum += item.profitPct * item.childSales;
        b.marginSalesDen += item.childSales;
      }
    }
    if (Number.isFinite(item.price) && item.price > 0) {
      b.priceSum += item.price;
      b.priceCount += 1;
    }
  }

  function finalizeBuckets(buckets, totalCount, totalSales) {
    for (const b of buckets) {
      b.countShare = totalCount > 0 ? (b.count / totalCount) * 100 : 0;
      b.salesShare = totalSales > 0 ? (b.sales / totalSales) * 100 : 0;
      b.avgSales = b.count > 0 ? b.sales / b.count : 0;
      b.simpleMargin = b.marginSimpleCount > 0 ? b.marginSimpleSum / b.marginSimpleCount : null;
      b.weightedMargin = b.marginSalesDen > 0 ? b.marginSalesNum / b.marginSalesDen : b.simpleMargin;
      b.avgPrice = b.priceCount > 0 ? b.priceSum / b.priceCount : null;
      b.contribIndex = b.countShare > 0 && totalSales > 0 ? b.salesShare / b.countShare : null;
    }
    return buckets;
  }

  function medianOf(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function getMarginBucketKey(p) {
    if (!Number.isFinite(p)) return 'UNKNOWN';
    if (p < 40) return 'LT40';
    if (p < 50) return '40_50';
    if (p < 55) return '50_55';
    if (p < 60) return '55_60';
    if (p < 65) return '60_65';
    if (p < 70) return '65_70';
    return 'GE70';
  }

  function getMarginMatrixRowKey(p) {
    if (!Number.isFinite(p)) return 'UNKNOWN';
    if (p < 50) return 'LT50';
    if (p < 60) return '50_60';
    if (p < 70) return '60_70';
    return 'GE70';
  }

  function getSalesTierKey(item) {
    if (item.childSalesUnbadged || item.childSales < 50) return 'UNBADGED';
    if (item.childSales < 300) return '50_299';
    if (item.childSales < 1000) return '300_999';
    if (item.childSales < 3000) return '1K_2.9K';
    return 'GE3K';
  }

  function getAgeCohortKey(availDateUtc, refDateUtc) {
    if (!availDateUtc) return 'UNKNOWN';
    if (availDateUtc >= subtractMonthsUtc(refDateUtc, 1)) return 'M1';
    if (availDateUtc >= subtractMonthsUtc(refDateUtc, 3)) return 'M1_3';
    if (availDateUtc >= subtractMonthsUtc(refDateUtc, 6)) return 'M3_6';
    if (availDateUtc >= subtractMonthsUtc(refDateUtc, 12)) return 'M6_12';
    if (availDateUtc >= subtractMonthsUtc(refDateUtc, 24)) return 'Y1_2';
    return 'Y2_PLUS';
  }

  function computeAnalytics(items, newMonths = 6, refDateMode = 'month', urlString = '') {
    const list = Array.isArray(items) ? items : [];
    const totalCount = list.length;
    const refInfo = getReferenceDateInfo(refDateMode, urlString);
    const newCutoffUtc = subtractMonthsUtc(refInfo.dateUtc, newMonths);

    const parentSet = new Set();
    const brandSet = new Set();
    let totalChildSales = 0;
    let totalParentUnits = 0;
    let knownSalesCount = 0;
    let unbadgedCount = 0;
    let marginWeightedNum = 0;
    let marginWeightedDen = 0;
    const margins = [];
    const prices = [];
    let high60Count = 0;
    let high60Sales = 0;
    let low60Count = 0;
    let low60Sales = 0;

    const marginDefs = [
      ['LT40', '< 40%'],
      ['40_50', '40% – 50%'],
      ['50_55', '50% – 55%'],
      ['55_60', '55% – 60%'],
      ['60_65', '60% – 65%'],
      ['65_70', '65% – 70%'],
      ['GE70', '≥ 70%'],
      ['UNKNOWN', '毛利率未知']
    ];
    const marginMap = new Map(marginDefs.map(([k, l]) => [k, createBucket(k, l)]));

    const matrixRows = [
      { key: 'LT50', label: '< 50%' },
      { key: '50_60', label: '50% – 60%' },
      { key: '60_70', label: '60% – 70%' },
      { key: 'GE70', label: '≥ 70%' },
      { key: 'UNKNOWN', label: '未知' }
    ];
    const matrixCols = [
      { key: 'UNBADGED', label: '无标(--)' },
      { key: '50_299', label: '50–299' },
      { key: '300_999', label: '300–999' },
      { key: '1K_2.9K', label: '1K–2.9K' },
      { key: 'GE3K', label: '≥ 3K' }
    ];
    const matrixCells = {};
    for (const r of matrixRows) {
      matrixCells[r.key] = {};
      for (const c of matrixCols) {
        matrixCells[r.key][c.key] = { count: 0, sales: 0, countShare: 0, salesShare: 0 };
      }
    }

    const newVsOldMap = new Map([
      ['NEW', createBucket('NEW', `新品（近 ${newMonths} 个月 · ≥ ${newCutoffUtc.toISOString().slice(0, 10)}）`)],
      ['OLD', createBucket('OLD', `老品（超过 ${newMonths} 个月）`)],
      ['UNKNOWN', createBucket('UNKNOWN', '上架时间未知')]
    ]);

    const ageCohortDefs = [
      ['M1', '≤ 1 个月'],
      ['M1_3', '1 – 3 个月'],
      ['M3_6', '3 – 6 个月'],
      ['M6_12', '6 – 12 个月'],
      ['Y1_2', '1 – 2 年'],
      ['Y2_PLUS', '2 年以上'],
      ['UNKNOWN', '上架时间未知']
    ];
    const ageCohortMap = new Map(ageCohortDefs.map(([k, l]) => [k, createBucket(k, l)]));

    const fulfillDefs = [
      ['FBA', 'FBA'],
      ['AMZ', 'AMZ 自营配送'],
      ['FBM', 'FBM 自配送'],
      ['UNKNOWN', '配送未知']
    ];
    const fulfillMap = new Map(fulfillDefs.map(([k, l]) => [k, createBucket(k, l)]));

    const sellerDefs = [
      ['AMZ', 'AMZ 自营'],
      ['3P_CN', '第三方 · 中国 (CN)'],
      ['3P_HK', '第三方 · 香港 (HK)'],
      ['3P_US', '第三方 · 美国 (US)'],
      ['3P_OTHER', '第三方 · 其他国家'],
      ['3P_UNKNOWN', '第三方 · 归属地未知'],
      ['UNKNOWN', '卖家信息未知']
    ];
    const sellerMap = new Map(sellerDefs.map(([k, l]) => [k, createBucket(k, l)]));

    const sizeTierMap = new Map(SIZE_TIER_META.map(m => [m.key, createBucket(m.key, m.label, { group: m.group })]));
    const brandMap = new Map();

    for (const item of list) {
      if (item.parent) parentSet.add(item.parent);
      const rawBrand = cleanText(item.brand);
      if (rawBrand) brandSet.add(rawBrand);

      totalChildSales += item.childSales;
      totalParentUnits += item.parentUnits;
      if (item.childSalesKnown) knownSalesCount += 1;
      if (item.childSalesUnbadged) unbadgedCount += 1;

      if (Number.isFinite(item.profitPct)) {
        margins.push(item.profitPct);
        if (item.childSales > 0) {
          marginWeightedNum += item.profitPct * item.childSales;
          marginWeightedDen += item.childSales;
        }
        if (item.profitPct >= 60) {
          high60Count += 1;
          high60Sales += item.childSales;
        } else {
          low60Count += 1;
          low60Sales += item.childSales;
        }
      }
      if (Number.isFinite(item.price) && item.price > 0) prices.push(item.price);

      // 1A. Margin buckets
      addItemToBucket(marginMap.get(getMarginBucketKey(item.profitPct)), item);

      // 1B. Margin x Sales tier 2D matrix
      const mrKey = getMarginMatrixRowKey(item.profitPct);
      const mcKey = getSalesTierKey(item);
      matrixCells[mrKey][mcKey].count += 1;
      matrixCells[mrKey][mcKey].sales += item.childSales;

      // 2. New vs Old & Age cohort
      const dUtc = parseUtcDate(item.availableDate);
      const newKey = !dUtc ? 'UNKNOWN' : (dUtc >= newCutoffUtc ? 'NEW' : 'OLD');
      addItemToBucket(newVsOldMap.get(newKey), item);
      addItemToBucket(ageCohortMap.get(getAgeCohortKey(dUtc, refInfo.dateUtc)), item);

      // 3. Brand contribution
      const brandKey = rawBrand ? rawBrand.toLowerCase() : '__UNKNOWN_BRAND__';
      const brandLabel = rawBrand || '品牌未知';
      if (!brandMap.has(brandKey)) {
        brandMap.set(brandKey, createBucket(brandKey, brandLabel, { _items: [] }));
      }
      const bBucket = brandMap.get(brandKey);
      bBucket._items.push(item);
      addItemToBucket(bBucket, item);

      // 4. Fulfillment
      addItemToBucket(fulfillMap.get(fulfillMap.has(item.fulfillment) ? item.fulfillment : 'UNKNOWN'), item);

      // 5. Seller group
      addItemToBucket(sellerMap.get(sellerMap.has(item.sellerGroupKey) ? item.sellerGroupKey : 'UNKNOWN'), item);

      // 6. Size tier
      addItemToBucket(sizeTierMap.get(sizeTierMap.has(item.sizeTier) ? item.sizeTier : 'UNKNOWN'), item);
    }

    for (const r of matrixRows) {
      for (const c of matrixCols) {
        const cell = matrixCells[r.key][c.key];
        cell.countShare = totalCount > 0 ? (cell.count / totalCount) * 100 : 0;
        cell.salesShare = totalChildSales > 0 ? (cell.sales / totalChildSales) * 100 : 0;
      }
    }

    const marginBuckets = finalizeBuckets([...marginMap.values()], totalCount, totalChildSales);
    const newVsOld = finalizeBuckets([...newVsOldMap.values()], totalCount, totalChildSales);
    const ageCohorts = finalizeBuckets([...ageCohortMap.values()], totalCount, totalChildSales);
    const fulfillment = finalizeBuckets([...fulfillMap.values()], totalCount, totalChildSales);
    const sellerGroups = finalizeBuckets([...sellerMap.values()], totalCount, totalChildSales);
    const sizeTiers = finalizeBuckets([...sizeTierMap.values()], totalCount, totalChildSales);

    const sortedBrands = [...brandMap.values()].sort((a, b) =>
      (b.sales - a.sales) || (b.count - a.count) || a.label.localeCompare(b.label)
    );
    const allBrands = finalizeBuckets(
      sortedBrands.map(({ _items, ...rest }) => rest),
      totalCount,
      totalChildSales
    );
    let brandBuckets;
    if (allBrands.length <= 15) {
      brandBuckets = allBrands;
    } else {
      const top15 = allBrands.slice(0, 15);
      const restBrands = sortedBrands.slice(15);
      const rollup = createBucket('__OTHERS__', `其余 ${restBrands.length} 个品牌汇总`);
      for (const b of restBrands) {
        for (const it of b._items) addItemToBucket(rollup, it);
      }
      finalizeBuckets([rollup], totalCount, totalChildSales);
      brandBuckets = [...top15, rollup];
    }

    const knownBrandsOnly = allBrands.filter(b => b.key !== '__UNKNOWN_BRAND__');
    const sumTopN = (n) => {
      const slice = knownBrandsOnly.slice(0, n);
      const cnt = slice.reduce((s, b) => s + b.count, 0);
      const sal = slice.reduce((s, b) => s + b.sales, 0);
      return {
        count: cnt,
        countShare: totalCount > 0 ? (cnt / totalCount) * 100 : 0,
        sales: sal,
        salesShare: totalChildSales > 0 ? (sal / totalChildSales) * 100 : 0
      };
    };
    const cr3 = sumTopN(3);
    const cr5 = sumTopN(5);
    const cr10 = sumTopN(10);

    const simpleAvgMarginPct = margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : null;
    const weightedMarginPct = marginWeightedDen > 0 ? marginWeightedNum / marginWeightedDen : simpleAvgMarginPct;

    // Aggregate comparisons for summary badges
    const amzSeller = sellerMap.get('AMZ');
    const thirdPartyCount = sellerGroups.filter(b => b.key.startsWith('3P_')).reduce((s, b) => s + b.count, 0);
    const thirdPartySales = sellerGroups.filter(b => b.key.startsWith('3P_')).reduce((s, b) => s + b.sales, 0);
    const cnHkCount = sellerMap.get('3P_CN').count + sellerMap.get('3P_HK').count;
    const cnHkSales = sellerMap.get('3P_CN').sales + sellerMap.get('3P_HK').sales;
    const usCount = sellerMap.get('3P_US').count;
    const usSales = sellerMap.get('3P_US').sales;

    const standardCount = sizeTierMap.get('SS').count + sizeTierMap.get('LS').count;
    const standardSales = sizeTierMap.get('SS').sales + sizeTierMap.get('LS').sales;
    const oversizeCount = sizeTierMap.get('SB').count + sizeTierMap.get('LB').count + sizeTierMap.get('EL').count;
    const oversizeSales = sizeTierMap.get('SB').sales + sizeTierMap.get('LB').sales + sizeTierMap.get('EL').sales;

    const top20 = [...list]
      .sort((a, b) => (b.childSales - a.childSales) || (b.parentUnits - a.parentUnits))
      .slice(0, 20);

    return {
      totals: {
        asinCount: totalCount,
        uniqueParents: parentSet.size,
        uniqueBrands: brandSet.size,
        totalChildSales,
        totalParentUnits,
        knownSalesCount,
        unbadgedCount,
        avgChildSalesAll: totalCount > 0 ? totalChildSales / totalCount : 0,
        avgChildSalesKnown: knownSalesCount > 0 ? totalChildSales / knownSalesCount : 0,
        weightedMarginPct,
        simpleAvgMarginPct,
        medianMarginPct: medianOf(margins),
        medianPrice: medianOf(prices),
        high60: {
          count: high60Count,
          countShare: totalCount > 0 ? (high60Count / totalCount) * 100 : 0,
          sales: high60Sales,
          salesShare: totalChildSales > 0 ? (high60Sales / totalChildSales) * 100 : 0
        },
        low60: {
          count: low60Count,
          countShare: totalCount > 0 ? (low60Count / totalCount) * 100 : 0,
          sales: low60Sales,
          salesShare: totalChildSales > 0 ? (low60Sales / totalChildSales) * 100 : 0
        }
      },
      newMonths,
      refDateLabel: refInfo.label,
      refDateMode: refInfo.mode,
      newCutoffDate: newCutoffUtc.toISOString().slice(0, 10),
      marginBuckets,
      matrix: { rows: matrixRows, cols: matrixCols, cells: matrixCells },
      newVsOld,
      ageCohorts,
      fulfillment,
      brandBuckets,
      allBrands,
      brandSummary: {
        uniqueBrands: brandSet.size,
        top3CountShare: cr3.countShare,
        top3SalesShare: cr3.salesShare,
        top5CountShare: cr5.countShare,
        top5SalesShare: cr5.salesShare,
        top10CountShare: cr10.countShare,
        top10SalesShare: cr10.salesShare
      },
      sellerGroups,
      sellerSummary: {
        amzCount: amzSeller.count,
        amzCountShare: amzSeller.countShare,
        amzSales: amzSeller.sales,
        amzSalesShare: amzSeller.salesShare,
        thirdPartyCount,
        thirdPartyCountShare: totalCount > 0 ? (thirdPartyCount / totalCount) * 100 : 0,
        thirdPartySales,
        thirdPartySalesShare: totalChildSales > 0 ? (thirdPartySales / totalChildSales) * 100 : 0,
        cnHkCount,
        cnHkCountShare: totalCount > 0 ? (cnHkCount / totalCount) * 100 : 0,
        cnHkSales,
        cnHkSalesShare: totalChildSales > 0 ? (cnHkSales / totalChildSales) * 100 : 0,
        usCount,
        usCountShare: totalCount > 0 ? (usCount / totalCount) * 100 : 0,
        usSales,
        usSalesShare: totalChildSales > 0 ? (usSales / totalChildSales) * 100 : 0
      },
      sizeTiers,
      sizeSummary: {
        standardCount,
        standardCountShare: totalCount > 0 ? (standardCount / totalCount) * 100 : 0,
        standardSales,
        standardSalesShare: totalChildSales > 0 ? (standardSales / totalChildSales) * 100 : 0,
        oversizeCount,
        oversizeCountShare: totalCount > 0 ? (oversizeCount / totalCount) * 100 : 0,
        oversizeSales,
        oversizeSalesShare: totalChildSales > 0 ? (oversizeSales / totalChildSales) * 100 : 0
      },
      top20
    };
  }

  // ==================== Runtime State & Session ====================

  let prefs = loadPrefs();
  let panelPos = loadPos();
  let host = null;
  let root = null;
  let runPromise = null;
  let apiSeq = 0;
  let loggedFirstSchema = false;
  let lastApiEvent = null;
  const apiListeners = new Set();
  const LOGS = [];

  const session = {
    status: 'idle', // idle | running | paused | stopping
    pause: false,
    stop: false,
    noticeHiddenByUser: false,
    statusNote: '就绪',
    itemsByAsin: new Map(),
    fetchedPages: [],
    lastPage: 0,
    totalItems: null,
    totalPages: null,
    continueCount: null,
    lockedConfig: null, // { pageSize, sortField, sortDesc }
    sourceUrl: '',
    nodeName: '',
    nodeNameForId: '',
    querySig: null
  };

  function parseRequestPayload(body) {
    if (!body) return null;
    if (typeof body === 'string') {
      const s = body.trim();
      if (!s) return null;
      if (s.startsWith('{') || s.startsWith('[')) {
        try {
          const parsed = JSON.parse(s);
          return parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
          return null;
        }
      }
      if (s.includes('=')) {
        try {
          return Object.fromEntries(new URLSearchParams(s).entries());
        } catch {
          return null;
        }
      }
      return null;
    }
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return Object.fromEntries(body.entries());
    }
    if (typeof body === 'object') {
      const tag = Object.prototype.toString.call(body);
      if (tag === '[object Object]') return body;
    }
    return null;
  }

  function extractLeafNodeIdFromValue(raw) {
    if (raw === null || raw === undefined) return '';
    if (Array.isArray(raw)) {
      if (!raw.length) return '';
      return extractLeafNodeIdFromValue(raw[0]);
    }
    const s = str(raw).trim();
    if (!s || s === '[]') return '';
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) return parsed.length ? extractLeafNodeIdFromValue(parsed[0]) : '';
      } catch { /* fallback below */ }
    }
    const segs = s.split(/[:/]/).map(x => x.trim()).filter(Boolean);
    const last = segs[segs.length - 1] || '';
    if (/^\d+$/.test(last)) return last;
    const m = /(\d+)/.exec(s);
    return m ? m[1] : '';
  }

  function resolveMarketLabelFromAny(raw) {
    const s = cleanText(raw);
    if (!s || s === '__keep__') return { market: '', marketCode: '' };
    const upper = s.toUpperCase();
    const byCode = MARKET_OPTIONS.find(m => m.code && m.code === upper);
    if (byCode) return { market: byCode.value, marketCode: byCode.code };
    const byLabel = MARKET_OPTIONS.find(m => m.value === s || m.label === s);
    if (byLabel && byLabel.value !== '__keep__') return { market: byLabel.value, marketCode: byLabel.code };
    return { market: s, marketCode: /^[A-Z]{2}$/.test(upper) ? upper : '' };
  }

  function readLiveDomQueryHints(doc = (typeof document !== 'undefined' ? document : null)) {
    if (!doc) return { domMarket: '', domMonth: '' };
    const marketInput = doc.querySelector('.el-select.market-select input.el-input__inner');
    const monthInput = doc.querySelector('.el-select.date-select input.el-input__inner');
    return {
      domMarket: cleanText(marketInput?.value),
      domMonth: cleanText(monthInput?.value)
    };
  }

  function extractQuerySignature({ pageUrl = '', apiUrl = '', requestBody = null, domMarket = '', domMonth = '' } = {}) {
    const pageFilters = readCurrentUrlFilters(pageUrl || 'https://www.sellersprite.com');
    const payload = parseRequestPayload(requestBody);
    let apiParams = null;
    try {
      if (apiUrl) apiParams = new URL(apiUrl, pageUrl || 'https://www.sellersprite.com').searchParams;
    } catch { /* ignore */ }

    const bodyMarketRaw = payload ? (payload.market ?? payload.marketplace ?? payload.site ?? '') : '';
    const apiMarketRaw = apiParams ? (apiParams.get('market') || apiParams.get('marketplace') || '') : '';
    const mInfo = resolveMarketLabelFromAny(bodyMarketRaw || apiMarketRaw || pageFilters.marketLabel || domMarket);

    const bodyMonthRaw = payload ? (payload.monthName ?? payload.month ?? payload.date ?? '') : '';
    const apiMonthRaw = apiParams ? (apiParams.get('monthName') || apiParams.get('month') || '') : '';
    const yearMonth = formatYearMonthCompact(bodyMonthRaw)
      || formatYearMonthCompact(apiMonthRaw)
      || formatYearMonthCompact(pageFilters.monthLabel)
      || formatYearMonthCompact(domMonth);

    let nodeId = '';
    const hasExplicitBodyNode = Boolean(
      payload && (
        Object.prototype.hasOwnProperty.call(payload, 'nodeIdPaths') ||
        Object.prototype.hasOwnProperty.call(payload, 'nodeId') ||
        Object.prototype.hasOwnProperty.call(payload, 'browseNodeId')
      )
    );
    if (hasExplicitBodyNode) {
      nodeId = extractLeafNodeIdFromValue(payload.nodeIdPaths ?? payload.nodeId ?? payload.browseNodeId);
    } else if (apiParams && (apiParams.has('nodeIdPaths') || apiParams.has('nodeId') || apiParams.has('browseNodeId'))) {
      nodeId = extractLeafNodeIdFromValue(apiParams.get('nodeIdPaths') ?? apiParams.get('nodeId') ?? apiParams.get('browseNodeId'));
    } else {
      nodeId = pageFilters.leafNodeId || '';
    }

    return {
      market: mInfo.market,
      marketCode: mInfo.marketCode,
      yearMonth,
      nodeId,
      key: `${mInfo.market}|${yearMonth}|${nodeId}`
    };
  }

  function detectQueryChange(prevSig, nextSig) {
    if (!prevSig || !nextSig) return { changed: false, reasons: [], summary: '' };
    const reasons = [];
    const details = [];
    if (prevSig.nodeId !== nextSig.nodeId) {
      reasons.push('节点');
      details.push(`节点 ${prevSig.nodeId || '全部节点'} → ${nextSig.nodeId || '全部节点'}`);
    }
    if (prevSig.yearMonth && nextSig.yearMonth && prevSig.yearMonth !== nextSig.yearMonth) {
      reasons.push('月份');
      details.push(`月份 ${prevSig.yearMonth} → ${nextSig.yearMonth}`);
    }
    if (prevSig.market && nextSig.market && prevSig.market !== nextSig.market) {
      reasons.push('站点');
      details.push(`站点 ${prevSig.market} → ${nextSig.market}`);
    }
    return {
      changed: reasons.length > 0,
      reasons,
      summary: details.join('，')
    };
  }

  function extractNodeNameFromApiJson(json, targetNodeId = '') {
    if (!json || typeof json !== 'object') return '';
    const candidateKeys = [
      'nodeLabelPathZh', 'nodeLabelPathCn', 'cnNodeLabelPath', 'nodeLabelLocale',
      'nodeLabelPath', 'nodePathName', 'nodeNameZh', 'nodeNameCn',
      'categoryNameZh', 'nodeName', 'categoryName', 'departmentName'
    ];
    const collectFromObj = (obj) => {
      if (!obj || typeof obj !== 'object') return [];
      const list = [];
      for (const k of candidateKeys) {
        if (typeof obj[k] === 'string' && obj[k].trim()) {
          const cleaned = cleanNodeChineseName(obj[k], targetNodeId);
          if (cleaned) list.push({ text: cleaned, hasCjk: /[\u4e00-\u9fff]/.test(cleaned) });
        }
      }
      return list;
    };

    const metaCandidates = [
      ...collectFromObj(json?.data),
      ...collectFromObj(json)
    ];
    const cjkMeta = metaCandidates.find(c => c.hasCjk);
    if (cjkMeta) return cjkMeta.text;

    const extracted = extractRowsAndMetaFromJson(json);
    const items = extracted?.rawItems || [];
    const fallbackCandidates = [...metaCandidates];
    const limit = Math.min(items.length, 20);
    for (let i = 0; i < limit; i++) {
      const it = items[i];
      if (!it || typeof it !== 'object') continue;
      const itemCandidates = collectFromObj(it);
      if (!itemCandidates.length) continue;

      if (targetNodeId) {
        const idPath = str(it.nodeIdPath || it.nodeIdPaths || it.nodeId || it.browseNodeId || '');
        const idMatched = idPath === targetNodeId || idPath.endsWith(`:${targetNodeId}`) || idPath.endsWith(`/${targetNodeId}`);
        if (idMatched) {
          const hit = itemCandidates.find(c => c.hasCjk) || itemCandidates[0];
          if (hit) return hit.text;
        }
      }
      fallbackCandidates.push(...itemCandidates);
    }

    const cjkHit = fallbackCandidates.find(c => c.hasCjk);
    return cjkHit ? cjkHit.text : (fallbackCandidates[0]?.text || '');
  }

  function readNodeNameFromDom(doc = (typeof document !== 'undefined' ? document : null), targetNodeId = '') {
    if (!doc) return '';
    const selectors = [
      'div.department [title]',
      'div.department .el-tag',
      'div.department input',
      'div.department .text',
      'div.department .name',
      'div.department span',
      'div.department'
    ];
    for (const sel of selectors) {
      const els = doc.querySelectorAll(sel);
      for (const el of els) {
        const raw = el.getAttribute?.('title') || el.value || el.textContent || '';
        const cleaned = cleanNodeChineseName(raw, targetNodeId);
        if (cleaned) return cleaned;
      }
    }
    return '';
  }

  function resolveMarketInfo(urlString, doc, lockedMarket) {
    const uf = readCurrentUrlFilters(urlString);
    if (uf.marketLabel) {
      const entry = MARKET_OPTIONS.find(m => m.value === uf.marketLabel);
      return { marketName: uf.marketLabel, marketCode: uf.marketCode || entry?.code || 'US' };
    }
    if (doc) {
      const marketInput = doc.querySelector('.el-select.market-select input.el-input__inner');
      const domLabel = cleanText(marketInput?.value);
      if (domLabel) {
        const entry = MARKET_OPTIONS.find(m => m.value === domLabel || m.label === domLabel);
        if (entry && entry.value !== '__keep__') {
          return { marketName: entry.value, marketCode: entry.code || 'US' };
        }
        return { marketName: domLabel, marketCode: 'US' };
      }
    }
    if (lockedMarket && lockedMarket !== '__keep__') {
      const entry = MARKET_OPTIONS.find(m => m.value === lockedMarket);
      return { marketName: lockedMarket, marketCode: entry?.code || 'US' };
    }
    return { marketName: '未知站点', marketCode: 'US' };
  }

  function getCurrentExportContext() {
    const urlString = session.sourceUrl || (typeof location !== 'undefined' ? location.href : '');
    const uf = readCurrentUrlFilters(urlString);
    const doc = typeof document !== 'undefined' ? document : null;
    const marketInfo = resolveMarketInfo(urlString, doc, session.lockedConfig?.market);

    let yearMonth = formatYearMonthCompact(uf.monthLabel);
    if (!yearMonth && doc) {
      const monthInput = doc.querySelector('.el-select.date-select input.el-input__inner');
      yearMonth = formatYearMonthCompact(monthInput?.value);
    }
    if (!yearMonth && session.lockedConfig?.month) {
      yearMonth = formatYearMonthCompact(session.lockedConfig.month);
    }
    if (!yearMonth && session.querySig?.yearMonth) {
      yearMonth = session.querySig.yearMonth;
    }
    if (!yearMonth) yearMonth = '未知年月';

    const rawNodeId = uf.leafNodeId || session.querySig?.nodeId || session.lockedConfig?.nodeId || '';
    const nodeId = /^\d+$/.test(str(rawNodeId).trim()) ? str(rawNodeId).trim() : '';

    let nodeName = '';
    if (session.nodeName && (nodeId ? session.nodeNameForId === nodeId : !session.nodeNameForId)) {
      nodeName = session.nodeName;
    }
    if (!nodeName && doc) {
      nodeName = readNodeNameFromDom(doc, nodeId);
    }

    return {
      market: marketInfo.marketName || '未知站点',
      marketCode: marketInfo.marketCode || 'US',
      yearMonth,
      nodeName: nodeName || '未指定类目',
      nodeId: nodeId || '全部节点'
    };
  }

  function refreshSessionNodeName(json = null, targetNodeId = '') {
    const id = str(targetNodeId).trim();
    if (id && session.nodeNameForId && session.nodeNameForId !== id) {
      session.nodeName = '';
      session.nodeNameForId = '';
    }
    const fromDom = typeof document !== 'undefined' ? readNodeNameFromDom(document, id) : '';
    if (!id) {
      if (fromDom) {
        session.nodeName = fromDom;
        session.nodeNameForId = '';
      } else {
        session.nodeName = '';
        session.nodeNameForId = '';
      }
      return;
    }
    const fromJson = json ? extractNodeNameFromApiJson(json, id) : '';
    const detected = fromJson || fromDom;
    if (detected) {
      session.nodeName = detected;
      session.nodeNameForId = id;
    }
  }

  function getRemainingPages(last = session.lastPage, total = session.totalPages) {
    if (!Number.isFinite(total) || total === null || total <= 0) return null;
    const cur = Math.max(0, Number(last) || 0);
    return Math.max(0, total - cur);
  }

  function clampContinuePages(requested, last = session.lastPage, total = session.totalPages) {
    const rem = getRemainingPages(last, total);
    if (rem === 0) return 0;
    const maxAllowed = rem !== null ? rem : 50;
    const rawNum = Math.floor(Number(requested));
    const safeNum = Number.isFinite(rawNum) && rawNum >= 1 ? rawNum : 1;
    return Math.max(1, Math.min(maxAllowed, safeNum));
  }

  function log(level, message) {
    const ts = new Date().toISOString().slice(11, 19);
    const entry = { ts, level, message: str(message) };
    LOGS.push(entry);
    if (LOGS.length > 2000) LOGS.shift();
    const box = root?.getElementById('ss-logs');
    if (box) {
      const wasBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 32;
      const line = document.createElement('div');
      line.className = level === 'E' ? 'err' : level === 'W' ? 'warn' : 'info';
      line.textContent = `[${ts}] [${level}] ${entry.message}`;
      box.appendChild(line);
      while (box.childNodes.length > MAX_LOGS) box.firstChild.remove();
      if (wasBottom) box.scrollTop = box.scrollHeight;
    }
  }

  // ==================== Standalone Window Guard & Tab Presence ====================

  const TAB_ID = `ss_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let tabChannel = null;
  const pongWaiters = new Set();

  function initTabPresenceChannel() {
    if (tabChannel || typeof BroadcastChannel === 'undefined') return;
    try {
      tabChannel = new BroadcastChannel('ss_cl_tab_presence_v1');
      tabChannel.onmessage = e => {
        const data = e?.data;
        if (!data || data.from === TAB_ID) return;
        if (data.type === 'PING') {
          try { tabChannel.postMessage({ type: 'PONG', from: TAB_ID }); } catch { /* ignore */ }
        } else if (data.type === 'PONG') {
          for (const set of pongWaiters) set.add(data.from);
        }
      };
    } catch { /* ignore */ }
  }

  function isStandaloneWindow(win = (typeof window !== 'undefined' ? window : null)) {
    if (!win) return false;
    try {
      if (typeof win.name === 'string' && win.name.startsWith('ss_cl_standalone_')) return true;
      if (win.menubar && win.menubar.visible === false) return true;
    } catch { /* ignore */ }
    return false;
  }

  async function countOtherSellerSpriteTabs(timeoutMs = 140) {
    initTabPresenceChannel();
    if (!tabChannel) return 0;
    const seen = new Set();
    pongWaiters.add(seen);
    try {
      tabChannel.postMessage({ type: 'PING', from: TAB_ID });
      await sleep(timeoutMs);
    } catch { /* ignore */ }
    finally {
      pongWaiters.delete(seen);
    }
    return seen.size;
  }

  // ==================== Network Interceptor (document-start) ====================

  let passiveSyncTimer = null;

  function resetSessionDataForNewQuery(changeInfo, nextSig, nextUrl = '') {
    if (passiveSyncTimer) {
      clearTimeout(passiveSyncTimer);
      passiveSyncTimer = null;
    }
    const hadData = session.itemsByAsin.size > 0 || session.fetchedPages.length > 0 || session.lastPage > 0;
    session.itemsByAsin.clear();
    session.fetchedPages = [];
    session.lastPage = 0;
    session.totalItems = null;
    session.totalPages = null;
    session.continueCount = null;
    session.lockedConfig = null;
    session.nodeName = '';
    session.nodeNameForId = '';
    if (nextUrl) session.sourceUrl = nextUrl;
    session.querySig = nextSig || null;

    if (hadData) {
      const reasonLabel = changeInfo?.reasons?.length ? changeInfo.reasons.join('/') : '查询条件';
      session.statusNote = `已切换${reasonLabel}，已清空上一轮数据`;
      closeReportModal();
      log('I', `检测到手动查询新${reasonLabel}（${changeInfo?.summary || '条件变更'}），已自动清空上一轮数据`);
      updatePanelUI();
    }
  }

  function syncPassiveFromEvent(ev) {
    if (runPromise || typeof document === 'undefined') return;
    const nextSig = extractQuerySignature({
      pageUrl: location.href,
      apiUrl: ev?.url || '',
      requestBody: ev?.requestBody || null,
      ...readLiveDomQueryHints()
    });
    const queryDiff = session.querySig ? detectQueryChange(session.querySig, nextSig) : { changed: false, reasons: [], summary: '' };
    if (queryDiff.changed) {
      resetSessionDataForNewQuery(queryDiff, nextSig, location.href);
    }

    const extracted = extractRowsAndMetaFromJson(ev?.json);
    if (!extracted) {
      session.querySig = nextSig;
      if (queryDiff.changed) {
        refreshSessionNodeName(ev?.json, nextSig.nodeId);
        updatePanelUI();
      }
      return;
    }

    const apiItems = normalizeApiItems(extracted.rawItems);
    const meta = extracted.meta || {};
    const pageNum = Number(meta.page) || Number(new URL(location.href).searchParams.get('page')) || 1;
    const domControls = findPageControls();
    const curPageSize = (cleanText(domControls.pageSizeInput?.value).match(/\d+/) || [])[0] || prefs.pageSize;

    const applyMerge = () => {
      if (runPromise) return;
      const latestSig = extractQuerySignature({
        pageUrl: location.href,
        apiUrl: ev?.url || '',
        requestBody: ev?.requestBody || null,
        ...readLiveDomQueryHints()
      });
      const latestDiff = session.querySig ? detectQueryChange(session.querySig, latestSig) : { changed: false, reasons: [], summary: '' };
      if (latestDiff.changed) {
        resetSessionDataForNewQuery(latestDiff, latestSig, location.href);
      }

      const domItems = scrapeDomTable(document);
      const merged = mergePageData(apiItems, domItems, pageNum);
      if (!merged.length) {
        session.querySig = latestSig;
        if (latestDiff.changed) {
          refreshSessionNodeName(ev?.json, latestSig.nodeId);
          updatePanelUI();
        }
        return;
      }

      const curUrlBase = (() => {
        try {
          const u = new URL(location.href);
          u.searchParams.delete('page');
          return u.href;
        } catch { return location.href; }
      })();
      const prevUrlBase = (() => {
        try {
          const u = new URL(session.sourceUrl || '');
          u.searchParams.delete('page');
          return u.href;
        } catch { return ''; }
      })();

      if (latestDiff.changed || pageNum === 1 || !session.lockedConfig || (prevUrlBase && prevUrlBase !== curUrlBase)) {
        session.itemsByAsin.clear();
        session.fetchedPages = [];
        session.totalItems = null;
        session.totalPages = null;
        if (latestDiff.changed || (prevUrlBase && prevUrlBase !== curUrlBase)) {
          session.lockedConfig = null;
          session.nodeName = '';
          session.nodeNameForId = '';
        }
      }

      for (const it of merged) session.itemsByAsin.set(it.asin, it);
      if (!session.fetchedPages.includes(pageNum)) session.fetchedPages.push(pageNum);
      session.lastPage = Math.max(session.lastPage || 0, pageNum);
      if (pageNum === 1) session.lastPage = 1;
      session.sourceUrl = location.href;
      session.querySig = latestSig;

      const domTotal = readTotalInfoFromDom(Number(curPageSize) || prefs.pageSize);
      if (meta.total) {
        session.totalItems = meta.total;
        session.totalPages = meta.pages || Math.max(1, Math.ceil(meta.total / (Number(curPageSize) || prefs.pageSize)));
      } else if (domTotal.totalItems) {
        session.totalItems = domTotal.totalItems;
        session.totalPages = domTotal.totalPages;
      }

      const uf = readCurrentUrlFilters(location.href);
      session.lockedConfig = session.lockedConfig || {
        market: uf.marketLabel || '__keep__',
        month: uf.monthLabel || '__keep__',
        nodeId: latestSig.nodeId || uf.leafNodeId || '',
        pageSize: Number(curPageSize) || prefs.pageSize,
        sortField: cleanText(domControls.sortFieldInput?.value) || prefs.sortField,
        sortDesc: cleanText(domControls.sortDirInput?.value) !== '升序'
      };
      session.continueCount = clampContinuePages(session.continueCount ?? prefs.pageCount);
      refreshSessionNodeName(ev?.json, latestSig.nodeId || uf.leafNodeId);
      session.statusNote = `已自动监听第 ${pageNum} 页 (${session.itemsByAsin.size} ASIN)`;
      log('I', `被动监听：捕获第 ${pageNum} 页 ${merged.length} 条（累计 ${session.itemsByAsin.size} ASIN）`);
      updatePanelUI();
    };

    if (passiveSyncTimer) clearTimeout(passiveSyncTimer);
    passiveSyncTimer = setTimeout(applyMerge, 380);
  }

  function passiveBootstrapFromDom() {
    if (runPromise || session.itemsByAsin.size > 0 || typeof document === 'undefined') return;
    const domItems = scrapeDomTable(document);
    if (!domItems.length) return;
    const controls = findPageControls();
    const pageNum = controls.activePage || 1;
    const pageSizeNum = Number((cleanText(controls.pageSizeInput?.value).match(/\d+/) || [])[0]) || prefs.pageSize;
    for (const it of domItems) {
      it.page = pageNum;
      session.itemsByAsin.set(it.asin, it);
    }
    session.fetchedPages = [pageNum];
    session.lastPage = pageNum;
    session.sourceUrl = location.href;
    session.querySig = extractQuerySignature({ pageUrl: location.href, ...readLiveDomQueryHints() });
    const domTotal = readTotalInfoFromDom(pageSizeNum);
    session.totalItems = domTotal.totalItems;
    session.totalPages = domTotal.totalPages;
    const uf = readCurrentUrlFilters(location.href);
    session.lockedConfig = {
      market: uf.marketLabel || '__keep__',
      month: uf.monthLabel || '__keep__',
      nodeId: uf.leafNodeId || '',
      pageSize: pageSizeNum,
      sortField: cleanText(controls.sortFieldInput?.value) || prefs.sortField,
      sortDesc: cleanText(controls.sortDirInput?.value) !== '升序'
    };
    session.continueCount = clampContinuePages(prefs.pageCount);
    refreshSessionNodeName(null, uf.leafNodeId);
    session.statusNote = `已监听当前第 ${pageNum} 页 (${session.itemsByAsin.size} ASIN)`;
    log('I', `页面就绪即监听：已同步当前页 ${domItems.length} 条数据，可直接点「查看分析弹窗」`);
    updatePanelUI();
  }

  function handleInterceptedJson(url, method, status, json, requestBody = null) {
    apiSeq += 1;
    const event = { seq: apiSeq, url, method, status, json, requestBody, at: Date.now() };
    lastApiEvent = event;

    if (status === 401 || status === 403 || status === 429 || status >= 500) {
      log('E', `接口返回 HTTP ${status}，已暂停/终止保护账号`);
    } else if (json && typeof json === 'object') {
      const code = str(json.code ?? json.status ?? '').toLowerCase();
      const msg = cleanText(json.message || json.msg || '');
      if (
        (code && !['0', '200', 'ok', 'success', 'true'].includes(code) && !extractRowsAndMetaFromJson(json)) ||
        /登录|验证|captcha|滑块|频繁|限制|exceed/i.test(msg)
      ) {
        log('E', `接口异常提示（code=${code || '-'}）：${msg || '疑似验证/限流'}`);
      } else {
        if (!loggedFirstSchema) {
          const extracted = extractRowsAndMetaFromJson(json);
          if (extracted) {
            loggedFirstSchema = true;
            const firstKeys = extracted.rawItems[0] ? Object.keys(extracted.rawItems[0]).slice(0, 12).join(',') : '(empty)';
            log('I', `已监听到 ${method} ${new URL(url, location.href).pathname}｜${extracted.rawItems.length}条｜样本字段: ${firstKeys}`);
          }
        }
        if (!runPromise && status >= 200 && status < 300) {
          syncPassiveFromEvent(event);
        }
      }
    }

    for (const fn of [...apiListeners]) {
      try { fn(event); } catch { /* ignore */ }
    }
  }

  function onManualApiRequestStart(apiUrl, requestBody) {
    if (runPromise || !session.querySig || session.itemsByAsin.size === 0 || typeof location === 'undefined') return;
    const reqSig = extractQuerySignature({
      pageUrl: location.href,
      apiUrl,
      requestBody,
      ...readLiveDomQueryHints()
    });
    const diff = detectQueryChange(session.querySig, reqSig);
    if (diff.changed) {
      resetSessionDataForNewQuery(diff, reqSig, location.href);
    }
  }

  function installNetworkHooks() {
    if (typeof window === 'undefined' || window.__SS_CL_HOOKED__) return;
    window.__SS_CL_HOOKED__ = true;

    const nativeFetch = window.fetch;
    if (typeof nativeFetch === 'function') {
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input?.url || '');
        const method = (init?.method || input?.method || 'GET').toUpperCase();
        const reqBody = init?.body ?? null;
        let parsed = null;
        let matched = false;
        try {
          parsed = new URL(url, location.href);
          matched = API_PATH_MATCH.test(parsed.pathname);
          if (matched) onManualApiRequestStart(parsed.href, reqBody);
        } catch { /* ignore */ }
        const p = nativeFetch.apply(this, arguments);
        if (matched && parsed) {
          p.then(resp => {
            resp.clone().json()
              .then(json => handleInterceptedJson(parsed.href, method, resp.status, json, reqBody))
              .catch(() => handleInterceptedJson(parsed.href, method, resp.status, null, reqBody));
          }).catch(() => {});
        }
        return p;
      };
    }

    if (typeof XMLHttpRequest !== 'undefined') {
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        try {
          const parsed = new URL(url, location.href);
          this.__ssClMeta = { method: str(method || 'GET').toUpperCase(), url: parsed.href, match: API_PATH_MATCH.test(parsed.pathname) };
        } catch {
          this.__ssClMeta = null;
        }
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function (body) {
        if (this.__ssClMeta?.match) {
          const reqBody = body ?? null;
          this.__ssClMeta.body = reqBody;
          try { onManualApiRequestStart(this.__ssClMeta.url, reqBody); } catch { /* ignore */ }
          this.addEventListener('load', () => {
            let json = null;
            try {
              if (this.responseType === '' || this.responseType === 'text') json = JSON.parse(this.responseText);
              else if (this.responseType === 'json') json = this.response;
            } catch { /* ignore */ }
            handleInterceptedJson(this.__ssClMeta.url, this.__ssClMeta.method, this.status, json, this.__ssClMeta.body);
          });
        }
        return origSend.apply(this, arguments);
      };
    }
  }

  function installUrlChangeWatcher() {
    if (typeof window === 'undefined' || window.__SS_CL_URL_WATCHED__) return;
    window.__SS_CL_URL_WATCHED__ = true;

    const checkUrlQueryChange = () => {
      if (runPromise || !session.querySig || session.itemsByAsin.size === 0 || typeof location === 'undefined') return;
      const nextSig = extractQuerySignature({ pageUrl: location.href, ...readLiveDomQueryHints() });
      const diff = detectQueryChange(session.querySig, nextSig);
      if (diff.changed) {
        resetSessionDataForNewQuery(diff, nextSig, location.href);
      }
    };

    if (typeof history !== 'undefined') {
      for (const methodName of ['pushState', 'replaceState']) {
        const orig = history[methodName];
        if (typeof orig === 'function') {
          history[methodName] = function () {
            const ret = orig.apply(this, arguments);
            setTimeout(checkUrlQueryChange, 0);
            return ret;
          };
        }
      }
    }
    window.addEventListener('popstate', () => setTimeout(checkUrlQueryChange, 0));
    window.addEventListener('hashchange', () => setTimeout(checkUrlQueryChange, 0));
  }

  function waitForApiAfter(minSeq, timeoutMs = 12000) {
    if (lastApiEvent && lastApiEvent.seq > minSeq) return Promise.resolve(lastApiEvent);
    return new Promise(resolve => {
      let timer = null;
      const onEvent = ev => {
        if (ev.seq > minSeq) {
          cleanup();
          resolve(ev);
        }
      };
      const cleanup = () => {
        apiListeners.delete(onEvent);
        if (timer) clearTimeout(timer);
      };
      apiListeners.add(onEvent);
      timer = setTimeout(() => {
        cleanup();
        resolve(null);
      }, timeoutMs);
    });
  }

  // ==================== Page Guard & Control Automation ====================

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  }

  function checkPageBlocked() {
    if (typeof location !== 'undefined' && /\/login/i.test(location.pathname)) {
      throw new BlockedError('页面已跳转至登录页，请重新登录后再试');
    }
    const selectors = [
      '.geetest_panel', '.geetest_popup_box', '.nc_wrapper', '.nc-container',
      'iframe[src*="captcha"]', 'iframe[src*="geetest"]', '.captcha-modal'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (isVisible(el)) {
        throw new BlockedError('检测到验证码/人机验证弹窗：脚本已立即停止，请手动完成验证后点击「继续翻页」');
      }
    }
  }

  function checkApiEventError(ev) {
    if (!ev) return;
    if (ev.status === 401 || ev.status === 403 || ev.status === 429 || ev.status >= 500) {
      throw new BlockedError(`接口返回 HTTP ${ev.status}，已自动停止，请稍后或手动检查登录/验证状态`);
    }
    const json = ev.json;
    if (json && typeof json === 'object') {
      const code = str(json.code ?? json.status ?? '').toLowerCase();
      const msg = cleanText(json.message || json.msg || '');
      if (
        (code && !['0', '200', 'ok', 'success', 'true'].includes(code) && !extractRowsAndMetaFromJson(json)) ||
        /登录|验证|captcha|滑块|频繁|限制|exceed/i.test(msg)
      ) {
        throw new BlockedError(`接口提示异常（${msg || `code=${code}`}），已自动停止`);
      }
    }
  }

  async function waitGate() {
    while (session.pause && !session.stop) {
      if (session.status !== 'paused') {
        session.status = 'paused';
        session.statusNote = '已暂停';
        updatePanelUI();
      }
      await sleep(250);
    }
    if (session.stop) throw new StopError();
    if (session.status !== 'running') {
      session.status = 'running';
      updatePanelUI();
    }
  }

  async function interruptibleWait(ms, notePrefix = '等待') {
    const endAt = Date.now() + Math.max(0, ms);
    let pausedAt = null;
    while (true) {
      if (session.pause) {
        if (pausedAt === null) pausedAt = Date.now();
        await waitGate();
      }
      if (pausedAt !== null) {
        // Exclude paused duration from remaining countdown
        const pausedMs = Date.now() - pausedAt;
        pausedAt = null;
        return interruptibleWait(Math.max(0, endAt - Date.now() + pausedMs), notePrefix);
      }
      await waitGate();
      const left = Math.max(0, endAt - Date.now());
      if (left <= 0) break;
      session.statusNote = `${notePrefix} ${(left / 1000).toFixed(1)}s`;
      updatePanelUI();
      await sleep(Math.min(250, left));
    }
    await waitGate();
  }

  async function waitForDomSettled(prevFirstAsin = null, timeoutMs = 14000) {
    const start = Date.now();
    let seenLoading = false;
    while (Date.now() - start < timeoutMs) {
      await waitGate();
      checkPageBlocked();
      const masks = Array.from(document.querySelectorAll('.el-loading-mask')).filter(isVisible);
      if (masks.length > 0) seenLoading = true;
      const domRows = scrapeDomTable(document);
      const firstAsin = domRows[0]?.asin || '';
      if (masks.length === 0 && domRows.length > 0) {
        if (prevFirstAsin === null || firstAsin !== prevFirstAsin || seenLoading || Date.now() - start > 1200) {
          await sleep(320);
          return;
        }
      }
      await sleep(200);
    }
  }

  function findButtonByExactText(text, nearEl = null) {
    const scope = nearEl ? (nearEl.closest('.el-form, .filter-wrap, .search-box, .sort-box, div') || document) : document;
    const btns = Array.from(scope.querySelectorAll('button')).filter(el => isVisible(el) && cleanText(el.textContent) === text);
    if (btns.length) return btns[0];
    if (nearEl) {
      return Array.from(document.querySelectorAll('button')).find(el => isVisible(el) && cleanText(el.textContent) === text) || null;
    }
    return null;
  }

  function findSearchButton() {
    const candidates = Array.from(document.querySelectorAll('button, .el-button, [role="button"], a'))
      .filter(el => isVisible(el) && !el.disabled && !el.classList.contains('is-disabled'));
    const isPrimaryBtn = el => el.tagName === 'BUTTON' || el.classList.contains('el-button');
    const exactPrimary = candidates.find(el => isPrimaryBtn(el) && cleanText(el.textContent) === '立即查询');
    if (exactPrimary) return exactPrimary;
    const exactAny = candidates.find(el => cleanText(el.textContent) === '立即查询');
    if (exactAny) return exactAny;
    const partialPrimary = candidates.find(el => {
      if (!isPrimaryBtn(el)) return false;
      const txt = cleanText(el.textContent);
      return txt.includes('立即查询') && txt.length <= 12;
    });
    return partialPrimary || null;
  }

  async function clickSearchButtonAndWait(required = false) {
    const startWait = Date.now();
    let searchBtn = null;
    while (Date.now() - startWait < 2000) {
      const modalMasks = Array.from(document.querySelectorAll('.v-modal')).filter(isVisible);
      const btn = findSearchButton();
      if (btn && modalMasks.length === 0) {
        searchBtn = btn;
        break;
      }
      await sleep(100);
    }
    if (!searchBtn) {
      if (required) {
        throw new Error('未找到「立即查询」按钮，无法提交查询');
      }
      log('W', '未找到可用的「立即查询」按钮');
      return null;
    }

    log('I', '点击「立即查询」获取第 1 页...');
    const prevAsin = scrapeDomTable(document)[0]?.asin || '';
    const beforeSeq = apiSeq;
    searchBtn.click();
    const ev = await waitForApiAfter(beforeSeq, 12000);
    checkApiEventError(ev);
    if (ev && (ev.total === 0 || (Array.isArray(ev.items) && ev.items.length === 0))) {
      await sleep(300);
    } else {
      await waitForDomSettled(prevAsin, 12000);
    }
    return ev;
  }

  async function ensureListView() {
    if (document.querySelector('.el-table__body-wrapper tbody tr')) return;
    const listBtn = findButtonByExactText('列表');
    if (listBtn) {
      log('I', '当前非列表视图，自动切换至「列表」视图...');
      listBtn.click();
      const start = Date.now();
      while (Date.now() - start < 5000) {
        if (document.querySelector('.el-table__body-wrapper tbody tr')) {
          await sleep(300);
          return;
        }
        await sleep(150);
      }
    }
    if (!document.querySelector('.el-table__body-wrapper tbody tr')) {
      throw new Error('未检测到列表数据表格，请确认页面已加载搜索结果');
    }
  }

  function findPageControls() {
    const pageSizeInput = document.querySelector('.el-pagination__sizes input.el-input__inner');
    const allSelectInputs = Array.from(document.querySelectorAll('.el-select input.el-input__inner')).filter(isVisible);

    const sortFieldInput = allSelectInputs.find(inp => KNOWN_PAGE_SORTS.has(cleanText(inp.value))) || null;
    let sortDirInput = allSelectInputs.find(inp => ['降序', '升序'].includes(cleanText(inp.value))) || null;
    if (!sortDirInput && sortFieldInput) {
      const idx = allSelectInputs.indexOf(sortFieldInput);
      if (idx >= 0 && allSelectInputs[idx + 1]) sortDirInput = allSelectInputs[idx + 1];
    }

    const sortConfirmBtn = findButtonByExactText('确定', sortFieldInput || sortDirInput);
    const searchBtn = findSearchButton();
    const pager = document.querySelector('.el-pagination');
    const nextBtn = pager?.querySelector('button.btn-next') || null;
    const activePageEl = pager?.querySelector('ul.el-pager li.active') || null;
    const activePage = Number(cleanText(activePageEl?.textContent)) || 1;
    const totalNumText = cleanText(pager?.querySelector('.all-page-num')?.textContent || '');
    const tm = /(\d[\d,]*)/.exec(totalNumText);
    const totalItems = tm ? Number(tm[1].replace(/,/g, '')) : null;

    return {
      pageSizeInput,
      sortFieldInput,
      sortDirInput,
      sortConfirmBtn,
      searchBtn,
      pager,
      nextBtn,
      activePage,
      totalItems
    };
  }

  async function selectElDropdownOption(inputEl, targetText) {
    if (!inputEl) return false;
    const current = cleanText(inputEl.value);
    if (current === targetText) return false;

    const trigger = inputEl.closest('.el-select') || inputEl;
    trigger.click();

    const start = Date.now();
    let clicked = false;
    while (Date.now() - start < 2500) {
      const poppers = Array.from(document.querySelectorAll('.el-select-dropdown.el-popper')).filter(isVisible);
      for (const popper of poppers) {
        const items = Array.from(popper.querySelectorAll('li.el-select-dropdown__item'));
        const match = items.find(li => cleanText(li.textContent) === targetText);
        if (match) {
          match.click();
          clicked = true;
          break;
        }
      }
      if (clicked) break;
      await sleep(100);
    }

    if (!clicked) {
      document.body.click();
      throw new Error(`未在下拉菜单中找到选项「${targetText}」`);
    }
    await sleep(250);
    return true;
  }

  function readTotalInfoFromDom(pageSize) {
    const controls = findPageControls();
    const totalItems = controls.totalItems;
    const totalPages = totalItems ? Math.max(1, Math.ceil(totalItems / pageSize)) : null;
    return { activePage: controls.activePage, totalItems, totalPages };
  }

  async function captureCurrentPage(apiEvent, expectedPageNum) {
    const domItems = scrapeDomTable(document);
    let apiItems = [];
    let meta = null;

    if (apiEvent?.json) {
      const extracted = extractRowsAndMetaFromJson(apiEvent.json);
      if (extracted) {
        apiItems = normalizeApiItems(extracted.rawItems);
        meta = extracted.meta;
      }
    }

    const merged = mergePageData(apiItems, domItems, expectedPageNum);
    let newCount = 0;
    for (const item of merged) {
      if (!session.itemsByAsin.has(item.asin)) newCount += 1;
      session.itemsByAsin.set(item.asin, item);
    }

    if (!session.fetchedPages.includes(expectedPageNum)) {
      session.fetchedPages.push(expectedPageNum);
    }
    session.lastPage = expectedPageNum;

    const domTotal = readTotalInfoFromDom(session.lockedConfig?.pageSize || prefs.pageSize);
    if (meta?.total) {
      session.totalItems = meta.total;
      session.totalPages = meta.pages || Math.max(1, Math.ceil(meta.total / (session.lockedConfig?.pageSize || prefs.pageSize)));
    } else if (domTotal.totalItems) {
      session.totalItems = domTotal.totalItems;
      session.totalPages = domTotal.totalPages;
    }

    const uf = readCurrentUrlFilters(location.href);
    session.querySig = extractQuerySignature({
      pageUrl: location.href,
      apiUrl: apiEvent?.url || '',
      requestBody: apiEvent?.requestBody || null,
      ...readLiveDomQueryHints()
    });
    refreshSessionNodeName(apiEvent?.json, session.querySig.nodeId || uf.leafNodeId || session.lockedConfig?.nodeId || '');

    log(
      'I',
      `第 ${expectedPageNum} 页完成：本页 ${merged.length} 条（新增 ${newCount} 条，数据源=${apiItems.length ? 'API+DOM' : 'DOM'}），累计去重 ${session.itemsByAsin.size} ASIN`
    );
    updatePanelUI();
  }

  async function goToPageAndCapture(targetPageNum, locked) {
    await waitGate();
    checkPageBlocked();

    const controls = findPageControls();
    const prevFirstAsin = scrapeDomTable(document)[0]?.asin || '';
    const beforeSeq = apiSeq;

    if (controls.activePage === targetPageNum) {
      await captureCurrentPage(null, targetPageNum);
      return true;
    }

    let triggerEl = null;
    if (targetPageNum === controls.activePage + 1 && controls.nextBtn && !controls.nextBtn.disabled && !controls.nextBtn.classList.contains('disabled')) {
      triggerEl = controls.nextBtn;
    } else if (controls.pager) {
      const li = Array.from(controls.pager.querySelectorAll('ul.el-pager li.number'))
        .find(el => Number(cleanText(el.textContent)) === targetPageNum);
      if (li) triggerEl = li;
    }

    if (!triggerEl) {
      log('W', `无法定位第 ${targetPageNum} 页翻页按钮（可能已到末页）`);
      return false;
    }

    session.statusNote = `翻页至第 ${targetPageNum} 页...`;
    updatePanelUI();

    triggerEl.click();
    const ev = await waitForApiAfter(beforeSeq, 14000);
    checkApiEventError(ev);
    await waitForDomSettled(prevFirstAsin, 14000);
    checkPageBlocked();

    await captureCurrentPage(ev, targetPageNum);
    return true;
  }

  async function runPagedLoop(startPage, endPage, locked) {
    for (let p = startPage; p <= endPage; p++) {
      await waitGate();
      const delaySec = prefs.delayMin + Math.random() * Math.max(0, prefs.delayMax - prefs.delayMin);
      await interruptibleWait(Math.round(delaySec * 1000), `页间等待(${p}/${endPage})`);

      const ok = await goToPageAndCapture(p, locked);
      if (!ok) break;
    }
  }

  function setNativeInputValue(inputEl, val, dispatchChange = false) {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc?.set) desc.set.call(inputEl, val);
    else inputEl.value = val;
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    if (dispatchChange) {
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  async function waitBrieflyForOptionalReload(beforeSeq, prevAsin, probeMs = 450) {
    const startProbe = Date.now();
    let seenActivity = false;
    while (Date.now() - startProbe < probeMs) {
      await waitGate();
      checkPageBlocked();
      const masks = Array.from(document.querySelectorAll('.el-loading-mask')).filter(isVisible);
      if (apiSeq > beforeSeq || masks.length > 0) {
        seenActivity = true;
        break;
      }
      await sleep(90);
    }
    if (!seenActivity) return null;
    const ev = await waitForApiAfter(beforeSeq, 6000);
    checkApiEventError(ev);
    await waitForDomSettled(prevAsin, 6000);
    return ev;
  }

  async function applyMarketplace(targetLabel) {
    if (!targetLabel || targetLabel === '__keep__') return false;
    const marketInput = document.querySelector('.el-select.market-select input.el-input__inner');
    if (!marketInput) {
      log('W', '未找到页面站点选择框，跳过站点切换');
      return false;
    }
    if (cleanText(marketInput.value) === targetLabel) return false;

    log('I', `切换站点 -> ${targetLabel}`);
    const prevAsin = scrapeDomTable(document)[0]?.asin || '';
    const beforeSeq = apiSeq;
    await selectElDropdownOption(marketInput, targetLabel);
    await waitBrieflyForOptionalReload(beforeSeq, prevAsin, 450);
    return true;
  }

  async function applyMonth(targetLabel) {
    if (!targetLabel || targetLabel === '__keep__') return false;
    const monthInput = document.querySelector('.el-select.date-select input.el-input__inner');
    if (!monthInput) {
      log('W', '未找到页面月份选择框，跳过月份切换');
      return false;
    }
    if (cleanText(monthInput.value) === targetLabel) return false;

    log('I', `切换月份 -> ${targetLabel}`);
    const prevAsin = scrapeDomTable(document)[0]?.asin || '';
    const beforeSeq = apiSeq;
    await selectElDropdownOption(monthInput, targetLabel);
    await waitBrieflyForOptionalReload(beforeSeq, prevAsin, 450);
    return true;
  }

  async function applyCategoryByNodeId(nodeId, forceReapply = false) {
    if (!nodeId) return false;
    const curLeaf = readCurrentUrlFilters(location.href).leafNodeId;
    const confirmedActiveInSession = Boolean(session.querySig && session.querySig.nodeId === nodeId);
    if (curLeaf === nodeId && confirmedActiveInSession && !forceReapply) {
      log('I', `当前已选中节点 ID ${nodeId}，跳过重选类目`);
      return false;
    }

    const trigger = document.querySelector('div.department');
    if (!trigger) {
      throw new Error('未找到「选择类目」按钮，无法自动填写节点 ID');
    }

    log('I', `打开「选择类目」弹窗查询纯数字节点 ID：${nodeId}`);
    trigger.click();

    const startOpen = Date.now();
    let dialog = null;
    let searchInp = null;
    while (Date.now() - startOpen < 3500) {
      const dialogs = Array.from(document.querySelectorAll('.el-dialog')).filter(isVisible);
      for (const d of dialogs) {
        const inp = d.querySelector('input.el-input__inner[placeholder*="Node ID"], input.el-input__inner[placeholder*="类目"]');
        if (inp) {
          dialog = d;
          searchInp = inp;
          break;
        }
      }
      if (dialog && searchInp) break;
      await sleep(100);
    }

    if (!dialog || !searchInp) {
      throw new Error('未能打开「选择类目」弹窗或未找到 Node ID 输入框');
    }

    // Clear existing selected nodes if any
    const existingNodes = dialog.querySelectorAll('ul.choose-node-list li');
    if (existingNodes.length > 0) {
      const clearBtn = Array.from(dialog.querySelectorAll('button')).find(b => isVisible(b) && cleanText(b.textContent) === '清空');
      if (clearBtn) {
        clearBtn.click();
        await sleep(180);
      }
    }

    if (typeof searchInp.focus === 'function') searchInp.focus();
    setNativeInputValue(searchInp, nodeId, false);
    await sleep(120);

    const getVisibleTreeNodes = () => Array.from(dialog.querySelectorAll('.el-tree[role="tree"] .el-tree-node[role="treeitem"]')).filter(isVisible);
    const getTreeSignature = (nodes) => nodes.map(n => cleanText(n.textContent)).join('||');
    const prevTreeSig = getTreeSignature(getVisibleTreeNodes());

    // Trigger Enter once; only fall back to clicking search icon if Enter produces no loading/result change
    searchInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    searchInp.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));

    const startSearch = Date.now();
    let firstTreeItem = null;
    let seenLoading = false;
    let fallbackClicked = false;
    while (Date.now() - startSearch < 8000) {
      const dialogMasks = Array.from(dialog.querySelectorAll('.el-loading-mask')).filter(isVisible);
      if (dialogMasks.length > 0) seenLoading = true;
      const nodes = getVisibleTreeNodes();
      const curTreeSig = getTreeSignature(nodes);
      const elapsed = Date.now() - startSearch;

      if (!fallbackClicked && !seenLoading && elapsed >= 1200 && (nodes.length === 0 || curTreeSig === prevTreeSig)) {
        const searchIcon = dialog.querySelector('i.el-input__icon.el-icon-search');
        if (searchIcon) {
          fallbackClicked = true;
          searchIcon.click();
        }
      }

      if (dialogMasks.length === 0 && nodes.length > 0 && (seenLoading || curTreeSig !== prevTreeSig || elapsed >= 600)) {
        await sleep(180);
        const settledNodes = getVisibleTreeNodes();
        if (settledNodes.length > 0) {
          firstTreeItem = settledNodes[0];
          break;
        }
      }
      await sleep(150);
    }

    if (!firstTreeItem) {
      const cancelBtn = Array.from(dialog.querySelectorAll('.el-dialog__footer button')).find(b => cleanText(b.textContent) === '取消');
      if (cancelBtn) cancelBtn.click();
      throw new Error(`未查找到节点 ID「${nodeId}」，请检查站点、月份与节点 ID 是否有效`);
    }

    const cbWrap = firstTreeItem.querySelector('.el-tree-node__content label.el-checkbox');
    const cbInner = cbWrap?.querySelector('span.el-checkbox__inner');
    if (!cbWrap || !cbInner) {
      throw new Error(`找到节点「${nodeId}」但无法选中复选框`);
    }
    const isCheckboxApplied = () =>
      cbWrap.classList.contains('is-checked') || dialog.querySelectorAll('ul.choose-node-list li').length > 0;
    if (!isCheckboxApplied()) {
      cbInner.click();
      const startCheck = Date.now();
      while (Date.now() - startCheck < 1200) {
        if (isCheckboxApplied()) break;
        await sleep(100);
      }
      if (!isCheckboxApplied()) {
        cbWrap.click();
        await sleep(300);
      }
      if (!isCheckboxApplied()) {
        throw new Error(`找到节点「${nodeId}」但勾选未生效，请重试`);
      }
    }

    const chosenNodeEls = dialog.querySelectorAll('ul.choose-node-list li');
    const chosenNodeRaw = chosenNodeEls.length ? chosenNodeEls[chosenNodeEls.length - 1].textContent : '';
    const treeNodeLabelEl = firstTreeItem.querySelector('.el-tree-node__label, .node-name, .el-tree-node__content');
    const selectedNodeName = cleanNodeChineseName(chosenNodeRaw, nodeId)
      || cleanNodeChineseName(treeNodeLabelEl?.textContent || '', nodeId);

    const confirmBtn = Array.from(dialog.querySelectorAll('.el-dialog__footer button')).find(b => isVisible(b) && cleanText(b.textContent) === '确认选择');
    if (!confirmBtn) {
      throw new Error('未找到类目弹窗「确认选择」按钮');
    }
    confirmBtn.click();

    const startClose = Date.now();
    while (Date.now() - startClose < 2500) {
      if (!isVisible(dialog)) break;
      await sleep(100);
    }
    const startMaskWait = Date.now();
    while (Date.now() - startMaskWait < 1500) {
      const modalMasks = Array.from(document.querySelectorAll('.v-modal')).filter(isVisible);
      if (modalMasks.length === 0) break;
      await sleep(100);
    }
    await sleep(220);
    if (selectedNodeName) {
      session.nodeName = selectedNodeName;
      session.nodeNameForId = nodeId;
    } else {
      refreshSessionNodeName(null, nodeId);
    }
    log('I', `已完成节点 ID ${nodeId}${session.nodeName ? `（${session.nodeName}）` : ''} 类目确认`);
    return true;
  }

  function verifyActiveNodeFilter(expectedNodeId, apiEvent = null) {
    const target = str(expectedNodeId).trim();
    if (!target) return { ok: true, reason: '' };
    const urlLeaf = typeof location !== 'undefined' ? readCurrentUrlFilters(location.href).leafNodeId : '';
    const apiSig = apiEvent
      ? extractQuerySignature({
        pageUrl: typeof location !== 'undefined' ? location.href : '',
        apiUrl: apiEvent.url || '',
        requestBody: apiEvent.requestBody ?? null
      })
      : null;

    if (apiSig) {
      if (apiSig.nodeId !== target) {
        return { ok: false, reason: `实际请求节点为「${apiSig.nodeId || '全部类目'}」` };
      }
      return { ok: true, reason: '' };
    }
    if (urlLeaf !== target) {
      return { ok: false, reason: `页面 URL 节点为「${urlLeaf || '全部类目'}」` };
    }
    return { ok: true, reason: '' };
  }

  async function startCapture(bypassWindowCheck = false) {
    if (runPromise) return;
    readConfigFromPanel();

    const nodeCheck = validateNodeId(root ? root.getElementById('cfg-node-id').value : prefs.nodeId);
    if (!nodeCheck.ok) {
      showNodeIdError(nodeCheck.error);
      log('E', nodeCheck.error);
      return;
    }
    showNodeIdError('');

    if (!bypassWindowCheck && !isStandaloneWindow()) {
      await openWindowGuardDialog();
      return;
    }

    session.stop = false;
    session.pause = false;
    session.noticeHiddenByUser = false;
    session.status = 'running';
    session.statusNote = '准备设置筛选器...';
    session.itemsByAsin.clear();
    session.fetchedPages = [];
    session.lastPage = 0;
    session.totalItems = null;
    session.totalPages = null;
    session.continueCount = prefs.pageCount;
    session.sourceUrl = location.href;
    session.lockedConfig = {
      market: prefs.market,
      month: prefs.month,
      nodeId: prefs.nodeId,
      pageSize: prefs.pageSize,
      sortField: prefs.sortField,
      sortDesc: prefs.sortDesc
    };
    session.nodeName = '';
    session.nodeNameForId = '';
    session.querySig = null;
    updatePanelUI();

    runPromise = (async () => {
      try {
        checkPageBlocked();

        const locked = session.lockedConfig;
        let lastEvent = null;
        let triggeredReload = false;
        let filterChanged = false;

        // 1. Apply 站点 & 月份 & 节点 ID
        const changedMarket = await applyMarketplace(locked.market);
        const changedMonth = await applyMonth(locked.month);
        const changedNode = await applyCategoryByNodeId(locked.nodeId, changedMarket || changedMonth);
        filterChanged = changedMarket || changedMonth || changedNode;

        const triggeredPage1Seq = apiSeq;

        // 2. 先点击「立即查询」提交当前筛选条件，避免无结果/初始页状态下提前报错
        const hasTableRows = Boolean(document.querySelector('.el-table__body-wrapper tbody tr'));
        if (filterChanged || !hasTableRows) {
          const ev = await clickSearchButtonAndWait(true);
          if (ev) lastEvent = ev;
          triggeredReload = true;
          if (ev && (ev.total === 0 || (Array.isArray(ev.items) && ev.items.length === 0))) {
            session.sourceUrl = location.href;
            session.totalItems = 0;
            session.totalPages = 0;
            session.statusNote = '完成：当前筛选条件下无匹配产品（0 条）';
            log('I', '当前筛选条件下无匹配产品（0 条）');
            return;
          }
        }

        // 2.5 强校验指定节点 ID 是否确实生效；若失效则自动重试一次，仍失败则中止以防误抓全站
        if (locked.nodeId) {
          let nodeVerify = verifyActiveNodeFilter(locked.nodeId, lastEvent);
          if (!nodeVerify.ok) {
            log('W', `节点 ID「${locked.nodeId}」校验未通过（${nodeVerify.reason}），自动重试选择并查询一次...`);
            await applyCategoryByNodeId(locked.nodeId, true);
            const retryEv = await clickSearchButtonAndWait(true);
            if (retryEv) lastEvent = retryEv;
            triggeredReload = true;
            if (retryEv && (retryEv.total === 0 || (Array.isArray(retryEv.items) && retryEv.items.length === 0))) {
              session.sourceUrl = location.href;
              session.totalItems = 0;
              session.totalPages = 0;
              session.statusNote = '完成：当前筛选条件下无匹配产品（0 条）';
              log('I', '当前筛选条件下无匹配产品（0 条）');
              return;
            }
            nodeVerify = verifyActiveNodeFilter(locked.nodeId, lastEvent);
            if (!nodeVerify.ok) {
              throw new Error(`节点 ID「${locked.nodeId}」未生效（${nodeVerify.reason}），已中止抓取以免误抓全站数据`);
            }
          }
        }

        // 3. 确保处于列表视图并定位分页/排序控件
        await ensureListView();

        const controls = findPageControls();

        // 4. Apply pageSize
        if (controls.pageSizeInput) {
          const sizeLabel = `${locked.pageSize}条/页`;
          if (cleanText(controls.pageSizeInput.value) !== sizeLabel) {
            log('I', `设置分页器 -> ${sizeLabel}`);
            const prevAsin = scrapeDomTable(document)[0]?.asin || '';
            const beforeSeq = apiSeq;
            await selectElDropdownOption(controls.pageSizeInput, sizeLabel);
            const ev = await waitForApiAfter(beforeSeq, 12000);
            checkApiEventError(ev);
            if (ev) lastEvent = ev;
            await waitForDomSettled(prevAsin, 12000);
            triggeredReload = true;
          }
        }

        // 5. Apply sort field + direction + confirm
        if (locked.sortField !== '__keep__') {
          const curControls = findPageControls();
          const dirLabel = locked.sortDesc ? '降序' : '升序';
          const needSortChange =
            (curControls.sortFieldInput && cleanText(curControls.sortFieldInput.value) !== locked.sortField) ||
            (curControls.sortDirInput && cleanText(curControls.sortDirInput.value) !== dirLabel);

          if (needSortChange) {
            log('I', `设置排序 -> ${locked.sortField} (${dirLabel})`);
            if (curControls.sortFieldInput) await selectElDropdownOption(curControls.sortFieldInput, locked.sortField);
            if (curControls.sortDirInput) await selectElDropdownOption(curControls.sortDirInput, dirLabel);

            const prevAsin = scrapeDomTable(document)[0]?.asin || '';
            const beforeSeq = apiSeq;
            if (curControls.sortConfirmBtn) {
              curControls.sortConfirmBtn.click();
              const ev = await waitForApiAfter(beforeSeq, 12000);
              checkApiEventError(ev);
              if (ev) lastEvent = ev;
              await waitForDomSettled(prevAsin, 12000);
              triggeredReload = true;
            }
          }
        }

        // 6. 兜底触发「立即查询」：若尚未触发第 1 页重新加载或当前不在第 1 页
        const afterControls = findPageControls();
        if (!triggeredReload || afterControls.activePage !== 1 || apiSeq === triggeredPage1Seq) {
          const ev = await clickSearchButtonAndWait(false);
          if (ev) lastEvent = ev;
        }

        session.sourceUrl = location.href;

        // Handle edge case where 立即查询 left us on page > 1
        const postSearch = findPageControls();
        if (postSearch.activePage !== 1 && postSearch.pager) {
          const page1Li = Array.from(postSearch.pager.querySelectorAll('ul.el-pager li.number'))
            .find(el => cleanText(el.textContent) === '1');
          if (page1Li) {
            const beforeSeq = apiSeq;
            const prevAsin = scrapeDomTable(document)[0]?.asin || '';
            page1Li.click();
            const ev = await waitForApiAfter(beforeSeq, 10000);
            checkApiEventError(ev);
            if (ev) lastEvent = ev;
            await waitForDomSettled(prevAsin, 10000);
          }
        }

        // 7. 开始采集第 1 页前再次确认指定节点仍处于激活状态（防止分页/排序切换意外重置类目）
        if (locked.nodeId) {
          const preCaptureVerify = verifyActiveNodeFilter(locked.nodeId, lastEvent);
          if (!preCaptureVerify.ok) {
            throw new Error(`节点 ID「${locked.nodeId}」在采集前失效（${preCaptureVerify.reason}），已中止抓取以免误抓全站数据`);
          }
        }

        await captureCurrentPage(lastEvent, 1);

        const maxPages = session.totalPages ? Math.min(prefs.pageCount, session.totalPages) : prefs.pageCount;
        if (maxPages >= 2) {
          await runPagedLoop(2, maxPages, locked);
        }

        session.statusNote = `完成 ${session.lastPage} 页 (${session.itemsByAsin.size} ASIN)`;
        log('I', `抓取完成：共 ${session.fetchedPages.length} 页，去重 ${session.itemsByAsin.size} 个 ASIN`);
      } catch (err) {
        if (err instanceof StopError) {
          session.statusNote = `已停止 (${session.itemsByAsin.size} ASIN)`;
          log('W', err.message);
        } else if (err instanceof BlockedError) {
          session.statusNote = '受阻：请手动处理验证/登录';
          log('E', err.message);
          alert(err.message);
        } else {
          session.statusNote = `异常：${err.message}`;
          log('E', `抓取异常：${err.message}`);
        }
      } finally {
        session.status = 'idle';
        session.pause = false;
        session.stop = false;
        session.continueCount = clampContinuePages(session.continueCount ?? prefs.pageCount);
        runPromise = null;
        updatePanelUI();
        if (session.itemsByAsin.size > 0) openReportModal();
      }
    })();

    return runPromise;
  }

  async function continueCapture(customPages) {
    if (runPromise) return;
    if (!session.lockedConfig || session.lastPage <= 0) {
      log('W', '请先点击「开始抓取」完成首轮抓取');
      return;
    }
    readConfigFromPanel();

    const pagesToFetch = clampContinuePages(customPages ?? session.continueCount ?? prefs.pageCount);
    if (pagesToFetch <= 0) {
      log('W', `已抓至末页（第 ${session.lastPage} / ${session.totalPages} 页），没有更多页可抓`);
      updatePanelUI();
      return;
    }
    session.continueCount = pagesToFetch;

    const startPage = session.lastPage + 1;
    const maxPages = session.totalPages ? Math.min(session.lastPage + pagesToFetch, session.totalPages) : (session.lastPage + pagesToFetch);
    if (session.totalPages && startPage > session.totalPages) {
      log('W', `已抓至末页（第 ${session.lastPage} / ${session.totalPages} 页），没有更多页可抓`);
      return;
    }

    session.stop = false;
    session.pause = false;
    session.noticeHiddenByUser = false;
    session.status = 'running';
    session.statusNote = `准备续抓第 ${startPage}–${maxPages} 页...`;
    updatePanelUI();

    runPromise = (async () => {
      try {
        checkPageBlocked();
        await ensureListView();
        log('I', `同设置继续翻页：第 ${startPage} 页 ～ 第 ${maxPages} 页（共 ${pagesToFetch} 页｜分页=${session.lockedConfig.pageSize}，排序=${session.lockedConfig.sortField}）`);
        await runPagedLoop(startPage, maxPages, session.lockedConfig);
        session.statusNote = `续抓完成至第 ${session.lastPage} 页 (${session.itemsByAsin.size} ASIN)`;
        log('I', `继续翻页完成：累计 ${session.fetchedPages.length} 页，去重 ${session.itemsByAsin.size} 个 ASIN`);
      } catch (err) {
        if (err instanceof StopError) {
          session.statusNote = `已停止 (${session.itemsByAsin.size} ASIN)`;
          log('W', err.message);
        } else if (err instanceof BlockedError) {
          session.statusNote = '受阻：请手动处理验证/登录';
          log('E', err.message);
          alert(err.message);
        } else {
          session.statusNote = `异常：${err.message}`;
          log('E', `继续翻页异常：${err.message}`);
        }
      } finally {
        session.status = 'idle';
        session.pause = false;
        session.stop = false;
        session.continueCount = clampContinuePages(session.continueCount ?? prefs.pageCount);
        runPromise = null;
        updatePanelUI();
        if (session.itemsByAsin.size > 0) openReportModal();
      }
    })();

    return runPromise;
  }

  function togglePause() {
    if (!runPromise) return;
    session.pause = !session.pause;
    session.status = session.pause ? 'paused' : 'running';
    session.statusNote = session.pause ? '已暂停' : '恢复运行...';
    log('I', session.pause ? '已暂停，等待恢复或停止' : '继续运行');
    updatePanelUI();
  }

  function stopCapture() {
    if (!runPromise) return;
    session.stop = true;
    session.pause = false;
    session.status = 'stopping';
    session.statusNote = '正在停止...';
    log('W', '收到停止指令，将在当前等待结束时停止并保留已抓取数据');
    updatePanelUI();
  }

  function clearSession() {
    if (runPromise) return;
    session.itemsByAsin.clear();
    session.fetchedPages = [];
    session.lastPage = 0;
    session.totalItems = null;
    session.totalPages = null;
    session.continueCount = null;
    session.lockedConfig = null;
    session.nodeName = '';
    session.nodeNameForId = '';
    session.querySig = null;
    session.statusNote = '已清空数据';
    closeReportModal();
    log('I', '已清空缓存抓取结果');
    updatePanelUI();
  }

  // ==================== Exports (CSV / JSON / HTML / Markdown) ====================

  const ASIN_EXPORT_HEADERS = [
    '抓取页码', 'ASIN', '父ASIN', '品牌', '标题', '变体属性(SKU)', 'A+', '含视频', '徽章', '主图链接', '高清图链接',
    '大类BSR', '大类名称', 'BSR近7天变化', 'BSR近7天变化率(%)', '小类BSR', '小类名称',
    '子体销量', '是否无标(--)', '子体销售额($)',
    '父体销量', '父体销量环比增长率(%)', '父体销量同比增长率(%)', '父体销售额($)', '父体销售额增长率(%)', '均价($)', '变体数',
    '售价($)', 'Prime专享价($)', '优惠券', 'Q&A数', '评分数', '月新增评分数', '评分', '留评率(%)', '首个评论日期',
    'FBA费用($)', '毛利率(%)', '上架时间', '上架天数', '卖家数',
    '配送方式', '买家运费($)', 'BuyBox卖家', '卖家ID', '卖家分组', '卖家归属国', '卖家企业名称', '卖家地址', '卖家评分', '卖家好评率(%)', '卖家评分数', '卖家商品数', 'LQS',
    '商品重量', '商品重量(公制)', '商品尺寸', '商品尺寸(公制)', '包装重量', '包装重量(公制)', '包装尺寸', '包装尺寸(公制)', '包装体积重', '包装尺寸分段',
    '节点ID路径', '英文类目路径', '中文类目路径', '产品参数概览', '数据来源'
  ];

  function formatAsinExportRecord(x) {
    return {
      抓取页码: x.page ?? '',
      ASIN: x.asin || '',
      父ASIN: x.parent || '',
      品牌: x.brand || '',
      标题: x.title || '',
      '变体属性(SKU)': x.sku || '',
      'A+': x.hasAPlus === true ? '是' : x.hasAPlus === false ? '否' : '',
      含视频: x.hasVideo === true ? '是' : x.hasVideo === false ? '否' : '',
      徽章: x.badges || '',
      主图链接: x.imageUrl || '',
      高清图链接: x.bigImageUrl || '',
      大类BSR: x.bsrRank ?? null,
      大类名称: x.bsrCategory || '',
      BSR近7天变化: x.bsrRankCv ?? null,
      'BSR近7天变化率(%)': x.bsrRankCr ?? null,
      小类BSR: x.subBsrRank ?? null,
      小类名称: x.subBsrCategory || '',
      子体销量: x.childSalesUnbadged ? null : (x.childSales ?? 0),
      '是否无标(--)': x.childSalesUnbadged ? '是' : '否',
      '子体销售额($)': x.childRevenue ?? null,
      父体销量: x.parentUnitsKnown ? x.parentUnits : null,
      '父体销量环比增长率(%)': x.parentSalesGrowth ?? null,
      '父体销量同比增长率(%)': x.parentSalesGrowthYoy ?? null,
      '父体销售额($)': x.parentRevenue ?? null,
      '父体销售额增长率(%)': x.parentAmountGrowth ?? null,
      '均价($)': x.averagePrice ?? null,
      变体数: x.variations ?? null,
      '售价($)': x.price ?? null,
      'Prime专享价($)': x.primeExclusivePrice ?? null,
      优惠券: x.coupon || '',
      'Q&A数': x.qaCount ?? null,
      评分数: x.reviews ?? null,
      月新增评分数: x.monthlyReviews ?? null,
      评分: x.rating ?? null,
      '留评率(%)': x.reviewRate ?? null,
      首个评论日期: x.firstReviewDate || '',
      'FBA费用($)': x.fbaFee ?? null,
      '毛利率(%)': x.profitPct ?? null,
      上架时间: x.availableDate || '',
      上架天数: x.availableDays ?? null,
      卖家数: x.sellerCount ?? null,
      配送方式: x.fulfillment || '',
      '买家运费($)': x.shippingFee ?? null,
      BuyBox卖家: x.buyboxSeller || '',
      卖家ID: x.sellerId || '',
      卖家分组: x.sellerGroupLabel || '',
      卖家归属国: x.sellerNation || '',
      卖家企业名称: x.sellerBusinessName || '',
      卖家地址: x.sellerBusinessAddress || '',
      卖家评分: x.sellerRating ?? null,
      '卖家好评率(%)': x.sellerPositiveRate ?? null,
      卖家评分数: x.sellerReviewCount ?? null,
      卖家商品数: x.sellerProductCount ?? null,
      LQS: x.lqs ?? null,
      商品重量: x.itemWeight || '',
      '商品重量(公制)': x.itemWeightMetric || '',
      商品尺寸: x.itemDimensions || '',
      '商品尺寸(公制)': x.itemDimensionsMetric || '',
      包装重量: x.pkgWeight || '',
      '包装重量(公制)': x.pkgWeightMetric || '',
      包装尺寸: x.pkgDimensions || '',
      '包装尺寸(公制)': x.pkgDimensionsMetric || '',
      包装体积重: x.pkgVolumeWeight ?? null,
      包装尺寸分段: sizeTierLabel(x.sizeTier),
      节点ID路径: x.nodeIdPath || '',
      英文类目路径: x.categoryPathEn || '',
      中文类目路径: x.categoryPathZh || '',
      产品参数概览: x.overviews || '',
      数据来源: x.source || ''
    };
  }

  function buildAsinCsvContent(items) {
    const list = items || [];
    const parentMonths = new Set();
    const childMonths = new Set();
    for (const x of list) {
      if (x.parentSalesTrend && typeof x.parentSalesTrend === 'object') {
        for (const m of Object.keys(x.parentSalesTrend)) parentMonths.add(m);
      }
      if (x.childSalesTrend && typeof x.childSalesTrend === 'object') {
        for (const m of Object.keys(x.childSalesTrend)) childMonths.add(m);
      }
    }
    const sortedParentMonths = [...parentMonths].sort();
    const sortedChildMonths = [...childMonths].sort();
    const headers = [
      ...ASIN_EXPORT_HEADERS,
      ...sortedParentMonths.map(m => `父体销量_${m}`),
      ...sortedChildMonths.map(m => `子体销量_${m}`)
    ];
    const rows = list.map(x => {
      const rec = formatAsinExportRecord(x);
      const baseCells = ASIN_EXPORT_HEADERS.map(h => (rec[h] === null || rec[h] === undefined ? '' : rec[h]));
      const pTrendCells = sortedParentMonths.map(m => (x.parentSalesTrend && x.parentSalesTrend[m] !== undefined ? x.parentSalesTrend[m] : ''));
      const cTrendCells = sortedChildMonths.map(m => (x.childSalesTrend && x.childSalesTrend[m] !== undefined ? x.childSalesTrend[m] : ''));
      return [...baseCells, ...pTrendCells, ...cTrendCells];
    });
    return '\uFEFF' + [
      headers.map(csvSafeCell).join(','),
      ...rows.map(r => r.map(csvSafeCell).join(','))
    ].join('\r\n');
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCSV() {
    const items = [...session.itemsByAsin.values()];
    if (!items.length) return;
    const ctx = getCurrentExportContext();
    const filename = buildExportFilename(ctx, '全部ASIN明细', 'csv', items.length);
    const csv = buildAsinCsvContent(items);
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
    log('I', `已导出 CSV（${items.length} 条）：${filename}`);
  }

  function exportJSON() {
    const items = [...session.itemsByAsin.values()];
    if (!items.length) return;
    const ctx = getCurrentExportContext();
    const filename = buildExportFilename(ctx, '多维分析数据', 'json', items.length);
    const analytics = computeAnalytics(items, prefs.newMonths, prefs.refDateMode, session.sourceUrl || location.href);
    const payload = {
      scriptVersion: VERSION,
      exportedAt: new Date().toISOString(),
      exportContext: ctx,
      sourceUrl: session.sourceUrl || location.href,
      lockedConfig: session.lockedConfig,
      fetchedPages: session.fetchedPages,
      analytics,
      items
    };
    saveBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }), filename);
    log('I', `已导出 JSON（${items.length} 条）：${filename}`);
  }

  function safeJsonForScript(obj) {
    return JSON.stringify(obj)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function initStandaloneReportApp() {
    const data = REPORT_DATA;
    const allItems = Array.isArray(data.items) ? data.items : [];
    const ctx = data.exportContext || {};
    const amazonDomain = getMarketDomain(ctx.marketCode || 'US');

    let activeNewMonths = [1, 3, 6, 12].includes(Number(data.newMonths)) ? Number(data.newMonths) : 6;
    let activeRefMode = data.refDateMode === 'today' ? 'today' : 'month';
    let asinMode = 'all'; // 'all' | 'top20'
    let asinColMode = 'core'; // 'core' | 'full'
    let asinQuery = '';
    let asinFulfill = 'ALL';
    let asinSizeTier = 'ALL';
    let asinNewFilter = 'ALL'; // 'ALL' | 'NEW' | 'OLD'
    let asinSort = 'sales_desc';
    let asinPageSize = 50; // number | 'all'
    let asinPage = 1;
    let toastTimer = null;

    function showToast(msg) {
      const el = document.getElementById('rep-toast');
      if (!el) return;
      el.textContent = msg;
      el.hidden = false;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
    }

    function saveReportBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function copyText(txt) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(txt);
          return true;
        }
      } catch { /* fallback below */ }
      try {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    }

    function exportAllAsinCsv() {
      if (!allItems.length) return;
      const filename = buildExportFilename(ctx, '全部ASIN明细', 'csv', allItems.length);
      const csv = buildAsinCsvContent(allItems);
      saveReportBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
      showToast(`已导出全部 ${allItems.length} 条 ASIN CSV：${filename}`);
    }

    function exportAllAsinJson() {
      if (!allItems.length) return;
      const filename = buildExportFilename(ctx, '全部ASIN数据', 'json', allItems.length);
      const payload = {
        scriptVersion: data.scriptVersion,
        exportedAt: new Date().toISOString(),
        exportContext: ctx,
        sourceUrl: data.sourceUrl,
        totalCount: allItems.length,
        items: allItems.map(x => ({
          ...formatAsinExportRecord(x),
          父体月度销量趋势: x.parentSalesTrend || {},
          子体月度销量趋势: x.childSalesTrend || {},
          rawApi: x.rawApi ?? null
        }))
      };
      saveReportBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }), filename);
      showToast(`已导出全部 ${allItems.length} 条格式化 ASIN JSON：${filename}`);
    }

    function exportFilteredAsinCsv(filteredList) {
      if (!filteredList.length) return;
      const filename = buildExportFilename(ctx, '筛选ASIN明细', 'csv', filteredList.length);
      const csv = buildAsinCsvContent(filteredList);
      saveReportBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
      showToast(`已导出当前筛选 ${filteredList.length} 条 ASIN CSV：${filename}`);
    }

    function exportFullAnalyticsJson() {
      const a = computeAnalytics(allItems, activeNewMonths, activeRefMode, data.sourceUrl || '');
      const filename = buildExportFilename(ctx, '多维分析数据', 'json', allItems.length);
      const payload = {
        scriptVersion: data.scriptVersion,
        exportedAt: new Date().toISOString(),
        exportContext: ctx,
        sourceUrl: data.sourceUrl,
        lockedConfig: data.lockedConfig,
        fetchedPages: data.fetchedPages,
        analytics: a,
        items: allItems
      };
      saveReportBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }), filename);
      showToast(`已导出多维分析 JSON：${filename}`);
    }

    function getFilteredSortedAsins(a) {
      let list;
      if (asinMode === 'top20') {
        list = [...a.top20];
      } else {
        const refInfo = getReferenceDateInfo(activeRefMode, data.sourceUrl || '');
        const newCutoffUtc = subtractMonthsUtc(refInfo.dateUtc, activeNewMonths);
        const q = asinQuery.trim().toLowerCase();

        list = allItems.filter(x => {
          if (asinFulfill !== 'ALL' && x.fulfillment !== asinFulfill) return false;
          if (asinSizeTier !== 'ALL' && x.sizeTier !== asinSizeTier) return false;
          if (asinNewFilter !== 'ALL') {
            const dUtc = parseUtcDate(x.availableDate);
            const isNew = Boolean(dUtc && dUtc >= newCutoffUtc);
            if (asinNewFilter === 'NEW' && !isNew) return false;
            if (asinNewFilter === 'OLD' && (!dUtc || isNew)) return false;
          }
          if (q) {
            const hay = `${x.asin} ${x.parent} ${x.brand} ${x.title} ${x.buyboxSeller}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        if (asinSort === 'sales_desc') {
          list.sort((x, y) => (y.childSales - x.childSales) || (y.parentUnits - x.parentUnits));
        } else if (asinSort === 'parent_desc') {
          list.sort((x, y) => (y.parentUnits - x.parentUnits) || (y.childSales - x.childSales));
        } else if (asinSort === 'bsr_asc') {
          list.sort((x, y) => (Number.isFinite(x.bsrRank) ? x.bsrRank : 1e12) - (Number.isFinite(y.bsrRank) ? y.bsrRank : 1e12));
        } else if (asinSort === 'reviews_desc') {
          list.sort((x, y) => (Number.isFinite(y.reviews) ? y.reviews : -1) - (Number.isFinite(x.reviews) ? x.reviews : -1));
        } else if (asinSort === 'rating_desc') {
          list.sort((x, y) => (Number.isFinite(y.rating) ? y.rating : -1) - (Number.isFinite(x.rating) ? x.rating : -1));
        } else if (asinSort === 'lqs_desc') {
          list.sort((x, y) => (Number.isFinite(y.lqs) ? y.lqs : -1) - (Number.isFinite(x.lqs) ? x.lqs : -1));
        } else if (asinSort === 'price_desc') {
          list.sort((x, y) => (Number.isFinite(y.price) ? y.price : -1) - (Number.isFinite(x.price) ? x.price : -1));
        } else if (asinSort === 'price_asc') {
          list.sort((x, y) => (Number.isFinite(x.price) ? x.price : 1e12) - (Number.isFinite(y.price) ? y.price : 1e12));
        } else if (asinSort === 'margin_desc') {
          list.sort((x, y) => (Number.isFinite(y.profitPct) ? y.profitPct : -1e9) - (Number.isFinite(x.profitPct) ? x.profitPct : -1e9));
        } else if (asinSort === 'date_desc') {
          list.sort((x, y) => str(y.availableDate).localeCompare(str(x.availableDate)));
        }
      }
      return list;
    }

    function renderAsinSection(a) {
      const container = document.getElementById('rep-asin-section');
      if (!container) return;
      const filtered = getFilteredSortedAsins(a);
      const totalMatched = filtered.length;
      const effSize = asinMode === 'top20' ? 20 : (asinPageSize === 'all' ? Math.max(1, totalMatched) : Number(asinPageSize) || 50);
      const totalPages = Math.max(1, Math.ceil(totalMatched / effSize));
      if (asinPage > totalPages) asinPage = totalPages;
      if (asinPage < 1) asinPage = 1;
      const startIdx = (asinPage - 1) * effSize;
      const visible = filtered.slice(startIdx, startIdx + effSize);
      const isFiltered = asinMode === 'all' && totalMatched !== allItems.length;
      const isFullCol = asinColMode === 'full';
      const fmtIntOpt = v => (Number.isFinite(v) ? fmtInt(v) : '--');
      const fmtRateOpt = v => (Number.isFinite(v) ? Number(v).toFixed(1) : '--');

      container.innerHTML = `
        <div class="sec-head">
          <div>
            <h3>7. ASIN 明细与全量数据导出</h3>
            <span class="sec-note">共抓取 ${fmtInt(allItems.length)} 个去重 ASIN｜当前显示 ${visible.length} 条（匹配 ${fmtInt(totalMatched)} 条）｜导出含全部 ${ASIN_EXPORT_HEADERS.length} 个基础字段 + 独立月度销量趋势列</span>
          </div>
          <div class="asin-export-bar">
            <button id="rep-asin-export-csv" class="primary" type="button">导出全部 ASIN (CSV · ${allItems.length}条)</button>
            <button id="rep-asin-export-json" class="accent" type="button">导出全部 ASIN (JSON · ${allItems.length}条)</button>
            ${isFiltered ? `<button id="rep-asin-export-filtered-csv" type="button">导出当前筛选 (CSV · ${totalMatched}条)</button>` : ''}
          </div>
        </div>
        <div class="asin-toolbar">
          <div class="pill-group" id="rep-asin-mode-pills">
            <button type="button" data-mode="all" class="${asinMode === 'all' ? 'active' : ''}">全部 ASIN (${allItems.length})</button>
            <button type="button" data-mode="top20" class="${asinMode === 'top20' ? 'active' : ''}">Top 20 热销</button>
          </div>
          <div class="pill-group" id="rep-asin-col-pills">
            <button type="button" data-col="core" class="${!isFullCol ? 'active' : ''}">精简列</button>
            <button type="button" data-col="full" class="${isFullCol ? 'active' : ''}">完整列 (全部字段)</button>
          </div>
          <input id="rep-asin-search" type="search" placeholder="搜索 ASIN / 父ASIN / 品牌 / 标题 / BuyBox卖家..." value="${escHtml(asinQuery)}" ${asinMode === 'top20' ? 'disabled' : ''}>
          <select id="rep-asin-fulfill" ${asinMode === 'top20' ? 'disabled' : ''}>
            <option value="ALL">全部配送</option>
            <option value="FBA">FBA</option>
            <option value="AMZ">AMZ 自营</option>
            <option value="FBM">FBM 自配送</option>
            <option value="UNKNOWN">配送未知</option>
          </select>
          <select id="rep-asin-sizetier" ${asinMode === 'top20' ? 'disabled' : ''}>
            <option value="ALL">全部包装尺寸</option>
            <option value="SS">小号标准尺寸</option>
            <option value="LS">大号标准尺寸</option>
            <option value="SB">小号大件</option>
            <option value="LB">大号大件</option>
            <option value="EL">超大件</option>
            <option value="UNKNOWN">尺寸未知</option>
          </select>
          <select id="rep-asin-newfilter" ${asinMode === 'top20' ? 'disabled' : ''}>
            <option value="ALL">全部新品/老品</option>
            <option value="NEW">仅新品 (近${activeNewMonths}月)</option>
            <option value="OLD">仅老品</option>
          </select>
          <select id="rep-asin-sort" ${asinMode === 'top20' ? 'disabled' : ''}>
            <option value="sales_desc">子体销量降序</option>
            <option value="order_asc">默认抓取顺序</option>
            <option value="parent_desc">父体销量降序</option>
            <option value="bsr_asc">大类BSR升序</option>
            <option value="reviews_desc">评分数降序</option>
            <option value="rating_desc">评分降序</option>
            <option value="lqs_desc">LQS降序</option>
            <option value="price_desc">售价降序</option>
            <option value="price_asc">售价升序</option>
            <option value="margin_desc">毛利率降序</option>
            <option value="date_desc">上架时间最新</option>
          </select>
          <select id="rep-asin-pagesize" ${asinMode === 'top20' ? 'disabled' : ''}>
            <option value="50">50 条/页</option>
            <option value="100">100 条/页</option>
            <option value="200">200 条/页</option>
            <option value="all">全部显示</option>
          </select>
        </div>
        <div class="table-wrap">
          <table class="dist-table top-table">
            <thead>
              <tr>
                <th>#</th>
                <th>页</th>
                <th>ASIN</th>
                <th>父ASIN</th>
                <th>品牌 / 标题</th>
                ${isFullCol ? '<th>A+ / 含视频 / 徽章</th><th class="num">大类BSR</th><th>大类名称</th><th class="num">BSR7日变化</th><th class="num">小类BSR</th>' : ''}
                <th class="num">子体销量</th>
                ${isFullCol ? '<th class="num">子体销售额</th>' : ''}
                <th class="num">父体销量</th>
                ${isFullCol ? '<th class="num">父体环比</th><th class="num">父体同比</th><th class="num">父体销售额</th><th class="num">变体数</th>' : ''}
                <th class="num">售价</th>
                ${isFullCol ? '<th class="num">Q&A</th><th class="num">评分数</th><th class="num">月新增</th><th class="num">评分</th><th class="num">留评率</th>' : ''}
                <th class="num">FBA费</th>
                <th class="num">毛利率</th>
                <th>上架时间</th>
                ${isFullCol ? '<th class="num">卖家数</th>' : ''}
                <th>配送 / 卖家</th>
                ${isFullCol ? '<th>卖家企业</th><th class="num">买家运费</th><th class="num">LQS</th><th>商品重量</th><th>商品尺寸</th><th>包装重量</th>' : ''}
                <th>包装尺寸分段</th>
                <th>包装尺寸</th>
                ${isFullCol ? '<th>英文类目路径</th><th>中文类目路径</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${visible.length ? visible.map((x, idx) => `
                <tr>
                  <td>${startIdx + idx + 1}</td>
                  <td>${escHtml(x.page ?? '--')}</td>
                  <td><a class="asin-link" href="https://${escHtml(amazonDomain)}/dp/${escHtml(x.asin)}" target="_blank" rel="noopener">${escHtml(x.asin)}</a></td>
                  <td class="mono-cell">${escHtml(x.parent || '--')}</td>
                  <td class="title-cell" title="${escHtml(x.title)}"><span class="brand-tag">${escHtml(x.brand || '-')}</span> ${escHtml(x.title)}</td>
                  ${isFullCol ? `
                    <td>${x.hasAPlus ? '<span class="brand-tag">A+</span>' : ''}${x.hasVideo ? '<span class="brand-tag">视频</span>' : ''}${escHtml(x.badges || (!x.hasAPlus && !x.hasVideo ? '--' : ''))}</td>
                    <td class="num">${fmtIntOpt(x.bsrRank)}</td>
                    <td>${escHtml(x.bsrCategory || '--')}</td>
                    <td class="num">${fmtIntOpt(x.bsrRankCv)}</td>
                    <td class="num" title="${escHtml(x.subBsrCategory || '')}">${fmtIntOpt(x.subBsrRank)}</td>
                  ` : ''}
                  <td class="num strong-num">${x.childSalesUnbadged ? '--' : fmtInt(x.childSales)}</td>
                  ${isFullCol ? `<td class="num">${fmtMoney(x.childRevenue)}</td>` : ''}
                  <td class="num">${x.parentUnitsKnown ? fmtInt(x.parentUnits) : '--'}</td>
                  ${isFullCol ? `
                    <td class="num">${fmtPct(x.parentSalesGrowth, 1)}</td>
                    <td class="num">${fmtPct(x.parentSalesGrowthYoy, 1)}</td>
                    <td class="num">${fmtMoney(x.parentRevenue)}</td>
                    <td class="num">${fmtIntOpt(x.variations)}</td>
                  ` : ''}
                  <td class="num">${fmtMoney(x.price)}</td>
                  ${isFullCol ? `
                    <td class="num">${fmtIntOpt(x.qaCount)}</td>
                    <td class="num">${fmtIntOpt(x.reviews)}</td>
                    <td class="num">${fmtIntOpt(x.monthlyReviews)}</td>
                    <td class="num">${fmtRateOpt(x.rating)}</td>
                    <td class="num">${fmtPct(x.reviewRate, 1)}</td>
                  ` : ''}
                  <td class="num">${fmtMoney(x.fbaFee)}</td>
                  <td class="num">${fmtPct(x.profitPct, 1)}</td>
                  <td>${escHtml(x.availableDate || '--')}</td>
                  ${isFullCol ? `<td class="num">${fmtIntOpt(x.sellerCount)}</td>` : ''}
                  <td>${escHtml(x.fulfillment)} / ${escHtml(x.buyboxSeller || x.sellerNation || x.sellerGroupLabel)}</td>
                  ${isFullCol ? `
                    <td class="title-cell" title="${escHtml(x.sellerBusinessName || '')}">${escHtml(x.sellerBusinessName || '--')}</td>
                    <td class="num">${fmtMoney(x.shippingFee)}</td>
                    <td class="num">${fmtRateOpt(x.lqs)}</td>
                    <td>${escHtml(x.itemWeight || '--')}</td>
                    <td class="muted-cell">${escHtml(x.itemDimensions || '--')}</td>
                    <td>${escHtml(x.pkgWeight || '--')}</td>
                  ` : ''}
                  <td>${escHtml(sizeTierLabel(x.sizeTier))}</td>
                  <td class="muted-cell">${escHtml(x.pkgDimensions || '--')}</td>
                  ${isFullCol ? `
                    <td class="title-cell" title="${escHtml(x.categoryPathEn || '')}">${escHtml(x.categoryPathEn || '--')}</td>
                    <td class="title-cell" title="${escHtml(x.categoryPathZh || '')}">${escHtml(x.categoryPathZh || '--')}</td>
                  ` : ''}
                </tr>
              `).join('') : `<tr><td colspan="${isFullCol ? 37 : 14}" class="empty-row">没有匹配当前筛选条件的 ASIN 记录（点击右上角仍可导出全部抓取数据）</td></tr>`}
            </tbody>
          </table>
        </div>
        <div class="asin-pager">
          <span class="sec-note">显示第 ${totalMatched ? startIdx + 1 : 0}–${startIdx + visible.length} 条 / 共 ${fmtInt(totalMatched)} 条</span>
          <div class="pager-btns">
            <button id="rep-asin-prev" type="button" ${asinPage <= 1 ? 'disabled' : ''}>上一页</button>
            <span class="pager-num">第 ${asinPage} / ${totalPages} 页</span>
            <button id="rep-asin-next" type="button" ${asinPage >= totalPages ? 'disabled' : ''}>下一页</button>
          </div>
        </div>
      `;

      const fSel = document.getElementById('rep-asin-fulfill');
      const sSel = document.getElementById('rep-asin-sizetier');
      const nSel = document.getElementById('rep-asin-newfilter');
      const oSel = document.getElementById('rep-asin-sort');
      const pSel = document.getElementById('rep-asin-pagesize');
      if (fSel) fSel.value = asinFulfill;
      if (sSel) sSel.value = asinSizeTier;
      if (nSel) nSel.value = asinNewFilter;
      if (oSel) oSel.value = asinSort;
      if (pSel) pSel.value = String(asinPageSize);

      document.getElementById('rep-asin-export-csv').onclick = exportAllAsinCsv;
      document.getElementById('rep-asin-export-json').onclick = exportAllAsinJson;
      const filtBtn = document.getElementById('rep-asin-export-filtered-csv');
      if (filtBtn) filtBtn.onclick = () => exportFilteredAsinCsv(filtered);

      document.getElementById('rep-asin-mode-pills').onclick = (e) => {
        const btn = e.target.closest('button[data-mode]');
        if (!btn) return;
        asinMode = btn.dataset.mode === 'top20' ? 'top20' : 'all';
        asinPage = 1;
        renderAsinSection(a);
      };
      document.getElementById('rep-asin-col-pills').onclick = (e) => {
        const btn = e.target.closest('button[data-col]');
        if (!btn) return;
        asinColMode = btn.dataset.col === 'full' ? 'full' : 'core';
        renderAsinSection(a);
      };

      const searchEl = document.getElementById('rep-asin-search');
      if (searchEl) {
        searchEl.oninput = () => {
          asinQuery = searchEl.value;
          asinPage = 1;
          const pos = searchEl.selectionStart;
          renderAsinSection(a);
          const nextSearch = document.getElementById('rep-asin-search');
          if (nextSearch) {
            nextSearch.focus();
            if (pos !== null) {
              try { nextSearch.setSelectionRange(pos, pos); } catch { /* ignore */ }
            }
          }
        };
      }
      if (fSel) fSel.onchange = () => { asinFulfill = fSel.value; asinPage = 1; renderAsinSection(a); };
      if (sSel) sSel.onchange = () => { asinSizeTier = sSel.value; asinPage = 1; renderAsinSection(a); };
      if (nSel) nSel.onchange = () => { asinNewFilter = nSel.value; asinPage = 1; renderAsinSection(a); };
      if (oSel) oSel.onchange = () => { asinSort = oSel.value; asinPage = 1; renderAsinSection(a); };
      if (pSel) pSel.onchange = () => { asinPageSize = pSel.value === 'all' ? 'all' : Number(pSel.value); asinPage = 1; renderAsinSection(a); };
      document.getElementById('rep-asin-prev').onclick = () => { if (asinPage > 1) { asinPage -= 1; renderAsinSection(a); } };
      document.getElementById('rep-asin-next').onclick = () => { if (asinPage < totalPages) { asinPage += 1; renderAsinSection(a); } };
    }

    function renderAll() {
      const a = computeAnalytics(allItems, activeNewMonths, activeRefMode, data.sourceUrl || '');
      document.querySelectorAll('#rep-new-pills button').forEach(btn => {
        btn.classList.toggle('active', Number(btn.dataset.months) === activeNewMonths);
      });
      const refBtn = document.getElementById('rep-refmode');
      if (refBtn) refBtn.textContent = `基准日：${a.refDateLabel}（点击切换）`;

      const subEl = document.getElementById('rep-sub');
      if (subEl) {
        subEl.textContent = [
          `站点 ${ctx.market || '未知站点'}`,
          `年月 ${ctx.yearMonth || '未知年月'}`,
          `类目 ${ctx.nodeName || '未指定类目'} (${ctx.nodeId || '全部节点'})`,
          `已抓 ${(data.fetchedPages || []).length} 页（第 1–${data.lastPage || 0} 页）`,
          `分页 ${data.lockedConfig?.pageSize || '--'}/页`,
          `排序 ${data.lockedConfig?.sortField || '--'}(${data.lockedConfig?.sortDesc ? '降序' : '升序'})`,
          `当前新品定义：近 ${a.newMonths} 个月（上架 ≥ ${a.newCutoffDate}）`
        ].join(' ｜ ');
      }

      const newRow = a.newVsOld.find(x => x.key === 'NEW');
      const amzShare = a.sellerSummary;
      const sz = a.sizeSummary;
      const br = a.brandSummary;

      const body = document.getElementById('rep-analytics-body');
      body.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">去重 ASIN 数</div>
            <div class="kpi-val">${fmtInt(a.totals.asinCount)}</div>
            <div class="kpi-sub">父体 ${fmtInt(a.totals.uniqueParents)} ｜ 品牌 ${fmtInt(br.uniqueBrands)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">子体销量求和</div>
            <div class="kpi-val">${fmtInt(a.totals.totalChildSales)}</div>
            <div class="kpi-sub">均 ${fmtInt(a.totals.avgChildSalesAll)}/ASIN ｜ 无标(--) ${a.totals.unbadgedCount} 个(按0计)</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">子体销量加权毛利率</div>
            <div class="kpi-val">${fmtPct(a.totals.weightedMarginPct)}</div>
            <div class="kpi-sub">简单均值 ${fmtPct(a.totals.simpleAvgMarginPct)} ｜ 中位价 ${fmtMoney(a.totals.medianPrice)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">高毛利(≥60%)贡献</div>
            <div class="kpi-val accent-blue">${fmtPct(a.totals.high60.salesShare)} <span class="kpi-unit">销量</span></div>
            <div class="kpi-sub">${a.totals.high60.count} ASIN (${fmtPct(a.totals.high60.countShare)}) 贡献 ${fmtInt(a.totals.high60.sales)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">新品销量占比(近${a.newMonths}月)</div>
            <div class="kpi-val accent-green">${fmtPct(newRow?.salesShare)} <span class="kpi-unit">销量</span></div>
            <div class="kpi-sub">新品 ${newRow?.count || 0} 个(${fmtPct(newRow?.countShare)}) ｜ ${fmtInt(newRow?.sales || 0)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">品牌 / 卖家 & 尺寸速览</div>
            <div class="kpi-val">${fmtPct(br.top3SalesShare)} <span class="kpi-unit">Top3品牌销量</span></div>
            <div class="kpi-sub">中港销量 ${fmtPct(amzShare.cnHkSalesShare)} ｜ 标准尺寸销量 ${fmtPct(sz.standardSalesShare)}</div>
          </div>
        </div>

        <div class="modal-section">
          <div class="sec-head">
            <h3>1. 毛利率分布 × 子体销量关联贡献</h3>
            <span class="sec-note">灰蓝条 = ASIN 数量占比 ｜ 绿色条 = 贡献子体销量占比 ｜ 贡献比 &gt; 1.00x 表示单位 ASIN 产能高于平均</span>
          </div>
          ${renderDualBarTable(a.marginBuckets, { showContrib: true })}
          <details class="sub-details" open>
            <summary>毛利率 × 子体销量层级 2D 交叉贡献矩阵（单元格：子体销量 & 占比 / ASIN 数）</summary>
            ${renderMatrixTable(a.matrix)}
          </details>
        </div>

        <div class="modal-section">
          <div class="sec-head">
            <h3>2. 新品表现 × 子体销量占比（当前口径：近 ${a.newMonths} 个月，基准 ${escHtml(a.refDateLabel)}）</h3>
            <span class="sec-note">顶部栏可实时切换 1 / 3 / 6 / 12 个月或基准日，无需重新抓数</span>
          </div>
          ${renderDualBarTable(a.newVsOld, { showContrib: true })}
          <details class="sub-details">
            <summary>按上架时长细分 6 档（≤1月 / 1–3月 / 3–6月 / 6–12月 / 1–2年 / 2年以上）</summary>
            ${renderDualBarTable(a.ageCohorts)}
          </details>
        </div>

        <div class="modal-section">
          <div class="sec-head">
            <h3>3. 品牌 × 子体销量贡献与占比（共 ${fmtInt(br.uniqueBrands)} 个品牌）</h3>
            <span class="sec-note">Top3 销量占比 ${fmtPct(br.top3SalesShare)}（${fmtPct(br.top3CountShare)} ASIN）｜ Top5 销量占比 ${fmtPct(br.top5SalesShare)} ｜ Top10 销量占比 ${fmtPct(br.top10SalesShare)}</span>
          </div>
          ${renderDualBarTable(a.brandBuckets, { showContrib: true })}
          ${a.allBrands.length > 15 ? `
            <details class="sub-details">
              <summary>展开全部 ${a.allBrands.length} 个品牌明细</summary>
              ${renderDualBarTable(a.allBrands, { showContrib: true })}
            </details>
          ` : ''}
        </div>

        <div class="modal-section">
          <div class="sec-head">
            <h3>4. 配送方式 × 子体销量占比</h3>
          </div>
          ${renderDualBarTable(a.fulfillment, { showContrib: true })}
        </div>

        <div class="modal-section">
          <div class="sec-head">
            <h3>5. 卖家类型与归属地 × 子体销量占比</h3>
            <span class="sec-note">AMZ 销量 ${fmtPct(amzShare.amzSalesShare)} ｜ 第三方 ${fmtPct(amzShare.thirdPartySalesShare)}（中港 ${fmtPct(amzShare.cnHkSalesShare)} / 美国 ${fmtPct(amzShare.usSalesShare)}）</span>
          </div>
          ${renderDualBarTable(a.sellerGroups, { showContrib: true })}
        </div>

        <div class="modal-section">
          <div class="sec-head">
            <h3>6. 包装尺寸分段 × 子体销量占比</h3>
            <span class="sec-note">标准尺寸：${sz.standardCount} ASIN(${fmtPct(sz.standardCountShare)}) 贡献 ${fmtInt(sz.standardSales)} 销量(${fmtPct(sz.standardSalesShare)}) ｜ 大件与超大件：${sz.oversizeCount} ASIN(${fmtPct(sz.oversizeCountShare)}) 贡献 ${fmtInt(sz.oversizeSales)} 销量(${fmtPct(sz.oversizeSalesShare)})</span>
          </div>
          ${renderDualBarTable(a.sizeTiers, { showContrib: true })}
        </div>
      `;

      renderAsinSection(a);

      const copyBtn = document.getElementById('rep-copy-md');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const md = buildMarkdownSummary(a, data);
          const ok = await copyText(md);
          showToast(ok ? '已复制 Markdown 分析摘要到剪贴板' : '复制失败，请检查浏览器权限');
        };
      }
      const fullJsonBtn = document.getElementById('rep-export-full-json');
      if (fullJsonBtn) fullJsonBtn.onclick = exportFullAnalyticsJson;
    }

    document.getElementById('rep-new-pills').onclick = (e) => {
      const btn = e.target.closest('button[data-months]');
      if (!btn) return;
      activeNewMonths = Number(btn.dataset.months);
      asinPage = 1;
      renderAll();
    };
    document.getElementById('rep-refmode').onclick = () => {
      activeRefMode = activeRefMode === 'month' ? 'today' : 'month';
      asinPage = 1;
      renderAll();
    };

    renderAll();
  }

  function buildStandaloneHtmlReport(payload) {
    const ctx = payload?.exportContext || {};
    const totalCount = Array.isArray(payload?.items) ? payload.items.length : 0;
    const titleText = buildExportFilename(ctx, '多维分析报告', 'html', totalCount).replace(/\.html$/i, '');

    const runtimeScript = [
      `const REPORT_DATA = ${safeJsonForScript(payload)};`,
      `const FILENAME_SEP = ${safeJsonForScript(FILENAME_SEP)};`,
      `const MARKET_DOMAINS = ${safeJsonForScript(MARKET_DOMAINS)};`,
      `const SIZE_TIER_META = ${safeJsonForScript(SIZE_TIER_META)};`,
      `const SIZE_TIER_LABEL_MAP = new Map(SIZE_TIER_META.map(m => [m.key, m.label]));`,
      `const ASIN_EXPORT_HEADERS = ${safeJsonForScript(ASIN_EXPORT_HEADERS)};`,
      `const str = ${str.toString()};`,
      `const cleanText = ${cleanText.toString()};`,
      `const fmtInt = ${fmtInt.toString()};`,
      `const fmtPct = ${fmtPct.toString()};`,
      `const fmtMoney = ${fmtMoney.toString()};`,
      escHtml.toString(),
      csvSafeCell.toString(),
      getMarketDomain.toString(),
      sanitizeFilenamePart.toString(),
      buildExportFilename.toString(),
      parseUtcDate.toString(),
      subtractMonthsUtc.toString(),
      getUrlMonthEndUtc.toString(),
      getReferenceDateInfo.toString(),
      sizeTierLabel.toString(),
      createBucket.toString(),
      addItemToBucket.toString(),
      finalizeBuckets.toString(),
      medianOf.toString(),
      getMarginBucketKey.toString(),
      getMarginMatrixRowKey.toString(),
      getSalesTierKey.toString(),
      getAgeCohortKey.toString(),
      computeAnalytics.toString(),
      buildMarkdownSummary.toString(),
      renderDualBarTable.toString(),
      renderMatrixTable.toString(),
      formatAsinExportRecord.toString(),
      buildAsinCsvContent.toString(),
      `(${initStandaloneReportApp.toString()})();`
    ].join('\n');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escHtml(titleText)}</title>
<style>
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0;
  background: #f5f5f7;
  color: #1d1d1f;
  font: 13px/1.5 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'PingFang SC', 'Helvetica Neue', sans-serif;
}
.rep-header {
  position: sticky; top: 0; z-index: 40;
  background: rgba(251, 251, 253, 0.94); backdrop-filter: saturate(180%) blur(18px);
  border-bottom: 1px solid #e5e5ea;
  padding: 13px 24px;
  display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;
}
.rep-title { font-size: 17px; font-weight: 700; color: #1d1d1f; letter-spacing: -0.01em; }
.rep-sub { font-size: 12px; color: #6e6e73; margin-top: 3px; overflow-wrap: anywhere; }
.rep-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rep-main { max-width: 1720px; margin: 0 auto; padding: 18px 24px 36px; display: flex; flex-direction: column; gap: 14px; }
#rep-analytics-body { display: flex; flex-direction: column; gap: 14px; }
button, select, input[type="search"] {
  font: inherit; border: 1px solid #d2d2d7; background: #ffffff; color: #1d1d1f;
  border-radius: 7px; padding: 6px 11px;
}
button { cursor: pointer; font-weight: 500; background: #f5f5f7; transition: background-color .15s, opacity .15s; }
button:hover:not(:disabled) { background: #e8e8ed; }
button:disabled { opacity: 0.42; cursor: default; }
button.primary { background: #0071e3; border-color: #0071e3; color: #ffffff; font-weight: 600; }
button.primary:hover:not(:disabled) { background: #0077ed; }
button.accent { background: #e8f2ff; border-color: #b6d6ff; color: #0066cc; font-weight: 600; }
button.accent:hover:not(:disabled) { background: #d8eaff; }
.pill-group { display: inline-flex; background: #ececf0; border: 1px solid #dcdce1; border-radius: 8px; padding: 2px; gap: 2px; }
.pill-group button { border: none; background: transparent; color: #515154; padding: 4px 11px; font-size: 12px; border-radius: 6px; font-weight: 500; }
.pill-group button.active { background: #ffffff; color: #0071e3; font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12); }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
.kpi-card { background: #ffffff; border: 1px solid #e5e5ea; border-radius: 10px; padding: 12px 14px; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03); }
.kpi-label { font-size: 11.5px; color: #6e6e73; font-weight: 500; }
.kpi-val { font-size: 22px; font-weight: 700; color: #1d1d1f; margin: 3px 0; letter-spacing: -0.02em; }
.kpi-val.accent-blue { color: #0071e3; }
.kpi-val.accent-green { color: #1d7a36; }
.kpi-unit { font-size: 11.5px; font-weight: 500; color: #6e6e73; }
.kpi-sub { font-size: 11px; color: #6e6e73; }
.modal-section { background: #ffffff; border: 1px solid #e5e5ea; border-radius: 10px; padding: 14px 16px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.03); }
.sec-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.sec-head h3 { margin: 0; font-size: 14.5px; font-weight: 600; color: #1d1d1f; }
.sec-note { font-size: 11.5px; color: #6e6e73; }
.table-wrap { width: 100%; overflow-x: auto; }
.dist-table { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: auto; }
.dist-table th, .dist-table td { padding: 7px 9px; border-bottom: 1px solid #ececf0; text-align: left; }
.dist-table th { color: #515154; font-weight: 600; background: #fbfbfd; border-top: 1px solid #e5e5ea; border-bottom: 1px solid #e5e5ea; white-space: nowrap; }
.dist-table tbody tr:hover { background: #f8f9fb; }
.dist-table th.num, .dist-table td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.col-label { font-weight: 500; color: #1d1d1f; white-space: nowrap; max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
.strong-num { font-weight: 700; color: #1d1d1f; }
.bar-col, .bar-cell { width: 12%; min-width: 78px; }
.bar-top { display: flex; justify-content: flex-end; font-size: 11.5px; margin-bottom: 3px; font-variant-numeric: tabular-nums; color: #515154; }
.sales-pct { color: #1d7a36; font-weight: 600; }
.bar-track { height: 6px; background: #ececf0; border-radius: 999px; overflow: hidden; }
.bar-fill { height: 100%; border-radius: 999px; }
.bar-asin { background: #8e8e93; }
.bar-sales { background: #34c759; }
.sub-details { margin-top: 10px; }
.sub-details summary { cursor: pointer; font-size: 12px; color: #0071e3; font-weight: 600; user-select: none; }
.matrix-table { margin-top: 8px; }
.matrix-cell { border-left: 1px solid #ececf0; }
.mc-sales { font-weight: 600; color: #1d1d1f; }
.mc-pct { font-size: 11px; color: #1d7a36; font-weight: 500; }
.mc-cnt { font-size: 10.5px; color: #6e6e73; }
.muted-cell { color: #aeaeb2; }
.mono-cell { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11.5px; color: #515154; }
.top-table { margin-top: 8px; }
.title-cell { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #3a3a3c; }
.brand-tag { display: inline-block; background: #e8f2ff; color: #0066cc; padding: 1px 5px; border-radius: 4px; font-size: 10.5px; font-weight: 600; margin-right: 4px; }
.asin-link { color: #0071e3; text-decoration: none; font-family: ui-monospace, SFMono-Regular, monospace; font-weight: 500; }
.asin-link:hover { text-decoration: underline; }
.asin-export-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.asin-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
.asin-toolbar input[type="search"] { flex: 1 1 260px; min-width: 200px; }
.asin-pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 10px; padding-top: 10px; border-top: 1px solid #ececf0; }
.pager-btns { display: flex; align-items: center; gap: 8px; }
.pager-num { font-size: 12px; color: #515154; font-weight: 500; }
.empty-row { text-align: center !important; color: #6e6e73; padding: 24px !important; }
.rep-footer { text-align: center; font-size: 11.5px; color: #6e6e73; padding-top: 6px; }
#rep-toast {
  position: fixed; right: 20px; bottom: 20px; z-index: 60;
  background: rgba(29, 29, 31, 0.92); color: #ffffff;
  padding: 9px 14px; border-radius: 9px; font-size: 12.5px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22); max-width: 86vw; overflow-wrap: anywhere;
}
#rep-toast[hidden] { display: none; }
</style>
</head>
<body>
<header class="rep-header">
  <div>
    <div class="rep-title">卖家精灵查竞品 · 多维销量贡献分析报告</div>
    <div id="rep-sub" class="rep-sub"></div>
  </div>
  <div class="rep-controls">
    <span style="font-size:12px;color:#6e6e73;font-weight:500;">新品定义：</span>
    <div id="rep-new-pills" class="pill-group">
      <button type="button" data-months="1">1个月</button>
      <button type="button" data-months="3">3个月</button>
      <button type="button" data-months="6">6个月</button>
      <button type="button" data-months="12">12个月</button>
    </div>
    <button id="rep-refmode" type="button"></button>
    <button id="rep-copy-md" type="button">复制 Markdown 摘要</button>
    <button id="rep-export-full-json" type="button">导出多维分析 JSON</button>
  </div>
</header>
<main class="rep-main">
  <div id="rep-analytics-body"></div>
  <section id="rep-asin-section" class="modal-section"></section>
  <footer class="rep-footer">由卖家精灵查竞品多维分析采集器 v${escHtml(payload?.scriptVersion || VERSION)} 本地离线生成 · 报告内全部统计与导出均在浏览器本地完成</footer>
</main>
<div id="rep-toast" hidden></div>
<script>
${runtimeScript}
</script>
</body>
</html>`;
  }

  function exportHTML() {
    const items = [...session.itemsByAsin.values()];
    if (!items.length) return;
    const ctx = getCurrentExportContext();
    const filename = buildExportFilename(ctx, '多维分析报告', 'html', items.length);
    const payload = {
      scriptVersion: VERSION,
      exportedAt: new Date().toISOString(),
      exportContext: ctx,
      sourceUrl: session.sourceUrl || (typeof location !== 'undefined' ? location.href : ''),
      lockedConfig: session.lockedConfig,
      fetchedPages: session.fetchedPages,
      lastPage: session.lastPage,
      totalItems: session.totalItems,
      totalPages: session.totalPages,
      newMonths: prefs.newMonths,
      refDateMode: prefs.refDateMode,
      items
    };
    const html = buildStandaloneHtmlReport(payload);
    saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
    log('I', `已导出交互式 HTML 报告（含 ${items.length} 条 ASIN）：${filename}`);
  }

  function buildMarkdownSummary(a, meta = session) {
    const fmtTable = (title, list) => [
      `### ${title}`,
      '| 分组 | ASIN数 | ASIN占比 | 贡献子体销量 | 销量占比 | 均单品子体销量 | 加权毛利率 |',
      '|---|---:|---:|---:|---:|---:|---:|',
      ...list.filter(b => b.count > 0).map(b =>
        `| ${b.label} | ${b.count} | ${fmtPct(b.countShare)} | ${fmtInt(b.sales)} | ${fmtPct(b.salesShare)} | ${Math.round(b.avgSales)} | ${fmtPct(b.weightedMargin)} |`
      )
    ].join('\n');

    const pagesCount = (meta?.fetchedPages || []).length;
    const lastPageNum = meta?.lastPage || 0;
    return [
      `# 卖家精灵查竞品多维分析摘要`,
      `- **抓取范围**：共 ${pagesCount} 页（第 1–${lastPageNum} 页），去重 **${a.totals.asinCount}** 个 ASIN（父体 ${a.totals.uniqueParents} / 品牌 ${a.totals.uniqueBrands}）`,
      `- **子体销量合计**：**${fmtInt(a.totals.totalChildSales)}**（其中无销标 \`--\` / <50 共 ${a.totals.unbadgedCount} 个，按 0 计入下界求和）`,
      `- **毛利率表现**：销量加权 **${fmtPct(a.totals.weightedMarginPct)}**｜简单均值 ${fmtPct(a.totals.simpleAvgMarginPct)}｜≥60% 高毛利贡献 **${fmtPct(a.totals.high60.salesShare)}** 销量（${a.totals.high60.count} ASIN）`,
      `- **新品口径（近 ${a.newMonths} 个月 · 基准 ${a.refDateLabel}）**`,
      '',
      fmtTable('毛利率分布 × 子体销量贡献', a.marginBuckets),
      '',
      fmtTable(`新品销量占比（近 ${a.newMonths} 个月）`, a.newVsOld),
      '',
      fmtTable('品牌 × 子体销量贡献（Top 15 + 其余汇总）', a.brandBuckets),
      '',
      fmtTable('配送方式 × 子体销量贡献', a.fulfillment),
      '',
      fmtTable('卖家类型与归属地 × 子体销量贡献', a.sellerGroups),
      '',
      fmtTable('包装尺寸分段 × 子体销量贡献', a.sizeTiers)
    ].join('\n');
  }

  // ==================== Modal Rendering ====================

  function renderDualBarTable(buckets, { showContrib = false } = {}) {
    const activeRows = buckets.filter(b => b.count > 0 || b.key !== 'UNKNOWN');
    const rowsHtml = activeRows.map(b => `
      <tr>
        <td class="col-label">${escHtml(b.label)}</td>
        <td class="num">${fmtInt(b.count)}</td>
        <td class="bar-cell">
          <div class="bar-top"><span>${fmtPct(b.countShare)}</span></div>
          <div class="bar-track"><div class="bar-fill bar-asin" style="width:${Math.min(100, b.countShare).toFixed(1)}%"></div></div>
        </td>
        <td class="num strong-num">${fmtInt(b.sales)}</td>
        <td class="bar-cell">
          <div class="bar-top"><span class="sales-pct">${fmtPct(b.salesShare)}</span></div>
          <div class="bar-track"><div class="bar-fill bar-sales" style="width:${Math.min(100, b.salesShare).toFixed(1)}%"></div></div>
        </td>
        <td class="num">${b.count > 0 ? fmtInt(b.avgSales) : '--'}</td>
        <td class="num">${fmtPct(b.weightedMargin)}</td>
        <td class="num">${fmtMoney(b.avgPrice)}</td>
        ${showContrib ? `<td class="num">${b.contribIndex !== null ? `${b.contribIndex.toFixed(2)}x` : '--'}</td>` : ''}
      </tr>
    `).join('');

    return `
      <div class="table-wrap">
        <table class="dist-table">
          <thead>
            <tr>
              <th>分组</th>
              <th class="num">ASIN数</th>
              <th class="bar-col">ASIN占比</th>
              <th class="num">子体销量</th>
              <th class="bar-col">销量占比</th>
              <th class="num">均销量/ASIN</th>
              <th class="num">加权毛利</th>
              <th class="num">均价</th>
              ${showContrib ? '<th class="num" title="销量占比 ÷ ASIN占比；>1.00x 表示贡献度高于数量占比">贡献比</th>' : ''}
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function renderMatrixTable(matrix) {
    const headCols = matrix.cols.map(c => `<th class="num">${escHtml(c.label)}</th>`).join('');
    const bodyRows = matrix.rows.map(r => {
      const cellsHtml = matrix.cols.map(c => {
        const cell = matrix.cells[r.key][c.key];
        if (!cell.count) return `<td class="num muted-cell">-</td>`;
        const alpha = Math.min(0.34, 0.08 + (cell.salesShare / 100) * 0.72);
        return `
          <td class="num matrix-cell" style="background:rgba(52, 199, 89, ${alpha.toFixed(3)})">
            <div class="mc-sales">${fmtInt(cell.sales)} <span class="mc-pct">(${fmtPct(cell.salesShare, 1)})</span></div>
            <div class="mc-cnt">${cell.count} ASIN</div>
          </td>
        `;
      }).join('');
      return `<tr><td class="col-label">${escHtml(r.label)}</td>${cellsHtml}</tr>`;
    }).join('');

    return `
      <div class="table-wrap">
        <table class="dist-table matrix-table">
          <thead>
            <tr><th>毛利率 \\ 子体销量</th>${headCols}</tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
    `;
  }

  function openReportModal() {
    if (!root) return;
    const modal = root.getElementById('ss-modal');
    if (!modal) return;
    renderReportModalContent();
    modal.hidden = false;
    updateCaptureNoticeUI();
  }

  function closeReportModal() {
    const modal = root?.getElementById('ss-modal');
    if (modal) modal.hidden = true;
    updateCaptureNoticeUI();
  }

  function renderReportModalContent() {
    const modal = root?.getElementById('ss-modal');
    if (!modal) return;
    const items = [...session.itemsByAsin.values()];
    const a = computeAnalytics(items, prefs.newMonths, prefs.refDateMode, session.sourceUrl || location.href);
    const body = root.getElementById('ss-modal-body');
    const sub = root.getElementById('ss-modal-sub');
    const pills = root.querySelectorAll('#ss-modal-new-pills button');
    pills.forEach(btn => btn.classList.toggle('active', Number(btn.dataset.months) === prefs.newMonths));

    const refBtn = root.getElementById('ss-modal-refmode');
    if (refBtn) {
      refBtn.textContent = `基准日：${a.refDateLabel}（点击切换）`;
    }

    syncContinueControls();

    sub.textContent = [
      `已抓 ${session.fetchedPages.length} 页（第 1–${session.lastPage} 页${session.totalPages ? ` / 共 ${session.totalPages} 页` : ''}）`,
      `分页 ${session.lockedConfig?.pageSize || prefs.pageSize}/页`,
      `排序 ${session.lockedConfig?.sortField || prefs.sortField}(${(session.lockedConfig?.sortDesc ?? prefs.sortDesc) ? '降序' : '升序'})`,
      `当前新品定义：近 ${a.newMonths} 个月（上架 ≥ ${a.newCutoffDate}）`
    ].join(' ｜ ');

    const newRow = a.newVsOld.find(x => x.key === 'NEW');
    const amzShare = a.sellerSummary;
    const sz = a.sizeSummary;
    const br = a.brandSummary;

    body.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">去重 ASIN 数</div>
          <div class="kpi-val">${fmtInt(a.totals.asinCount)}</div>
          <div class="kpi-sub">父体 ${fmtInt(a.totals.uniqueParents)} ｜ 品牌 ${fmtInt(br.uniqueBrands)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">子体销量求和</div>
          <div class="kpi-val">${fmtInt(a.totals.totalChildSales)}</div>
          <div class="kpi-sub">均 ${fmtInt(a.totals.avgChildSalesAll)}/ASIN ｜ 无标(--) ${a.totals.unbadgedCount} 个(按0计)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">子体销量加权毛利率</div>
          <div class="kpi-val">${fmtPct(a.totals.weightedMarginPct)}</div>
          <div class="kpi-sub">简单均值 ${fmtPct(a.totals.simpleAvgMarginPct)} ｜ 中位价 ${fmtMoney(a.totals.medianPrice)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">高毛利(≥60%)贡献</div>
          <div class="kpi-val accent-blue">${fmtPct(a.totals.high60.salesShare)} <span class="kpi-unit">销量</span></div>
          <div class="kpi-sub">${a.totals.high60.count} ASIN (${fmtPct(a.totals.high60.countShare)}) 贡献 ${fmtInt(a.totals.high60.sales)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">新品销量占比(近${a.newMonths}月)</div>
          <div class="kpi-val accent-green">${fmtPct(newRow?.salesShare)} <span class="kpi-unit">销量</span></div>
          <div class="kpi-sub">新品 ${newRow?.count || 0} 个(${fmtPct(newRow?.countShare)}) ｜ ${fmtInt(newRow?.sales || 0)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">品牌 / 卖家 & 尺寸速览</div>
          <div class="kpi-val">${fmtPct(br.top3SalesShare)} <span class="kpi-unit">Top3品牌销量</span></div>
          <div class="kpi-sub">中港销量 ${fmtPct(amzShare.cnHkSalesShare)} ｜ 标准尺寸销量 ${fmtPct(sz.standardSalesShare)}</div>
        </div>
      </div>

      <div class="modal-section">
        <div class="sec-head">
          <h3>1. 毛利率分布 × 子体销量关联贡献</h3>
          <span class="sec-note">灰蓝条 = ASIN 数量占比 ｜ 绿色条 = 贡献子体销量占比 ｜ 贡献比 &gt; 1.00x 表示单位 ASIN 产能高于平均</span>
        </div>
        ${renderDualBarTable(a.marginBuckets, { showContrib: true })}
        <details class="sub-details" open>
          <summary>毛利率 × 子体销量层级 2D 交叉贡献矩阵（单元格：子体销量 & 占比 / ASIN 数）</summary>
          ${renderMatrixTable(a.matrix)}
        </details>
      </div>

      <div class="modal-section">
        <div class="sec-head">
          <h3>2. 新品表现 × 子体销量占比（当前口径：近 ${a.newMonths} 个月，基准 ${escHtml(a.refDateLabel)}）</h3>
          <span class="sec-note">上方栏可实时切换 1 / 3 / 6 / 12 个月或基准日，无需重新抓数</span>
        </div>
        ${renderDualBarTable(a.newVsOld, { showContrib: true })}
        <details class="sub-details">
          <summary>按上架时长细分 6 档（≤1月 / 1–3月 / 3–6月 / 6–12月 / 1–2年 / 2年以上）</summary>
          ${renderDualBarTable(a.ageCohorts)}
        </details>
      </div>

      <div class="modal-section">
        <div class="sec-head">
          <h3>3. 品牌 × 子体销量贡献与占比（共 ${fmtInt(br.uniqueBrands)} 个品牌）</h3>
          <span class="sec-note">Top3 销量占比 ${fmtPct(br.top3SalesShare)}（${fmtPct(br.top3CountShare)} ASIN）｜ Top5 销量占比 ${fmtPct(br.top5SalesShare)} ｜ Top10 销量占比 ${fmtPct(br.top10SalesShare)}</span>
        </div>
        ${renderDualBarTable(a.brandBuckets, { showContrib: true })}
        ${a.allBrands.length > 15 ? `
          <details class="sub-details">
            <summary>展开全部 ${a.allBrands.length} 个品牌明细</summary>
            ${renderDualBarTable(a.allBrands, { showContrib: true })}
          </details>
        ` : ''}
      </div>

      <div class="modal-section">
        <div class="sec-head">
          <h3>4. 配送方式 × 子体销量占比</h3>
        </div>
        ${renderDualBarTable(a.fulfillment, { showContrib: true })}
      </div>

      <div class="modal-section">
        <div class="sec-head">
          <h3>5. 卖家类型与归属地 × 子体销量占比</h3>
          <span class="sec-note">AMZ 销量 ${fmtPct(amzShare.amzSalesShare)} ｜ 第三方 ${fmtPct(amzShare.thirdPartySalesShare)}（中港 ${fmtPct(amzShare.cnHkSalesShare)} / 美国 ${fmtPct(amzShare.usSalesShare)}）</span>
        </div>
        ${renderDualBarTable(a.sellerGroups, { showContrib: true })}
      </div>

      <div class="modal-section">
        <div class="sec-head">
          <h3>6. 包装尺寸分段 × 子体销量占比</h3>
          <span class="sec-note">标准尺寸：${sz.standardCount} ASIN(${fmtPct(sz.standardCountShare)}) 贡献 ${fmtInt(sz.standardSales)} 销量(${fmtPct(sz.standardSalesShare)}) ｜ 大件与超大件：${sz.oversizeCount} ASIN(${fmtPct(sz.oversizeCountShare)}) 贡献 ${fmtInt(sz.oversizeSales)} 销量(${fmtPct(sz.oversizeSalesShare)})</span>
        </div>
        ${renderDualBarTable(a.sizeTiers, { showContrib: true })}
      </div>

      <div class="modal-section">
        <details class="sub-details">
          <summary>7. Top 20 热销子 ASIN 明细（点击展开）</summary>
          <div class="table-wrap">
            <table class="dist-table top-table">
              <thead>
                <tr>
                  <th>#</th><th>ASIN</th><th>品牌 / 标题</th><th class="num">子体销量</th><th class="num">父体销量</th>
                  <th class="num">售价</th><th class="num">毛利率</th><th>上架时间</th><th>配送 / 卖家</th><th>包装尺寸分段</th>
                </tr>
              </thead>
              <tbody>
                ${a.top20.map((x, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><a class="asin-link" href="https://www.amazon.com/dp/${escHtml(x.asin)}" target="_blank" rel="noopener">${escHtml(x.asin)}</a></td>
                    <td class="title-cell" title="${escHtml(x.title)}"><span class="brand-tag">${escHtml(x.brand || '-')}</span> ${escHtml(x.title)}</td>
                    <td class="num strong-num">${x.childSalesUnbadged ? '--' : fmtInt(x.childSales)}</td>
                    <td class="num">${x.parentUnitsKnown ? fmtInt(x.parentUnits) : '--'}</td>
                    <td class="num">${fmtMoney(x.price)}</td>
                    <td class="num">${fmtPct(x.profitPct, 0)}</td>
                    <td>${escHtml(x.availableDate || '--')}</td>
                    <td>${escHtml(x.fulfillment)} / ${escHtml(x.sellerNation || x.sellerGroupLabel)}</td>
                    <td>${escHtml(sizeTierLabel(x.sizeTier))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    `;
  }

  // ==================== Shadow DOM Floating Panel + Modal Build ====================

  function showNodeIdError(msg) {
    if (!root) return;
    const errEl = root.getElementById('cfg-node-err');
    const inp = root.getElementById('cfg-node-id');
    if (errEl) {
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
    }
    if (inp) inp.classList.toggle('input-error', Boolean(msg));
  }

  function openWindowGuardDialog() {
    if (!root) return;
    const guard = root.getElementById('ss-window-guard');
    const extra = root.getElementById('ss-wg-extra');
    if (!guard) return;
    guard.hidden = false;
    updateCaptureNoticeUI();
    if (extra) extra.textContent = '正在检测同域标签页...';
    return countOtherSellerSpriteTabs(150).then(otherTabs => {
      if (extra) {
        extra.textContent = otherTabs > 0
          ? `检测到同一浏览器内还打开了 ${otherTabs} 个其他卖家精灵标签页；独立窗口可避免后台标签节流。`
          : '浏览器安全限制无法直接读取当前窗口内是否有其他标签页；建议将本页拖出为独立窗口，或点击下方一键弹出独立窗口。';
      }
    });
  }

  function closeWindowGuardDialog() {
    const guard = root?.getElementById('ss-window-guard');
    if (guard) guard.hidden = true;
    updateCaptureNoticeUI();
  }

  function readConfigFromPanel() {
    if (!root) return;
    const market = root.getElementById('cfg-market').value;
    const month = root.getElementById('cfg-month').value;
    const rawNode = root.getElementById('cfg-node-id').value;
    const nodeCheck = validateNodeId(rawNode);
    const newMonths = Number(root.getElementById('cfg-new-months').value);
    const pageSize = Number(root.getElementById('cfg-page-size').value);
    const pageCount = Math.max(1, Math.min(50, Math.floor(Number(root.getElementById('cfg-page-count').value) || 3)));
    const sortField = root.getElementById('cfg-sort-field').value;
    const sortDesc = root.getElementById('cfg-sort-desc').value === 'desc';
    const delayMin = Math.max(1, Math.min(30, Number(root.getElementById('cfg-delay-min').value) || 2));
    const delayMax = Math.max(delayMin, Math.min(60, Number(root.getElementById('cfg-delay-max').value) || 4));

    prefs = {
      ...prefs,
      market: MARKET_OPTIONS.some(o => o.value === market) ? market : '__keep__',
      month: (month === '__keep__' || month === '最近30天' || /^\d{4}-\d{2}$/.test(month)) ? month : '__keep__',
      nodeId: nodeCheck.ok ? nodeCheck.value : prefs.nodeId,
      newMonths: [1, 3, 6, 12].includes(newMonths) ? newMonths : 6,
      pageSize: [20, 60, 100].includes(pageSize) ? pageSize : 100,
      pageCount,
      sortField: SORT_OPTIONS.some(o => o.value === sortField) ? sortField : '子体销量',
      sortDesc,
      delayMin,
      delayMax
    };
    if (nodeCheck.ok) {
      root.getElementById('cfg-node-id').value = prefs.nodeId;
      showNodeIdError('');
    }
    root.getElementById('cfg-page-count').value = String(prefs.pageCount);
    root.getElementById('cfg-delay-min').value = String(prefs.delayMin);
    root.getElementById('cfg-delay-max').value = String(prefs.delayMax);
    savePrefs();
  }

  function syncContinueControls() {
    if (!root) return;
    const rem = getRemainingPages();
    const active = !!runPromise;
    const hasSession = Boolean(session.lockedConfig) && session.lastPage > 0;
    const maxAllowed = rem === null ? 50 : Math.max(1, rem);

    let count = 0;
    if (rem === 0) {
      count = 0;
    } else if (hasSession) {
      count = clampContinuePages(session.continueCount ?? prefs.pageCount);
      session.continueCount = count;
    } else {
      count = clampContinuePages(prefs.pageCount, 0, null);
    }

    const canContinue = !active && hasSession && rem !== 0 && count > 0;
    const nextStart = session.lastPage + 1;
    const nextEnd = session.lastPage + count;

    // Panel controls
    const panelWrap = root.getElementById('cfg-continue-wrap');
    const panelInp = root.getElementById('cfg-continue-count');
    const btnContinue = root.getElementById('btn-continue');
    if (panelWrap) panelWrap.hidden = !hasSession;
    if (panelInp) {
      panelInp.min = rem === 0 ? '0' : '1';
      panelInp.max = String(rem === 0 ? 0 : maxAllowed);
      panelInp.value = String(rem === 0 ? 0 : count);
      panelInp.disabled = !canContinue;
    }
    if (btnContinue) {
      btnContinue.disabled = !canContinue;
      if (!hasSession) btnContinue.textContent = '继续翻页';
      else if (rem === 0) btnContinue.textContent = '已抓至末页';
      else btnContinue.textContent = `继续翻页 (+${count}页)`;
    }

    // Modal footer controls
    const modalInp = root.getElementById('ss-modal-continue-count');
    const modalHint = root.getElementById('ss-modal-remain-hint');
    const modalBtn = root.getElementById('ss-modal-continue');
    if (modalInp) {
      modalInp.min = rem === 0 ? '0' : '1';
      modalInp.max = String(rem === 0 ? 0 : maxAllowed);
      modalInp.value = String(rem === 0 ? 0 : count);
      modalInp.disabled = !canContinue;
    }
    if (modalHint) {
      if (rem === 0) {
        modalHint.textContent = `已抓至末页（共 ${session.totalPages} 页）`;
      } else if (rem !== null) {
        modalHint.textContent = `剩余 ${rem} 页（本次将抓第 ${nextStart}–${nextEnd} 页）`;
      } else if (hasSession) {
        modalHint.textContent = `将从第 ${nextStart} 页起抓 ${count} 页`;
      } else {
        modalHint.textContent = '';
      }
    }
    if (modalBtn) {
      modalBtn.disabled = !canContinue;
      modalBtn.textContent = rem === 0
        ? `已抓至末页 (${session.lastPage}/${session.totalPages})`
        : `同设置继续抓取 (+${count} 页 · 第 ${nextStart}–${nextEnd} 页)`;
    }
  }

  function computeCaptureNoticePosition({
    panelRect,
    viewportWidth,
    viewportHeight,
    noticeWidth = 480,
    noticeHeight = 168,
    margin = 20,
    gap = 18
  } = {}) {
    const vw = Math.max(320, Number(viewportWidth) || 1280);
    const vh = Math.max(240, Number(viewportHeight) || 720);
    const nw = Math.min(Number(noticeWidth) || 480, Math.max(240, vw - margin * 2));
    const nh = Math.min(Number(noticeHeight) || 168, Math.max(120, vh - margin * 2));
    const clampX = x => Math.round(Math.max(margin, Math.min(vw - nw - margin, x)));
    const clampY = y => Math.round(Math.max(margin, Math.min(vh - nh - margin, y)));

    if (!panelRect || panelRect.width <= 0 || panelRect.height <= 0) {
      return { left: clampX((vw - nw) / 2), top: clampY((vh - nh) / 2), placement: 'center' };
    }

    const nearPanelTop = clampY(panelRect.top + Math.min(48, Math.max(0, (panelRect.height - nh) / 2)));
    const nearPanelLeft = clampX(panelRect.left + (panelRect.width - nw) / 2);

    const rightAvail = vw - panelRect.right - margin;
    const leftAvail = panelRect.left - margin;
    if (rightAvail >= nw + gap || leftAvail >= nw + gap) {
      if (rightAvail >= leftAvail) {
        return {
          left: clampX(panelRect.right + gap),
          top: nearPanelTop,
          placement: 'right'
        };
      }
      return {
        left: clampX(panelRect.left - gap - nw),
        top: nearPanelTop,
        placement: 'left'
      };
    }

    const bottomAvail = vh - panelRect.bottom - margin;
    const topAvail = panelRect.top - margin;
    if (bottomAvail >= nh + gap || topAvail >= nh + gap) {
      if (bottomAvail >= topAvail) {
        return {
          left: nearPanelLeft,
          top: clampY(panelRect.bottom + gap),
          placement: 'bottom'
        };
      }
      return {
        left: nearPanelLeft,
        top: clampY(panelRect.top - gap - nh),
        placement: 'top'
      };
    }

    const panelCenterY = (panelRect.top + panelRect.bottom) / 2;
    const fallbackTop = panelCenterY < vh / 2 ? vh * 0.72 - nh / 2 : vh * 0.24 - nh / 2;
    return { left: clampX((vw - nw) / 2), top: clampY(fallbackTop), placement: 'center' };
  }

  function positionCaptureNotice() {
    if (!root) return;
    const notice = root.getElementById('ss-capture-notice');
    const panel = root.getElementById('panel');
    if (!notice || notice.hidden || !panel) return;
    const panelRect = panel.getBoundingClientRect();
    const card = root.getElementById('ss-cn-card');
    const cardRect = card ? card.getBoundingClientRect() : null;
    const nw = cardRect && cardRect.width > 0 ? cardRect.width : 480;
    const nh = cardRect && cardRect.height > 0 ? cardRect.height : 168;
    const pos = computeCaptureNoticePosition({
      panelRect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      noticeWidth: nw,
      noticeHeight: nh,
      margin: 20
    });
    notice.style.left = `${pos.left}px`;
    notice.style.top = `${pos.top}px`;
    notice.dataset.placement = pos.placement;
  }

  function updateCaptureNoticeUI() {
    if (!root) return;
    const notice = root.getElementById('ss-capture-notice');
    const restoreBtn = root.getElementById('ss-capture-notice-restore');
    if (!notice || !restoreBtn) return;

    const modalOpen = Boolean(root.getElementById('ss-modal') && !root.getElementById('ss-modal').hidden);
    const guardOpen = Boolean(root.getElementById('ss-window-guard') && !root.getElementById('ss-window-guard').hidden);
    const active = Boolean(runPromise) && session.status !== 'idle';

    if (!active || modalOpen || guardOpen) {
      notice.hidden = true;
      restoreBtn.hidden = true;
      return;
    }

    if (session.noticeHiddenByUser) {
      notice.hidden = true;
      restoreBtn.hidden = false;
      return;
    }

    restoreBtn.hidden = true;
    notice.hidden = false;

    const paused = Boolean(session.pause) || session.status === 'paused';
    const stopping = session.status === 'stopping';
    notice.classList.toggle('is-paused', paused);
    notice.classList.toggle('is-stopping', stopping);

    const donePages = session.fetchedPages.length;
    const asinCount = session.itemsByAsin.size;
    const pillText = root.getElementById('ss-cn-pill-text');
    const titleEl = root.getElementById('ss-cn-title');
    const subEl = root.getElementById('ss-cn-sub');
    const barEl = root.getElementById('ss-cn-bar');

    if (paused) {
      if (pillText) pillText.textContent = `已暂停 · 第 ${donePages}${session.totalPages ? ` / ${session.totalPages}` : ''} 页 · ${fmtInt(asinCount)} ASIN`;
      if (titleEl) titleEl.textContent = '抓取已暂停，请勿关闭当前标签页';
      if (subEl) subEl.textContent = '可在主浮窗点击「继续」恢复抓取，或点击「停止」生成报告';
    } else if (stopping) {
      if (pillText) pillText.textContent = `正在停止 · 已采集 ${fmtInt(asinCount)} ASIN`;
      if (titleEl) titleEl.textContent = '正在停止抓取，请稍候';
      if (subEl) subEl.textContent = '正在保存已获取的数据并准备打开多维分析弹窗';
    } else {
      if (pillText) {
        pillText.textContent = donePages > 0
          ? `第 ${donePages}${session.totalPages ? ` / ${session.totalPages}` : ''} 页 · 已采集 ${fmtInt(asinCount)} ASIN`
          : `抓取运行中 · ${session.statusNote || '准备中'}`;
      }
      if (titleEl) titleEl.textContent = '正在抓取，请勿切换其他标签页';
      if (subEl) subEl.textContent = '后台切页会触发浏览器降频，保持当前窗口在前台可避免抓取卡顿或超时';
    }

    if (barEl) {
      const targetPages = session.totalPages
        ? Math.min(Math.max(donePages, prefs.pageCount || 1), session.totalPages)
        : Math.max(donePages, prefs.pageCount || 1);
      const pct = donePages > 0
        ? Math.max(10, Math.min(100, Math.round((donePages / Math.max(1, targetPages)) * 100)))
        : 12;
      barEl.style.width = `${pct}%`;
    }

    positionCaptureNotice();
  }

  function updatePanelUI() {
    if (!root) return;
    const items = [...session.itemsByAsin.values()];
    const totalSales = items.reduce((s, x) => s + x.childSales, 0);
    const active = !!runPromise;

    root.getElementById('st-badge').textContent = ({ idle: '空闲', running: '抓取中', paused: '已暂停', stopping: '停止中' })[session.status] || '空闲';
    root.getElementById('st-badge').className = `status-pill st-${session.status}`;
    root.getElementById('mini-badge').textContent = items.length ? `${items.length} ASIN` : '空闲';
    root.getElementById('m-pages').textContent = session.totalPages ? `${session.fetchedPages.length} / ${session.totalPages}` : `${session.fetchedPages.length}`;
    root.getElementById('m-asins').textContent = fmtInt(items.length);
    root.getElementById('m-sales').textContent = fmtInt(totalSales);
    root.getElementById('st-note').textContent = session.statusNote;

    for (const id of ['cfg-market', 'cfg-month', 'cfg-node-id', 'cfg-new-months', 'cfg-page-size', 'cfg-page-count', 'cfg-sort-field', 'cfg-sort-desc', 'cfg-delay-min', 'cfg-delay-max']) {
      const el = root.getElementById(id);
      if (el) el.disabled = active;
    }

    const urlCtxEl = root.getElementById('cfg-url-ctx');
    if (urlCtxEl && typeof location !== 'undefined') {
      const ctx = getCurrentExportContext();
      const nodeDisplay = ctx.nodeName && ctx.nodeName !== '未指定类目'
        ? `${ctx.nodeName} (${ctx.nodeId})`
        : ctx.nodeId;
      urlCtxEl.textContent = `页面当前：${ctx.market} ｜ ${ctx.yearMonth} ｜ 节点: ${nodeDisplay}`;
    }

    root.getElementById('btn-start').disabled = active;
    syncContinueControls();

    root.getElementById('btn-pause').disabled = !active || session.status === 'stopping';
    root.getElementById('btn-pause').textContent = session.pause ? '继续' : '暂停';
    root.getElementById('btn-stop').disabled = !active;

    const hasData = items.length > 0;
    root.getElementById('btn-report').disabled = !hasData;
    root.getElementById('btn-html').disabled = !hasData || active;
    root.getElementById('btn-csv').disabled = !hasData || active;
    root.getElementById('btn-json').disabled = !hasData || active;
    root.getElementById('btn-clear').disabled = !hasData || active;

    updateCaptureNoticeUI();
  }

  function applyPanelPosition() {
    if (!host) return;
    if (panelPos.left === null) {
      host.style.left = 'auto';
      host.style.right = '14px';
    } else {
      host.style.right = 'auto';
      host.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, panelPos.left))}px`;
    }
    host.style.top = `${Math.max(0, Math.min(window.innerHeight - 38, panelPos.top))}px`;
  }

  function makeDraggable() {
    const bar = root.getElementById('panel-header');
    const panel = root.getElementById('panel');
    let drag = null;

    bar.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const rect = host.getBoundingClientRect();
      host.style.right = 'auto';
      host.style.left = `${rect.left}px`;
      host.style.top = `${rect.top}px`;
      drag = { id: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const w = panel.offsetWidth || 380;
      const left = Math.max(0, Math.min(window.innerWidth - Math.min(w, 80), e.clientX - drag.dx));
      const top = Math.max(0, Math.min(window.innerHeight - 36, e.clientY - drag.dy));
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
      panelPos.left = left;
      panelPos.top = top;
      positionCaptureNotice();
    });
    const endDrag = () => {
      if (drag) {
        drag = null;
        savePos();
        positionCaptureNotice();
      }
    };
    bar.addEventListener('pointerup', endDrag);
    bar.addEventListener('pointercancel', endDrag);
  }

  function buildUI() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'ss-comp-lookup-analyzer-host';
    Object.assign(host.style, { position: 'fixed', zIndex: '2147483647' });
    applyPanelPosition();

    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
<style>
:host { all: initial; color-scheme: light; font: 12.5px/1.48 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'PingFang SC', 'Helvetica Neue', sans-serif; }
* { box-sizing: border-box; }
#panel {
  position: relative; z-index: 5;
  width: 404px; max-width: calc(100vw - 20px); max-height: calc(100vh - 28px);
  display: flex; flex-direction: column; overflow: hidden;
  background: rgba(255, 255, 255, 0.96); backdrop-filter: saturate(180%) blur(20px);
  color: #1d1d1f; border: 1px solid rgba(0, 0, 0, 0.1); border-radius: 12px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.14), 0 2px 10px rgba(0, 0, 0, 0.05);
}
#panel.collapsed { width: auto; min-width: 248px; }
#panel.collapsed #panel-body { display: none; }
#panel-header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 9px 12px; background: #f5f5f7; cursor: move; user-select: none;
  border-bottom: 1px solid #e5e5ea; font-weight: 600; font-size: 13px; color: #1d1d1f;
}
#panel.collapsed #panel-header { border-bottom: none; }
.header-right { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
.status-pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; font-weight: 600; background: #e8e8ed; color: #515154; }
.status-pill.st-running { background: #e3f7e8; color: #1d7a36; }
.status-pill.st-paused { background: #fff4d4; color: #9a6700; }
.status-pill.st-stopping { background: #ffe5e5; color: #c41e1e; }
#panel-body { padding: 10px 12px; overflow: auto; background: #ffffff; }
.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
.field { display: flex; flex-direction: column; gap: 3px; }
.field label { font-size: 11px; color: #6e6e73; font-weight: 500; }
.field.full { grid-column: 1 / -1; }
.inline-pair { display: flex; gap: 5px; align-items: center; }
select, input[type="number"], input[type="text"] {
  width: 100%; background: #ffffff; color: #1d1d1f;
  border: 1px solid #d2d2d7; border-radius: 7px; padding: 5px 7px; font: inherit;
  transition: border-color .15s, box-shadow .15s;
}
select:focus, input[type="number"]:focus, input[type="text"]:focus {
  outline: none; border-color: #0071e3; box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.16);
}
input.input-error { border-color: #d70015 !important; box-shadow: 0 0 0 3px rgba(215, 0, 21, 0.14) !important; }
.field-err { font-size: 11px; color: #d70015; margin-top: 2px; font-weight: 500; }
.url-ctx { font-size: 11px; color: #6e6e73; margin-bottom: 7px; padding: 4px 7px; background: #f5f5f7; border-radius: 6px; border: 1px solid #e5e5ea; overflow-wrap: anywhere; }
.inline-pair input[type="number"] { width: 60px; text-align: center; }
button {
  padding: 6px 10px; border: 1px solid #d2d2d7; background: #f5f5f7; color: #1d1d1f;
  border-radius: 7px; cursor: pointer; font: inherit; font-weight: 500;
  transition: background-color .15s, border-color .15s, opacity .15s;
}
button:hover:not(:disabled) { background: #e8e8ed; }
button:disabled { opacity: 0.42; cursor: default; }
button.primary { background: #0071e3; border-color: #0071e3; color: #ffffff; font-weight: 600; }
button.primary:hover:not(:disabled) { background: #0077ed; }
button.accent { background: #e8f2ff; border-color: #b6d6ff; color: #0066cc; font-weight: 600; }
button.accent:hover:not(:disabled) { background: #d8eaff; }
button.danger { background: #fff0ef; border-color: #ffc9c4; color: #d70015; font-weight: 500; }
button.danger:hover:not(:disabled) { background: #ffe2e0; }
button.tiny { font-size: 12px; padding: 1px 8px; min-width: 26px; background: #ffffff; }
.btn-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; align-items: center; }
.btn-row button { flex: 1 1 auto; }
.continue-inline {
  display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: #515154;
  background: #f5f5f7; border: 1px solid #d2d2d7; border-radius: 7px; padding: 2px 6px;
}
.continue-inline[hidden] { display: none; }
.continue-inline input[type="number"] { width: 48px; padding: 2px 4px; text-align: center; border-radius: 5px; }
.metrics-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; margin-top: 9px; }
.metric-card { background: #fbfbfd; border: 1px solid #e5e5ea; padding: 6px 8px; border-radius: 8px; }
.metric-card span { display: block; font-size: 10.5px; color: #6e6e73; }
.metric-card strong { display: block; font-size: 15px; color: #1d1d1f; margin-top: 1px; font-weight: 700; }
#st-note { margin-top: 7px; font-size: 11px; color: #0066cc; font-weight: 500; overflow-wrap: anywhere; }
#ss-logs {
  margin-top: 7px; height: 104px; overflow: auto; padding: 6px 8px;
  background: #f5f5f7; border: 1px solid #e5e5ea; border-radius: 7px;
  font: 10.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
#ss-logs .err { color: #d70015; }
#ss-logs .warn { color: #b25000; }
#ss-logs .info { color: #3a3a3c; }
#mini-badge { font-size: 11px; color: #0066cc; font-weight: 600; display: none; }
#panel.collapsed #mini-badge { display: inline; }
#panel.collapsed #st-badge { display: none; }

/* ===== Modal Overlay (Apple Light Mode, Wide Adaptive) ===== */
#ss-modal {
  position: fixed; inset: 0; z-index: 10;
  background: rgba(0, 0, 0, 0.34); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 20px 24px;
}
#ss-modal[hidden] { display: none; }
#ss-modal-card {
  width: calc(100vw - 48px); max-width: 1720px;
  height: calc(100vh - 44px); max-height: calc(100vh - 44px);
  display: flex; flex-direction: column; overflow: hidden;
  background: rgba(255, 255, 255, 0.98); color: #1d1d1f;
  border: 1px solid rgba(0, 0, 0, 0.08); border-radius: 14px;
  box-shadow: 0 24px 68px rgba(0, 0, 0, 0.22), 0 4px 16px rgba(0, 0, 0, 0.08);
}
#ss-modal-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 13px 20px; background: #fbfbfd; border-bottom: 1px solid #e5e5ea;
}
#ss-modal-title { font-size: 16px; font-weight: 700; color: #1d1d1f; letter-spacing: -0.01em; }
#ss-modal-sub { font-size: 12px; color: #6e6e73; margin-top: 2px; }
.modal-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pill-group { display: inline-flex; background: #ececf0; border: 1px solid #dcdce1; border-radius: 8px; padding: 2px; gap: 2px; }
.pill-group button { border: none; background: transparent; color: #515154; padding: 4px 11px; font-size: 12px; border-radius: 6px; font-weight: 500; }
.pill-group button.active { background: #ffffff; color: #0071e3; font-weight: 600; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12); }
#ss-modal-body { padding: 16px 20px; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; gap: 14px; background: #f5f5f7; flex: 1; }
#ss-modal-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 11px 20px; background: #fbfbfd; border-top: 1px solid #e5e5ea;
}
.foot-continue-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.foot-continue-input {
  display: inline-flex; align-items: center; gap: 5px;
  background: #ffffff; border: 1px solid #d2d2d7; border-radius: 7px; padding: 3px 8px;
  font-size: 12px; color: #1d1d1f;
}
.foot-continue-input input[type="number"] {
  width: 54px; padding: 2px 4px; text-align: center; border-radius: 5px;
}
.remain-hint { font-size: 11.5px; color: #6e6e73; font-weight: 500; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.kpi-card { background: #ffffff; border: 1px solid #e5e5ea; border-radius: 10px; padding: 11px 13px; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03); }
.kpi-label { font-size: 11.5px; color: #6e6e73; font-weight: 500; }
.kpi-val { font-size: 22px; font-weight: 700; color: #1d1d1f; margin: 3px 0; letter-spacing: -0.02em; }
.kpi-val.accent-blue { color: #0071e3; }
.kpi-val.accent-green { color: #1d7a36; }
.kpi-unit { font-size: 11.5px; font-weight: 500; color: #6e6e73; }
.kpi-sub { font-size: 11px; color: #6e6e73; }

.modal-section { background: #ffffff; border: 1px solid #e5e5ea; border-radius: 10px; padding: 13px 16px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.03); }
.sec-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 9px; }
.sec-head h3 { margin: 0; font-size: 14px; font-weight: 600; color: #1d1d1f; }
.sec-note { font-size: 11.5px; color: #6e6e73; }

.table-wrap { width: 100%; overflow-x: auto; }
.dist-table { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: auto; }
.dist-table th, .dist-table td { padding: 7px 9px; border-bottom: 1px solid #ececf0; text-align: left; }
.dist-table th { color: #515154; font-weight: 600; background: #fbfbfd; border-top: 1px solid #e5e5ea; border-bottom: 1px solid #e5e5ea; white-space: nowrap; }
.dist-table tbody tr:hover { background: #f8f9fb; }
.dist-table th.num, .dist-table td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.col-label { font-weight: 500; color: #1d1d1f; white-space: nowrap; max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
.strong-num { font-weight: 700; color: #1d1d1f; }
.bar-col, .bar-cell { width: 12%; min-width: 78px; }
.bar-top { display: flex; justify-content: flex-end; font-size: 11.5px; margin-bottom: 3px; font-variant-numeric: tabular-nums; color: #515154; }
.sales-pct { color: #1d7a36; font-weight: 600; }
.bar-track { height: 6px; background: #ececf0; border-radius: 999px; overflow: hidden; }
.bar-fill { height: 100%; border-radius: 999px; }
.bar-asin { background: #8e8e93; }
.bar-sales { background: #34c759; }

.sub-details { margin-top: 10px; }
.sub-details summary { cursor: pointer; font-size: 12px; color: #0071e3; font-weight: 600; user-select: none; }
.matrix-table { margin-top: 8px; }
.matrix-cell { border-left: 1px solid #ececf0; }
.mc-sales { font-weight: 600; color: #1d1d1f; }
.mc-pct { font-size: 11px; color: #1d7a36; font-weight: 500; }
.mc-cnt { font-size: 10.5px; color: #6e6e73; }
.muted-cell { color: #aeaeb2; }
.top-table { margin-top: 8px; }
.title-cell { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #3a3a3c; }
.brand-tag { display: inline-block; background: #e8f2ff; color: #0066cc; padding: 1px 5px; border-radius: 4px; font-size: 10.5px; font-weight: 600; margin-right: 4px; }
.asin-link { color: #0071e3; text-decoration: none; font-family: ui-monospace, SFMono-Regular, monospace; font-weight: 500; }
.asin-link:hover { text-decoration: underline; }
/* ===== Standalone Window Guard Modal ===== */
#ss-window-guard {
  position: fixed; inset: 0; z-index: 10;
  background: rgba(0, 0, 0, 0.34); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
#ss-window-guard[hidden] { display: none; }
#ss-wg-card {
  width: min(460px, 92vw);
  background: rgba(255, 255, 255, 0.98); color: #1d1d1f;
  border: 1px solid rgba(0, 0, 0, 0.09); border-radius: 14px;
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.22); overflow: hidden;
}
#ss-wg-body { padding: 18px 20px 14px; }
#ss-wg-title { font-size: 16px; font-weight: 700; color: #1d1d1f; margin-bottom: 8px; }
#ss-wg-desc { font-size: 12.5px; color: #3a3a3c; line-height: 1.55; }
#ss-wg-extra { margin-top: 8px; font-size: 11.5px; color: #6e6e73; background: #f5f5f7; padding: 7px 9px; border-radius: 7px; border: 1px solid #e5e5ea; }
#ss-wg-actions { display: flex; flex-direction: column; gap: 7px; padding: 12px 20px 16px; background: #fbfbfd; border-top: 1px solid #e5e5ea; }
#ss-wg-actions button { width: 100%; padding: 8px 12px; }

/* ===== Adaptive Capture Reminder Overlay (Option A · Apple Glass) ===== */
@keyframes ssNoticePulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.35); opacity: 0.45; }
}
@keyframes ssNoticeShimmer {
  0% { transform: translateX(-60%); }
  100% { transform: translateX(260%); }
}
#ss-capture-notice {
  position: fixed; z-index: 1; pointer-events: none;
  transition: left 0.16s ease-out, top 0.16s ease-out;
}
#ss-capture-notice[hidden] { display: none; }
#ss-cn-card {
  position: relative; width: 480px; max-width: calc(100vw - 40px);
  padding: 20px 26px 18px; border-radius: 18px;
  border: 1px solid rgba(0, 0, 0, 0.09);
  background: rgba(255, 255, 255, 0.90);
  backdrop-filter: saturate(180%) blur(18px);
  box-shadow: 0 22px 54px rgba(15, 23, 42, 0.14), 0 4px 16px rgba(15, 23, 42, 0.06);
  text-align: center; pointer-events: none;
}
#ss-cn-hide {
  position: absolute; top: 12px; right: 14px; pointer-events: auto;
  padding: 3px 9px; border-radius: 7px; font-size: 11px; font-weight: 500;
  background: rgba(0, 0, 0, 0.04); border: 1px solid transparent; color: #64748b;
}
#ss-cn-hide:hover { background: rgba(0, 0, 0, 0.08); color: #1d1d1f; }
#ss-cn-pill {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
  background: #ecfdf5; color: #15803d; font-variant-numeric: tabular-nums;
}
#ss-cn-dot {
  width: 8px; height: 8px; border-radius: 999px; background: #22c55e;
  animation: ssNoticePulse 1.6s ease-in-out infinite;
}
#ss-cn-title {
  margin-top: 12px; font-size: 22px; line-height: 1.35; font-weight: 800;
  letter-spacing: -0.02em; color: #1d1d1f;
}
#ss-cn-sub { margin-top: 6px; font-size: 12px; line-height: 1.45; color: #6e6e73; }
.ss-cn-track {
  position: relative; margin-top: 15px; height: 6px; width: 100%;
  border-radius: 999px; background: #e5e7eb; overflow: hidden;
}
#ss-cn-bar {
  position: relative; height: 100%; width: 12%; border-radius: 999px;
  background: #0071e3; transition: width 0.3s ease; overflow: hidden;
}
#ss-cn-bar::after {
  content: ''; position: absolute; inset: 0; width: 40%;
  background: rgba(255, 255, 255, 0.45);
  animation: ssNoticeShimmer 1.8s ease-in-out infinite;
}
#ss-capture-notice.is-paused #ss-cn-pill { background: #fef3c7; color: #b45309; }
#ss-capture-notice.is-paused #ss-cn-dot { background: #f59e0b; animation: none; }
#ss-capture-notice.is-paused #ss-cn-bar { background: #f59e0b; }
#ss-capture-notice.is-paused #ss-cn-bar::after,
#ss-capture-notice.is-stopping #ss-cn-bar::after { animation: none; display: none; }
#ss-capture-notice-restore {
  position: fixed; right: 16px; bottom: 16px; z-index: 2; pointer-events: auto;
  padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
  background: rgba(255, 255, 255, 0.94); color: #1d1d1f;
  border: 1px solid rgba(0, 0, 0, 0.12);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}
#ss-capture-notice-restore[hidden] { display: none; }
#ss-capture-notice-restore:hover { background: #ffffff; }
</style>

<div id="panel" class="${panelPos.collapsed ? 'collapsed' : ''}">
  <div id="panel-header">
    <span>查竞品多维分析 · v${VERSION}</span>
    <span class="header-right">
      <span id="mini-badge">空闲</span>
      <span id="st-badge" class="status-pill">空闲</span>
      <button id="btn-toggle" class="tiny" type="button" title="最小化 / 展开">${panelPos.collapsed ? '+' : '−'}</button>
    </span>
  </div>
  <div id="panel-body">
    <div id="cfg-url-ctx" class="url-ctx"></div>
    <div class="form-grid">
      <div class="field">
        <label for="cfg-market">站点选择</label>
        <select id="cfg-market">
          ${MARKET_OPTIONS.map(o => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="cfg-month">月份选择</label>
        <select id="cfg-month">
          ${buildMonthOptions().map(o => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`).join('')}
        </select>
      </div>
      <div class="field full">
        <label for="cfg-node-id">节点 ID（纯数字，留空保持当前类目）</label>
        <input id="cfg-node-id" type="text" inputmode="numeric" pattern="[0-9]*" placeholder="如：318250011">
        <div id="cfg-node-err" class="field-err" hidden></div>
      </div>
      <div class="field">
        <label for="cfg-new-months">新品定义</label>
        <select id="cfg-new-months">
          <option value="1">1 个月</option>
          <option value="3">3 个月</option>
          <option value="6">6 个月</option>
          <option value="12">12 个月</option>
        </select>
      </div>
      <div class="field">
        <label for="cfg-page-size">分页器（每页条数）</label>
        <select id="cfg-page-size">
          <option value="20">20 条/页</option>
          <option value="60">60 条/页</option>
          <option value="100">100 条/页</option>
        </select>
      </div>
      <div class="field">
        <label for="cfg-page-count">翻页数量（页/次）</label>
        <input id="cfg-page-count" type="number" min="1" max="50" value="${prefs.pageCount}">
      </div>
      <div class="field">
        <label for="cfg-delay-min">页间延迟（秒）</label>
        <div class="inline-pair">
          <input id="cfg-delay-min" type="number" min="1" max="30" value="${prefs.delayMin}">
          <span>~</span>
          <input id="cfg-delay-max" type="number" min="1" max="60" value="${prefs.delayMax}">
        </div>
      </div>
      <div class="field full">
        <label for="cfg-sort-field">排序方法 & 方向</label>
        <div class="inline-pair">
          <select id="cfg-sort-field" style="flex:1">
            ${SORT_OPTIONS.map(o => `<option value="${escHtml(o.value)}">${escHtml(o.label)}</option>`).join('')}
          </select>
          <select id="cfg-sort-desc" style="width:76px">
            <option value="desc">降序</option>
            <option value="asc">升序</option>
          </select>
        </div>
      </div>
    </div>

    <div class="btn-row">
      <button id="btn-start" class="primary" type="button">开始抓取</button>
      <div id="cfg-continue-wrap" class="continue-inline" hidden>
        <span>续抓</span>
        <input id="cfg-continue-count" type="number" min="1" max="50" value="${prefs.pageCount}">
        <span>页</span>
      </div>
      <button id="btn-continue" class="accent" type="button" disabled>继续翻页</button>
    </div>
    <div class="btn-row">
      <button id="btn-pause" type="button" disabled>暂停</button>
      <button id="btn-stop" class="danger" type="button" disabled>停止</button>
      <button id="btn-report" type="button" disabled>查看分析弹窗</button>
    </div>
    <div class="btn-row">
      <button id="btn-html" class="accent" type="button" disabled>导出 HTML 报告</button>
      <button id="btn-csv" type="button" disabled>导出 CSV</button>
      <button id="btn-json" type="button" disabled>导出 JSON</button>
      <button id="btn-clear" type="button" disabled>清空</button>
    </div>

    <div class="metrics-3">
      <div class="metric-card"><span>已抓页数</span><strong id="m-pages">0</strong></div>
      <div class="metric-card"><span>去重 ASIN</span><strong id="m-asins">0</strong></div>
      <div class="metric-card"><span>子体销量合计</span><strong id="m-sales">0</strong></div>
    </div>

    <div id="st-note">就绪</div>
    <div id="ss-logs"></div>
  </div>
</div>

<div id="ss-modal" hidden>
  <div id="ss-modal-card">
    <div id="ss-modal-head">
      <div>
        <div id="ss-modal-title">卖家精灵查竞品 · 多维销量贡献分析</div>
        <div id="ss-modal-sub"></div>
      </div>
      <div class="modal-controls">
        <span style="font-size:12px;color:#6e6e73;font-weight:500;">新品定义：</span>
        <div id="ss-modal-new-pills" class="pill-group">
          <button type="button" data-months="1">1个月</button>
          <button type="button" data-months="3">3个月</button>
          <button type="button" data-months="6">6个月</button>
          <button type="button" data-months="12">12个月</button>
        </div>
        <button id="ss-modal-refmode" type="button" title="切换新品计算基准日期：数据月月末 或 今天"></button>
        <button id="ss-modal-close" class="danger" type="button">关闭</button>
      </div>
    </div>
    <div id="ss-modal-body"></div>
    <div id="ss-modal-foot">
      <div class="foot-continue-group">
        <label class="foot-continue-input">
          <span>续抓页数</span>
          <input id="ss-modal-continue-count" type="number" min="1" max="50" value="${prefs.pageCount}">
          <span>页</span>
        </label>
        <button id="ss-modal-continue" class="primary" type="button">同设置继续翻页</button>
        <span id="ss-modal-remain-hint" class="remain-hint"></span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button id="ss-modal-copy-md" type="button">复制 Markdown 摘要</button>
        <button id="ss-modal-html" class="accent" type="button">导出 HTML 报告</button>
        <button id="ss-modal-csv" type="button">导出 CSV</button>
        <button id="ss-modal-json" type="button">导出 JSON</button>
        <button id="ss-modal-close-2" type="button">关闭</button>
      </div>
    </div>
  </div>
</div>

<div id="ss-window-guard" hidden>
  <div id="ss-wg-card">
    <div id="ss-wg-body">
      <div id="ss-wg-title">请把当前页面拖出为独立窗口再点开始吧～</div>
      <div id="ss-wg-desc">切换到同窗口的其他标签页时，浏览器会自动降频后台定时器并暂停界面渲染，容易导致翻页等待变慢或 DOM 同步异常。将本页拖出为单独窗口（或点击下方一键弹出）后即可稳定抓取。</div>
      <div id="ss-wg-extra"></div>
    </div>
    <div id="ss-wg-actions">
      <button id="ss-wg-popup" class="primary" type="button">一键弹出独立窗口</button>
      <button id="ss-wg-confirm" class="accent" type="button">我已拖出独立窗口，立即开始</button>
      <button id="ss-wg-cancel" type="button">取消</button>
    </div>
  </div>
</div>

<div id="ss-capture-notice" hidden>
  <div id="ss-cn-card">
    <button id="ss-cn-hide" type="button" title="本次抓取暂时隐藏">隐藏</button>
    <div id="ss-cn-pill">
      <span id="ss-cn-dot"></span>
      <span id="ss-cn-pill-text">抓取运行中</span>
    </div>
    <div id="ss-cn-title">正在抓取，请勿切换其他标签页</div>
    <div id="ss-cn-sub">后台切页会触发浏览器降频，保持当前窗口在前台可避免抓取卡顿或超时</div>
    <div class="ss-cn-track">
      <div id="ss-cn-bar"></div>
    </div>
  </div>
</div>
<button id="ss-capture-notice-restore" type="button" hidden>显示抓取提醒</button>
`;

    document.body.appendChild(host);

    // Sync initial preference values
    root.getElementById('cfg-market').value = MARKET_OPTIONS.some(o => o.value === prefs.market) ? prefs.market : '__keep__';
    const monthSelect = root.getElementById('cfg-month');
    const hasMonthOpt = Array.from(monthSelect.options).some(o => o.value === prefs.month);
    monthSelect.value = hasMonthOpt ? prefs.month : '__keep__';
    root.getElementById('cfg-node-id').value = prefs.nodeId || '';
    root.getElementById('cfg-new-months').value = String(prefs.newMonths);
    root.getElementById('cfg-page-size').value = String(prefs.pageSize);
    root.getElementById('cfg-page-count').value = String(prefs.pageCount);
    root.getElementById('cfg-sort-field').value = prefs.sortField;
    root.getElementById('cfg-sort-desc').value = prefs.sortDesc ? 'desc' : 'asc';
    root.getElementById('cfg-delay-min').value = String(prefs.delayMin);
    root.getElementById('cfg-delay-max').value = String(prefs.delayMax);

    for (const id of ['cfg-market', 'cfg-month', 'cfg-new-months', 'cfg-page-size', 'cfg-page-count', 'cfg-sort-field', 'cfg-sort-desc', 'cfg-delay-min', 'cfg-delay-max']) {
      root.getElementById(id).addEventListener('change', () => {
        readConfigFromPanel();
        updatePanelUI();
        if (!root.getElementById('ss-modal').hidden) renderReportModalContent();
      });
    }

    const nodeIdInp = root.getElementById('cfg-node-id');
    nodeIdInp.addEventListener('input', () => {
      const res = validateNodeId(nodeIdInp.value);
      showNodeIdError(res.ok ? '' : res.error);
    });
    nodeIdInp.addEventListener('change', () => {
      const res = validateNodeId(nodeIdInp.value);
      if (res.ok) {
        prefs.nodeId = res.value;
        nodeIdInp.value = res.value;
        showNodeIdError('');
        savePrefs();
      } else {
        showNodeIdError(res.error);
      }
    });

    root.getElementById('btn-toggle').onclick = () => {
      panelPos.collapsed = !panelPos.collapsed;
      root.getElementById('panel').classList.toggle('collapsed', panelPos.collapsed);
      root.getElementById('btn-toggle').textContent = panelPos.collapsed ? '+' : '−';
      savePos();
      positionCaptureNotice();
    };
    root.getElementById('btn-start').onclick = () => void startCapture();
    root.getElementById('btn-continue').onclick = () => void continueCapture(session.continueCount);

    const bindContinueInput = (inp) => {
      if (!inp) return;
      const apply = (strictMin) => {
        const rem = getRemainingPages();
        if (rem === 0) {
          session.continueCount = 0;
          syncContinueControls();
          return;
        }
        const raw = inp.value.trim();
        if (!strictMin && raw === '') return;
        const maxAllowed = rem !== null ? rem : 50;
        const parsed = Math.floor(Number(raw));
        if (!strictMin && Number.isFinite(parsed) && parsed >= 1 && parsed <= maxAllowed) {
          session.continueCount = parsed;
          const other = inp.id === 'cfg-continue-count'
            ? root.getElementById('ss-modal-continue-count')
            : root.getElementById('cfg-continue-count');
          if (other) other.value = String(parsed);
          const hint = root.getElementById('ss-modal-remain-hint');
          const mBtn = root.getElementById('ss-modal-continue');
          const pBtn = root.getElementById('btn-continue');
          const nextStart = session.lastPage + 1;
          const nextEnd = session.lastPage + parsed;
          if (pBtn && session.lastPage > 0) pBtn.textContent = `继续翻页 (+${parsed}页)`;
          if (mBtn && session.lastPage > 0) mBtn.textContent = `同设置继续抓取 (+${parsed} 页 · 第 ${nextStart}–${nextEnd} 页)`;
          if (hint && rem !== null) hint.textContent = `剩余 ${rem} 页（本次将抓第 ${nextStart}–${nextEnd} 页）`;
          return;
        }
        session.continueCount = clampContinuePages(raw);
        syncContinueControls();
      };
      inp.addEventListener('input', () => apply(false));
      inp.addEventListener('change', () => apply(true));
      inp.addEventListener('blur', () => apply(true));
    };
    bindContinueInput(root.getElementById('cfg-continue-count'));
    bindContinueInput(root.getElementById('ss-modal-continue-count'));

    root.getElementById('btn-pause').onclick = togglePause;
    root.getElementById('btn-stop').onclick = stopCapture;
    root.getElementById('btn-report').onclick = openReportModal;
    root.getElementById('btn-html').onclick = exportHTML;
    root.getElementById('btn-csv').onclick = exportCSV;
    root.getElementById('btn-json').onclick = exportJSON;
    root.getElementById('btn-clear').onclick = clearSession;

    // Modal controls
    root.getElementById('ss-modal-close').onclick = closeReportModal;
    root.getElementById('ss-modal-close-2').onclick = closeReportModal;
    root.getElementById('ss-modal').addEventListener('click', e => {
      if (e.target.id === 'ss-modal') closeReportModal();
    });
    root.getElementById('ss-modal-new-pills').addEventListener('click', e => {
      const btn = e.target.closest('button[data-months]');
      if (!btn) return;
      prefs.newMonths = Number(btn.dataset.months);
      root.getElementById('cfg-new-months').value = String(prefs.newMonths);
      savePrefs();
      renderReportModalContent();
    });
    root.getElementById('ss-modal-refmode').onclick = () => {
      prefs.refDateMode = prefs.refDateMode === 'month' ? 'today' : 'month';
      savePrefs();
      renderReportModalContent();
    };
    root.getElementById('ss-modal-continue').onclick = () => {
      const requested = root.getElementById('ss-modal-continue-count')?.value ?? session.continueCount;
      closeReportModal();
      void continueCapture(requested);
    };
    root.getElementById('ss-modal-html').onclick = exportHTML;
    root.getElementById('ss-modal-csv').onclick = exportCSV;
    root.getElementById('ss-modal-json').onclick = exportJSON;
    root.getElementById('ss-modal-copy-md').onclick = async () => {
      const items = [...session.itemsByAsin.values()];
      const a = computeAnalytics(items, prefs.newMonths, prefs.refDateMode, session.sourceUrl || location.href);
      const md = buildMarkdownSummary(a);
      try {
        await navigator.clipboard.writeText(md);
        log('I', '已复制 Markdown 分析摘要到剪贴板');
      } catch {
        log('W', '剪贴板复制失败，请检查浏览器权限');
      }
    };

    // Standalone window guard controls
    root.getElementById('ss-wg-popup').onclick = () => {
      savePrefs();
      const winName = `ss_cl_standalone_${Date.now()}`;
      const pop = window.open(location.href, winName, 'popup=yes,width=1480,height=920');
      if (!pop) {
        log('W', '浏览器拦截了弹窗，请允许本网站弹窗或手动将当前标签页拖出为独立窗口');
        const extra = root.getElementById('ss-wg-extra');
        if (extra) extra.textContent = '⚠️ 浏览器拦截了弹窗：请手动将本标签页拖出为独立窗口，然后点击下方「我已拖出独立窗口，立即开始」。';
        return;
      }
      closeWindowGuardDialog();
      log('I', '已为您弹出独立窗口，请在新窗口中点击「开始抓取」');
    };
    root.getElementById('ss-wg-confirm').onclick = () => {
      window.name = `ss_cl_standalone_${Date.now()}`;
      closeWindowGuardDialog();
      void startCapture(true);
    };
    root.getElementById('ss-wg-cancel').onclick = closeWindowGuardDialog;
    root.getElementById('ss-window-guard').addEventListener('click', e => {
      if (e.target.id === 'ss-window-guard') closeWindowGuardDialog();
    });

    root.getElementById('ss-cn-hide').onclick = () => {
      session.noticeHiddenByUser = true;
      updateCaptureNoticeUI();
    };
    root.getElementById('ss-capture-notice-restore').onclick = () => {
      session.noticeHiddenByUser = false;
      updateCaptureNoticeUI();
    };

    makeDraggable();
    window.addEventListener('resize', () => {
      applyPanelPosition();
      positionCaptureNotice();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && runPromise) {
        log('W', '检测到当前标签页切入后台，建议保持独立窗口前台可见以免浏览器降频');
      }
    });
    updatePanelUI();
    log('I', `v${VERSION} 就绪｜页面打开即自动监听返回，可设置站点/月份/节点ID/分页/排序后开始抓取`);
    setTimeout(passiveBootstrapFromDom, 450);
  }

  function boot() {
    installNetworkHooks();
    installUrlChangeWatcher();
    initTabPresenceChannel();
    if (typeof document === 'undefined') return;
    if (!document.body) {
      window.addEventListener('DOMContentLoaded', buildUI, { once: true });
    } else {
      buildUI();
    }
  }

  // Optional hook for Node.js unit verification
  if (typeof globalThis !== 'undefined' && typeof globalThis.__SS_CL_TEST_HOOK__ === 'function') {
    globalThis.__SS_CL_TEST_HOOK__({
      parseNumber,
      parseSalesValue,
      normalizeProfitValue,
      detectBatchProfitMultiplier,
      parseDateStr,
      normalizeFulfillment,
      normalizeSellerGroup,
      normalizeSizeTier,
      sizeTierLabel,
      validateNodeId,
      buildMonthOptions,
      readCurrentUrlFilters,
      isStandaloneWindow,
      getRemainingPages,
      clampContinuePages,
      normalizeApiItems,
      extractRowsAndMetaFromJson,
      mergePageData,
      computeAnalytics,
      buildMarkdownSummary,
      csvSafeCell,
      formatYearMonthCompact,
      cleanNodeChineseName,
      extractNodeNameFromApiJson,
      buildExportFilename,
      formatAsinExportRecord,
      buildAsinCsvContent,
      buildStandaloneHtmlReport,
      extractQuerySignature,
      detectQueryChange,
      computeCaptureNoticePosition
    });
    return;
  }

  boot();
})();
