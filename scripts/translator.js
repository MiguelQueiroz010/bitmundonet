/**
 * BitMundo / Bit.Raiden - Automatic Multi-Language Translation Engine
 * Wraps Google Translate Element behind a custom cyberpunk glassmorphism UI,
 * manages domain-safe googtrans cookies, ?lang= handoff, PJAX re-sync,
 * and a non-intrusive first-visit language suggestion toast.
 */
(function () {
  'use strict';

  if (window.__BM_TRANSLATOR_LOADED__) {
    if (window.BitMundoTranslator && typeof window.BitMundoTranslator.initUI === 'function') {
      window.BitMundoTranslator.initUI();
    }
    return;
  }
  window.__BM_TRANSLATOR_LOADED__ = true;

  const pathnameLower = (window.location.pathname || '').toLowerCase();
  if (pathnameLower.includes('admin_login') || pathnameLower.includes('admin_dashboard')) {
    return;
  }

  const STORAGE_KEY = 'bitmundo_lang';
  const PROMPT_DISMISSED_KEY = 'bitmundo_lang_prompt_dismissed';
  const REGION_CACHE_KEY = 'bitmundo_region_cache';
  const REGION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

  const PRIMARY_LANGUAGES = [
    { code: 'pt', short: 'PT', label: 'Português', sub: 'Original (BR)', flag: '🇧🇷' },
    { code: 'en', short: 'EN', label: 'English', sub: 'Inglês', flag: '🇺🇸' },
    { code: 'es', short: 'ES', label: 'Español', sub: 'Espanhol', flag: '🇪🇸' },
    { code: 'ja', short: 'JA', label: '日本語', sub: 'Japonês', flag: '🇯🇵' },
    { code: 'fr', short: 'FR', label: 'Français', sub: 'Francês', flag: '🇫🇷' },
    { code: 'de', short: 'DE', label: 'Deutsch', sub: 'Alemão', flag: '🇩🇪' },
    { code: 'it', short: 'IT', label: 'Italiano', sub: 'Italiano', flag: '🇮🇹' },
    { code: 'ru', short: 'RU', label: 'Русский', sub: 'Russo', flag: '🇷🇺' },
    { code: 'ko', short: 'KO', label: '한국어', sub: 'Coreano', flag: '🇰🇷' },
    { code: 'zh-CN', short: 'ZH', label: '中文 (简体)', sub: 'Chinês', flag: '🇨🇳' }
  ];

  const EXTENDED_LANGUAGES = [
    { code: 'zh-TW', short: 'ZH-TW', label: '中文 (繁體)', sub: 'Chinês Tradicional', flag: '🇹🇼' },
    { code: 'ar', short: 'AR', label: 'العربية', sub: 'Árabe', flag: '🇸🇦' },
    { code: 'hi', short: 'HI', label: 'हिन्दी', sub: 'Hindi', flag: '🇮🇳' },
    { code: 'nl', short: 'NL', label: 'Nederlands', sub: 'Holandês', flag: '🇳🇱' },
    { code: 'pl', short: 'PL', label: 'Polski', sub: 'Polonês', flag: '🇵🇱' },
    { code: 'tr', short: 'TR', label: 'Türkçe', sub: 'Turco', flag: '🇹🇷' },
    { code: 'uk', short: 'UK', label: 'Українська', sub: 'Ucraniano', flag: '🇺🇦' },
    { code: 'vi', short: 'VI', label: 'Tiếng Việt', sub: 'Vietnamita', flag: '🇻🇳' },
    { code: 'id', short: 'ID', label: 'Bahasa Indonesia', sub: 'Indonésio', flag: '🇮🇩' },
    { code: 'th', short: 'TH', label: 'ไทย', sub: 'Tailandês', flag: '🇹🇭' },
    { code: 'sv', short: 'SV', label: 'Svenska', sub: 'Sueco', flag: '🇸🇪' },
    { code: 'cs', short: 'CS', label: 'Čeština', sub: 'Tcheco', flag: '🇨🇿' },
    { code: 'ro', short: 'RO', label: 'Română', sub: 'Romeno', flag: '🇷🇴' },
    { code: 'hu', short: 'HU', label: 'Magyar', sub: 'Húngaro', flag: '🇭🇺' },
    { code: 'el', short: 'EL', label: 'Ελληνικά', sub: 'Grego', flag: '🇬🇷' },
    { code: 'he', short: 'HE', label: 'עברית', sub: 'Hebraico', flag: '🇮🇱' }
  ];

  const ALL_LANGUAGES = [...PRIMARY_LANGUAGES, ...EXTENDED_LANGUAGES];
  const LANG_MAP = new Map(ALL_LANGUAGES.map((l) => [l.code.toLowerCase(), l]));

  const TOAST_COPY = {
    en: { auto: 'Auto-translated to English', orig: 'Original PT-BR' },
    es: { auto: 'Traducido automáticamente al Español', orig: 'Original PT-BR' },
    ja: { auto: '日本語に自動翻訳されました', orig: 'Original PT-BR' },
    fr: { auto: 'Traduit automatiquement en Français', orig: 'Original PT-BR' },
    de: { auto: 'Automatisch auf Deutsch übersetzt', orig: 'Original PT-BR' },
    it: { auto: 'Tradotto automaticamente in Italiano', orig: 'Original PT-BR' },
    ru: { auto: 'Автоматически переведено на русский', orig: 'Original PT-BR' },
    ko: { auto: '한국어로 자동 번역됨', orig: 'Original PT-BR' },
    'zh-CN': { auto: '已自动翻译为简体中文', orig: 'Original PT-BR' }
  };

  const PT_COUNTRIES = new Set(['BR', 'PT', 'AO', 'MZ', 'CV', 'GW', 'ST', 'TL', 'MO']);
  const ES_COUNTRIES = new Set([
    'ES', 'MX', 'AR', 'CO', 'CL', 'PE', 'VE', 'EC', 'GT', 'CU',
    'BO', 'DO', 'HN', 'PY', 'SV', 'NI', 'CR', 'PA', 'UY', 'PR', 'GQ'
  ]);
  const FR_COUNTRIES = new Set([
    'FR', 'LU', 'MC', 'SN', 'CI', 'CM', 'MG', 'ML', 'BF', 'NE',
    'TD', 'GN', 'RW', 'BI', 'BJ', 'TG', 'CF', 'CG', 'GA', 'DJ', 'KM', 'HT'
  ]);
  const DE_COUNTRIES = new Set(['DE', 'AT', 'LI']);
  const IT_COUNTRIES = new Set(['IT', 'SM', 'VA']);
  const RU_COUNTRIES = new Set(['RU', 'BY', 'KZ', 'KG']);
  const AR_COUNTRIES = new Set([
    'SA', 'AE', 'EG', 'MA', 'DZ', 'IQ', 'JO', 'KW', 'QA', 'LB', 'TN', 'OM', 'BH', 'LY', 'YE'
  ]);
  const EN_COUNTRIES = new Set(['US', 'GB', 'AU', 'NZ', 'IE', 'ZA', 'PH', 'NG', 'KE', 'JM', 'TT', 'GH']);
  const DIRECT_COUNTRY_LANG = {
    JP: 'ja',
    KR: 'ko',
    CN: 'zh-CN',
    TW: 'zh-TW',
    HK: 'zh-TW',
    NL: 'nl',
    PL: 'pl',
    TR: 'tr',
    UA: 'uk',
    VN: 'vi',
    ID: 'id',
    TH: 'th',
    SE: 'sv',
    CZ: 'cs',
    RO: 'ro',
    HU: 'hu',
    GR: 'el',
    IL: 'he'
  };

  const PT_TIMEZONES = new Set([
    'America/Sao_Paulo', 'America/Fortaleza', 'America/Recife', 'America/Belem',
    'America/Manaus', 'America/Cuiaba', 'America/Campo_Grande', 'America/Porto_Velho',
    'America/Boa_Vista', 'America/Rio_Branco', 'America/Maceio', 'America/Bahia',
    'America/Araguaina', 'America/Santarem', 'America/Noronha',
    'Europe/Lisbon', 'Atlantic/Azores', 'Atlantic/Madeira',
    'Africa/Luanda', 'Africa/Maputo', 'Atlantic/Cape_Verde'
  ]);

  const TZ_TO_REGION = {
    'Asia/Tokyo': { country: 'JP', lang: 'ja' },
    'Asia/Seoul': { country: 'KR', lang: 'ko' },
    'Asia/Shanghai': { country: 'CN', lang: 'zh-CN' },
    'Asia/Taipei': { country: 'TW', lang: 'zh-TW' },
    'Europe/Madrid': { country: 'ES', lang: 'es' },
    'America/Mexico_City': { country: 'MX', lang: 'es' },
    'America/Bogota': { country: 'CO', lang: 'es' },
    'America/Lima': { country: 'PE', lang: 'es' },
    'America/Santiago': { country: 'CL', lang: 'es' },
    'Europe/Paris': { country: 'FR', lang: 'fr' },
    'Europe/Berlin': { country: 'DE', lang: 'de' },
    'Europe/Rome': { country: 'IT', lang: 'it' },
    'Europe/Moscow': { country: 'RU', lang: 'ru' },
    'Europe/London': { country: 'GB', lang: 'en' },
    'America/New_York': { country: 'US', lang: 'en' },
    'America/Chicago': { country: 'US', lang: 'en' },
    'America/Denver': { country: 'US', lang: 'en' },
    'America/Los_Angeles': { country: 'US', lang: 'en' }
  };

  function isSearchBot() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    return /bot|crawl|spider|slurp|mediapartners|adsbot|lighthouse|googleother|bingpreview|facebookexternalhit|duckduckbot|yandex/i.test(ua);
  }

  function resolveLangFromCountry(countryCode, browserLangRaw) {
    const cc = String(countryCode || '').trim().toUpperCase();
    const browserLower = String(browserLangRaw || '').trim().toLowerCase();
    const browserNorm = normalizeLang(browserLangRaw);

    if (PT_COUNTRIES.has(cc)) return 'pt';
    if (cc === 'CA') return browserLower.startsWith('fr') ? 'fr' : 'en';
    if (cc === 'CH') {
      if (browserLower.startsWith('fr')) return 'fr';
      if (browserLower.startsWith('it')) return 'it';
      return 'de';
    }
    if (cc === 'BE') return browserLower.startsWith('nl') ? 'nl' : 'fr';
    if (cc === 'SG') return browserLower.startsWith('zh') ? 'zh-CN' : 'en';
    if (cc === 'IN') return browserLower.startsWith('hi') ? 'hi' : 'en';

    if (ES_COUNTRIES.has(cc)) return 'es';
    if (FR_COUNTRIES.has(cc)) return 'fr';
    if (DE_COUNTRIES.has(cc)) return 'de';
    if (IT_COUNTRIES.has(cc)) return 'it';
    if (RU_COUNTRIES.has(cc)) return 'ru';
    if (AR_COUNTRIES.has(cc)) return 'ar';
    if (DIRECT_COUNTRY_LANG[cc]) return DIRECT_COUNTRY_LANG[cc];

    if (EN_COUNTRIES.has(cc)) {
      return browserNorm && browserNorm !== 'pt' ? browserNorm : 'en';
    }
    return browserNorm && browserNorm !== 'pt' ? browserNorm : 'en';
  }

  function detectRegionFromTimezone() {
    const browserRaw = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    let tz = '';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch (e) {}

    if (tz) {
      if (PT_TIMEZONES.has(tz)) return { country: 'BR', lang: 'pt', source: 'timezone' };
      if (tz.startsWith('America/Argentina/')) return { country: 'AR', lang: 'es', source: 'timezone' };
      if (TZ_TO_REGION[tz]) return { ...TZ_TO_REGION[tz], source: 'timezone' };
    }

    const browserNorm = normalizeLang(browserRaw);
    if (browserNorm === 'pt') return { country: 'BR', lang: 'pt', source: 'locale' };
    if (browserNorm) return { country: '', lang: browserNorm, source: 'locale' };
    return { country: 'BR', lang: 'pt', source: 'default' };
  }

  async function fetchGeoIpWithTimeout(url, timeoutMs = 2500) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
      if (!resp.ok) return null;
      const data = await resp.json();
      const cc = data && typeof data.country === 'string' ? data.country.trim().toUpperCase() : '';
      return /^[A-Z]{2}$/.test(cc) ? cc : null;
    } catch (e) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function detectVisitorRegion() {
    try {
      const rawCache = localStorage.getItem(REGION_CACHE_KEY);
      if (rawCache) {
        const cached = JSON.parse(rawCache);
        if (cached && cached.lang && typeof cached.ts === 'number' && (Date.now() - cached.ts) < REGION_CACHE_TTL_MS) {
          return { country: cached.country || '', lang: cached.lang, source: 'cache' };
        }
      }
    } catch (e) {}

    const browserRaw = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    let country = await fetchGeoIpWithTimeout('https://api.country.is/', 2500);
    if (!country) {
      country = await fetchGeoIpWithTimeout('https://get.geojs.io/v1/ip/country.json', 2500);
    }

    if (country) {
      const lang = resolveLangFromCountry(country, browserRaw);
      try {
        localStorage.setItem(REGION_CACHE_KEY, JSON.stringify({ country, lang, ts: Date.now() }));
      } catch (e) {}
      return { country, lang, source: 'geoip' };
    }

    return detectRegionFromTimezone();
  }

  function getNativeLang() {
    const htmlLang = (document.documentElement.lang || '').toLowerCase();
    return htmlLang.startsWith('en') ? 'en' : 'pt';
  }

  function normalizeLang(raw) {
    if (!raw) return null;
    const cleaned = String(raw).trim();
    if (!cleaned) return null;
    const lower = cleaned.toLowerCase().replace(/_/g, '-');

    if (LANG_MAP.has(lower)) return LANG_MAP.get(lower).code;
    if (lower === 'zh' || lower === 'zh-hans' || lower.startsWith('zh-hans-') || lower === 'zh-sg') return 'zh-CN';
    if (lower === 'zh-hant' || lower.startsWith('zh-hant-') || lower === 'zh-hk' || lower === 'zh-mo') return 'zh-TW';
    if (lower === 'iw') return 'he';

    const base = lower.split('-')[0];
    if (LANG_MAP.has(base)) return LANG_MAP.get(base).code;
    return null;
  }

  function getLangInfo(code) {
    const norm = normalizeLang(code) || getNativeLang();
    return LANG_MAP.get(norm.toLowerCase()) || PRIMARY_LANGUAGES[0];
  }

  function getCookieDomains() {
    const host = window.location.hostname || '';
    if (!host || host === 'localhost' || host === '127.0.0.1' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      return [null];
    }
    const parts = host.split('.').filter(Boolean);
    const domains = [null, host];
    if (parts.length >= 2) {
      const rootDomain = '.' + parts.slice(-2).join('.');
      if (!domains.includes(rootDomain)) domains.push(rootDomain);
    }
    return domains;
  }

  function getCookieLang() {
    const match = document.cookie.match(/(?:^|;\s*)googtrans=([^;]+)/);
    if (!match) return null;
    try {
      const val = decodeURIComponent(match[1]);
      const segs = val.split('/').filter(Boolean);
      if (segs.length >= 2) {
        return normalizeLang(segs[segs.length - 1]);
      }
    } catch (e) {}
    return null;
  }

  function setGoogTransCookie(src, target) {
    const value = encodeURIComponent(`/${src}/${target}`);
    getCookieDomains().forEach((domain) => {
      const domainAttr = domain ? `; domain=${domain}` : '';
      document.cookie = `googtrans=${value}; path=/${domainAttr}; SameSite=Lax`;
    });
  }

  function clearGoogTransCookie() {
    getCookieDomains().forEach((domain) => {
      const domainAttr = domain ? `; domain=${domain}` : '';
      document.cookie = `googtrans=; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}; SameSite=Lax`;
    });
  }

  function getStoredLang() {
    try {
      return normalizeLang(localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      return null;
    }
  }

  function saveStoredLang(code) {
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch (e) {}
  }

  function getActiveLang() {
    const nativeLang = getNativeLang();
    const cookieLang = getCookieLang();
    if (cookieLang) return cookieLang;
    const stored = getStoredLang();
    if (stored) {
      if (nativeLang === 'en' && stored === 'pt') return 'en';
      return stored;
    }
    return nativeLang;
  }

  function isPageTranslated() {
    const cls = document.documentElement.classList;
    return cls.contains('translated-ltr') || cls.contains('translated-rtl') || !!getCookieLang();
  }

  function injectStyles() {
    if (document.getElementById('bm-translator-style')) return;
    const style = document.createElement('style');
    style.id = 'bm-translator-style';
    style.textContent = `
      /* Suppress Google Translate default banner, tooltips & highlight */
      .goog-te-banner-frame,
      iframe.goog-te-banner-frame,
      .goog-te-banner-frame.skiptranslate,
      iframe.skiptranslate,
      .VIpgJd-ZVi9od-ORHb-OEVmcd,
      .VIpgJd-ZVi9od-aZ2wEe-wOHMyf,
      .VIpgJd-ZVi9od-l4eHX-hSRGPd,
      #goog-gt-tt,
      .goog-te-balloon-frame,
      .goog-tooltip,
      .goog-tooltip:hover,
      #google_translate_element {
        display: none !important;
        visibility: hidden !important;
        height: 0 !important;
        width: 0 !important;
        overflow: hidden !important;
      }
      html, body {
        top: 0px !important;
      }
      .goog-text-highlight {
        background-color: transparent !important;
        box-shadow: none !important;
        border: none !important;
      }
      font[style] {
        background-color: transparent !important;
        box-shadow: none !important;
      }

      /* Navbar Language Switcher */
      .bm-lang-switcher {
        position: relative;
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
      }
      .bm-lang-btn {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.45rem 0.8rem;
        border-radius: 99px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(59, 130, 246, 0.35);
        color: #f3f4f6;
        font-family: 'Inter', system-ui, sans-serif;
        font-size: 0.82rem;
        font-weight: 700;
        cursor: pointer;
        transition: all 0.2s ease;
        line-height: 1;
        white-space: nowrap;
      }
      .bm-lang-btn:hover,
      .bm-lang-switcher.open .bm-lang-btn {
        background: rgba(59, 130, 246, 0.16);
        border-color: #60a5fa;
        color: #ffffff;
        box-shadow: 0 0 15px rgba(59, 130, 246, 0.3);
      }
      .bm-lang-switcher .nav-chevron {
        transition: transform 0.2s ease;
        opacity: 0.75;
      }
      .bm-lang-switcher.open .nav-chevron {
        transform: rotate(180deg);
        opacity: 1;
      }
      .bm-lang-menu {
        position: absolute;
        top: calc(100% + 10px);
        right: 0;
        width: 280px;
        max-width: calc(100vw - 24px);
        background: rgba(10, 11, 18, 0.97);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: 1px solid rgba(59, 130, 246, 0.35);
        border-radius: 14px;
        padding: 0.7rem;
        box-shadow: 0 20px 40px rgba(0, 0, 0, 0.8), 0 0 25px rgba(59, 130, 246, 0.22);
        opacity: 0;
        pointer-events: none;
        visibility: hidden;
        transform: translateY(-6px) scale(0.98);
        transition: opacity 0.18s ease, transform 0.18s ease, visibility 0.18s;
        z-index: 1200;
        display: flex;
        flex-direction: column;
        gap: 0.45rem;
        user-select: none;
      }
      .bm-lang-switcher.open .bm-lang-menu {
        opacity: 1;
        pointer-events: auto;
        visibility: visible;
        transform: translateY(0) scale(1);
      }
      .bm-lang-search {
        width: 100%;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 8px;
        padding: 0.45rem 0.65rem;
        color: #f3f4f6;
        font-size: 0.8rem;
        outline: none;
      }
      .bm-lang-search:focus {
        border-color: #60a5fa;
        box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.2);
      }
      .bm-lang-list {
        display: flex;
        flex-direction: column;
        gap: 0.2rem;
        max-height: 250px;
        overflow-y: auto;
      }
      .bm-lang-list::-webkit-scrollbar { width: 4px; }
      .bm-lang-list::-webkit-scrollbar-thumb { background: rgba(59, 130, 246, 0.35); border-radius: 4px; }
      .bm-lang-option {
        display: flex;
        align-items: center;
        gap: 0.6rem;
        width: 100%;
        padding: 0.45rem 0.6rem;
        border-radius: 8px;
        border: 1px solid transparent;
        background: transparent;
        color: #e5e7eb;
        text-align: left;
        cursor: pointer;
        font-family: 'Inter', system-ui, sans-serif;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      .bm-lang-option:hover {
        background: rgba(59, 130, 246, 0.16);
        border-color: rgba(59, 130, 246, 0.4);
        color: #ffffff;
      }
      .bm-lang-option.active {
        background: rgba(59, 130, 246, 0.22);
        border-color: #3b82f6;
        color: #ffffff;
      }
      .bm-lang-flag { font-size: 1.05rem; line-height: 1; flex-shrink: 0; }
      .bm-lang-texts { display: flex; flex-direction: column; min-width: 0; flex: 1; }
      .bm-lang-name { font-size: 0.82rem; font-weight: 600; line-height: 1.2; }
      .bm-lang-sub { font-size: 0.68rem; color: #9ca3af; line-height: 1.15; }
      .bm-lang-check { font-size: 0.75rem; color: #60a5fa; font-weight: 700; }
      .bm-lang-more-btn {
        background: rgba(255, 255, 255, 0.04);
        border: 1px dashed rgba(255, 255, 255, 0.16);
        color: #93c5fd;
        border-radius: 8px;
        padding: 0.4rem 0.6rem;
        font-size: 0.74rem;
        font-weight: 600;
        cursor: pointer;
        text-align: center;
      }
      .bm-lang-more-btn:hover {
        background: rgba(59, 130, 246, 0.14);
        border-color: rgba(59, 130, 246, 0.45);
      }
      .bm-lang-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        padding-top: 0.4rem;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 0.66rem;
        color: #9ca3af;
      }
      .bm-lang-en-link {
        color: #60a5fa;
        text-decoration: none;
        font-weight: 600;
        white-space: nowrap;
      }
      .bm-lang-en-link:hover { text-decoration: underline; color: #93c5fd; }

      /* Mobile Drawer Language Accordion */
      .mobile-lang-group { display: flex; flex-direction: column; width: 100%; }
      .mobile-lang-sub {
        max-height: 0;
        overflow: hidden;
        transition: max-height 0.35s ease;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.4rem;
        padding-left: 0.75rem;
        border-left: 2px solid rgba(59, 130, 246, 0.3);
        margin-left: 0.75rem;
        margin-top: 0.2rem;
      }
      .mobile-lang-group.open .mobile-lang-sub { max-height: 520px; padding-top: 0.3rem; padding-bottom: 0.3rem; }
      .mobile-lang-group.open .mobile-chevron { transform: rotate(180deg); }
      .bm-mobile-lang-item {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        padding: 0.5rem 0.6rem;
        border-radius: 6px;
        color: #f3f4f6;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 0.8rem;
        cursor: pointer;
        text-align: left;
      }
      .bm-mobile-lang-item.active {
        background: rgba(59, 130, 246, 0.22);
        border-color: #3b82f6;
        color: #93c5fd;
      }

      /* Standalone Tool Pill Dropdown */
      #bitmundo-tool-lang-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      #bitmundo-tool-lang-menu {
        position: absolute;
        top: calc(100% + 8px);
        left: 0;
        width: 265px;
        max-width: calc(100vw - 24px);
        background: rgba(10, 11, 18, 0.97);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(59, 130, 246, 0.4);
        border-radius: 14px;
        padding: 0.65rem;
        box-shadow: 0 18px 36px rgba(0, 0, 0, 0.82), 0 0 22px rgba(59, 130, 246, 0.24);
        display: none;
        flex-direction: column;
        gap: 0.4rem;
        z-index: 2147483647;
      }
      #bitmundo-tool-lang-wrap.open #bitmundo-tool-lang-menu {
        display: flex;
      }

      /* First-visit Language Suggestion Toast */
      #bm-lang-toast {
        position: fixed;
        right: 16px;
        bottom: 84px;
        z-index: 100001;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: calc(100vw - 32px);
        padding: 10px 14px;
        border-radius: 12px;
        background: rgba(10, 12, 22, 0.95);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(59, 130, 246, 0.45);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65), 0 0 18px rgba(59, 130, 246, 0.22);
        color: #f3f4f6;
        font: 500 13px/1.35 'Inter', system-ui, sans-serif;
      }
      #bm-lang-toast .bm-toast-btn {
        background: #3b82f6;
        color: #ffffff;
        border: none;
        border-radius: 8px;
        padding: 6px 11px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      #bm-lang-toast .bm-toast-btn:hover { background: #2563eb; }
      #bm-lang-toast .bm-toast-close {
        background: transparent;
        border: none;
        color: #9ca3af;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
        padding: 2px 4px;
      }
      #bm-lang-toast .bm-toast-close:hover { color: #ffffff; }

      @media (max-width: 768px) {
        .bm-lang-btn {
          padding: 0.38rem 0.62rem;
          font-size: 0.76rem;
        }
        .bm-lang-menu {
          right: -12px;
        }
        #bm-lang-toast {
          bottom: 76px;
          right: 12px;
          left: 12px;
          justify-content: space-between;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  let gtLoaded = false;
  let gtLoading = false;

  function ensureGoogleTranslateLoaded() {
    if (gtLoaded || gtLoading) return;
    if (window.google && window.google.translate && window.google.translate.TranslateElement) {
      gtLoaded = true;
      return;
    }

    gtLoading = true;
    const nativeLang = getNativeLang();

    if (!document.getElementById('google_translate_element') && document.body) {
      const container = document.createElement('div');
      container.id = 'google_translate_element';
      container.className = 'notranslate';
      container.setAttribute('translate', 'no');
      container.setAttribute('aria-hidden', 'true');
      document.body.appendChild(container);
    }

    window.googleTranslateElementInit = function () {
      try {
        if (!document.getElementById('google_translate_element') && document.body) {
          const container = document.createElement('div');
          container.id = 'google_translate_element';
          container.className = 'notranslate';
          container.setAttribute('translate', 'no');
          document.body.appendChild(container);
        }
        new window.google.translate.TranslateElement(
          {
            pageLanguage: nativeLang,
            autoDisplay: false
          },
          'google_translate_element'
        );
        gtLoaded = true;
        gtLoading = false;
      } catch (e) {
        gtLoading = false;
      }
    };

    if (!document.getElementById('bm-google-translate-script')) {
      const s = document.createElement('script');
      s.id = 'bm-google-translate-script';
      s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
      s.async = true;
      s.onerror = () => { gtLoading = false; };
      (document.head || document.documentElement).appendChild(s);
    }
  }

  function triggerGoogleCombo(targetLang, opts = {}) {
    const allowReload = opts.allowReload !== false;
    let attempts = 0;
    const maxAttempts = 40; // 4s total

    const timer = setInterval(() => {
      attempts++;
      const combo = document.querySelector('select.goog-te-combo');
      if (combo) {
        clearInterval(timer);
        const optionExists = Array.from(combo.options || []).some((o) => o.value === targetLang);
        if (optionExists || targetLang) {
          combo.value = targetLang;
          combo.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
      if (attempts >= maxAttempts) {
        clearInterval(timer);
        if (allowReload && !window.__BM_TR_RELOADED__) {
          window.__BM_TR_RELOADED__ = true;
          window.location.reload();
        }
      }
    }, 100);
  }

  function applyLanguage(rawTarget, opts = {}) {
    const targetLang = normalizeLang(rawTarget);
    if (!targetLang) return;

    const nativeLang = getNativeLang();
    saveStoredLang(targetLang);

    // Case 1: Native English (/en/) page
    if (nativeLang === 'en') {
      if (targetLang === 'pt') {
        clearGoogTransCookie();
        const ptAlt = document.querySelector('link[rel="alternate"][hreflang="pt-BR"]');
        window.location.href = (ptAlt && ptAlt.href) ? ptAlt.href : '/';
        return;
      }
      if (targetLang === 'en') {
        const wasTranslated = isPageTranslated();
        clearGoogTransCookie();
        updateAllBadges('en');
        if (wasTranslated) {
          window.location.reload();
        }
        return;
      }
      setGoogTransCookie('en', targetLang);
      updateAllBadges(targetLang);
      ensureGoogleTranslateLoaded();
      triggerGoogleCombo(targetLang, opts);
      return;
    }

    // Case 2: Native PT-BR page
    if (targetLang === 'pt') {
      const wasTranslated = isPageTranslated();
      clearGoogTransCookie();
      updateAllBadges('pt');
      if (wasTranslated) {
        window.location.reload();
      }
      return;
    }

    setGoogTransCookie('pt', targetLang);
    updateAllBadges(targetLang);
    ensureGoogleTranslateLoaded();
    triggerGoogleCombo(targetLang, opts);
  }

  function protectNoTranslate(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const selectors = [
      'pre',
      'code',
      '.brand-area',
      '#bm-lang-switcher',
      '#bm-mobile-lang-group',
      '#bitmundo-tool-lang-wrap',
      '#bm-lang-toast',
      '#google_translate_element'
    ];
    root.querySelectorAll(selectors.join(', ')).forEach((el) => {
      if (!el.classList.contains('notranslate')) el.classList.add('notranslate');
      if (el.getAttribute('translate') !== 'no') el.setAttribute('translate', 'no');
    });
  }

  function updateAllBadges(activeCode) {
    const info = getLangInfo(activeCode || getActiveLang());
    document.querySelectorAll('.bm-lang-code').forEach((el) => {
      el.textContent = info.short;
    });
    document.querySelectorAll('.bm-lang-active-flag').forEach((el) => {
      el.textContent = info.flag;
    });
    document.querySelectorAll('.bm-lang-option, .bm-mobile-lang-item').forEach((btn) => {
      const isAct = (btn.getAttribute('data-lang') || '').toLowerCase() === info.code.toLowerCase();
      btn.classList.toggle('active', isAct);
      const check = btn.querySelector('.bm-lang-check');
      if (check) check.textContent = isAct ? '✓' : '';
    });
  }

  let showExtendedInMenu = false;

  function renderLanguageList(listEl, searchTerm = '', includeExtended = false) {
    if (!listEl) return;
    const activeCode = getActiveLang();
    const q = (searchTerm || '').trim().toLowerCase();
    const pool = q || includeExtended ? ALL_LANGUAGES : PRIMARY_LANGUAGES;

    const filtered = q
      ? pool.filter(
          (l) =>
            l.label.toLowerCase().includes(q) ||
            l.sub.toLowerCase().includes(q) ||
            l.code.toLowerCase().includes(q)
        )
      : pool;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div style="padding:0.6rem;text-align:center;font-size:0.75rem;color:#9ca3af;">Nenhum idioma encontrado</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((l) => {
        const isAct = l.code.toLowerCase() === activeCode.toLowerCase();
        return `
          <button type="button" class="bm-lang-option ${isAct ? 'active' : ''}" data-lang="${l.code}" role="menuitem">
            <span class="bm-lang-flag">${l.flag}</span>
            <span class="bm-lang-texts">
              <span class="bm-lang-name">${l.label}</span>
              <span class="bm-lang-sub">${l.sub}</span>
            </span>
            <span class="bm-lang-check">${isAct ? '✓' : ''}</span>
          </button>
        `;
      })
      .join('');

    if (!q && !includeExtended) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'bm-lang-more-btn';
      moreBtn.textContent = '+ Mais idiomas / More languages';
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showExtendedInMenu = true;
        renderLanguageList(listEl, '', true);
      });
      listEl.appendChild(moreBtn);
    }

    listEl.querySelectorAll('.bm-lang-option').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const code = btn.getAttribute('data-lang');
        closeAllMenus();
        applyLanguage(code);
      });
    });
  }

  function renderMobileDrawerList() {
    const mobileList = document.getElementById('bm-mobile-lang-list');
    if (!mobileList) return;
    const activeCode = getActiveLang();

    mobileList.innerHTML = PRIMARY_LANGUAGES.map((l) => {
      const isAct = l.code.toLowerCase() === activeCode.toLowerCase();
      return `
        <button type="button" class="bm-mobile-lang-item ${isAct ? 'active' : ''}" data-lang="${l.code}">
          <span>${l.flag}</span>
          <span>${l.label}</span>
        </button>
      `;
    }).join('');

    mobileList.querySelectorAll('.bm-mobile-lang-item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const code = btn.getAttribute('data-lang');
        applyLanguage(code);
      });
    });
  }

  function closeAllMenus() {
    const navWrap = document.getElementById('bm-lang-switcher');
    const navBtn = document.getElementById('bm-lang-trigger');
    if (navWrap) navWrap.classList.remove('open');
    if (navBtn) navBtn.setAttribute('aria-expanded', 'false');

    const toolWrap = document.getElementById('bitmundo-tool-lang-wrap');
    const toolBtn = document.getElementById('bitmundo-tool-lang-btn');
    if (toolWrap) toolWrap.classList.remove('open');
    if (toolBtn) toolBtn.setAttribute('aria-expanded', 'false');
  }

  function bindNavbarSwitcher() {
    const wrap = document.getElementById('bm-lang-switcher');
    const trigger = document.getElementById('bm-lang-trigger');
    const listEl = document.getElementById('bm-lang-list');
    const searchEl = document.getElementById('bm-lang-search');

    if (wrap && trigger && listEl && !wrap.dataset.bmBound) {
      wrap.dataset.bmBound = '1';
      renderLanguageList(listEl, '', showExtendedInMenu);

      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isOpen = wrap.classList.contains('open');
        closeAllMenus();
        if (!isOpen) {
          wrap.classList.add('open');
          trigger.setAttribute('aria-expanded', 'true');
          if (searchEl) {
            searchEl.value = '';
            renderLanguageList(listEl, '', showExtendedInMenu);
            setTimeout(() => searchEl.focus(), 30);
          }
        }
      });

      if (searchEl) {
        searchEl.addEventListener('click', (e) => e.stopPropagation());
        searchEl.addEventListener('input', () => {
          renderLanguageList(listEl, searchEl.value, showExtendedInMenu);
        });
      }
    }

    const mobileGroup = document.getElementById('bm-mobile-lang-group');
    const mobileTrigger = document.getElementById('bm-mobile-lang-trigger');
    if (mobileGroup && mobileTrigger && !mobileGroup.dataset.bmBound) {
      mobileGroup.dataset.bmBound = '1';
      renderMobileDrawerList();
      mobileTrigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        mobileGroup.classList.toggle('open');
      });
    }
  }

  function bindStandaloneToolSwitcher() {
    const wrap = document.getElementById('bitmundo-tool-lang-wrap');
    const btn = document.getElementById('bitmundo-tool-lang-btn');
    const listEl = document.getElementById('bitmundo-tool-lang-list');
    const searchEl = document.getElementById('bitmundo-tool-lang-search');
    if (!wrap || !btn || !listEl || wrap.dataset.bmBound) return;

    wrap.dataset.bmBound = '1';
    renderLanguageList(listEl, '', showExtendedInMenu);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isOpen = wrap.classList.contains('open');
      closeAllMenus();
      if (!isOpen) {
        wrap.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
        if (searchEl) {
          searchEl.value = '';
          renderLanguageList(listEl, '', showExtendedInMenu);
        }
      }
    });

    if (searchEl) {
      searchEl.addEventListener('click', (e) => e.stopPropagation());
      searchEl.addEventListener('input', () => {
        renderLanguageList(listEl, searchEl.value, showExtendedInMenu);
      });
    }
  }

  function initUI() {
    injectStyles();
    protectNoTranslate(document);
    bindNavbarSwitcher();
    bindStandaloneToolSwitcher();
    updateAllBadges(getActiveLang());
  }

  function showAutoTranslatedToast(targetCode, countryCode) {
    try {
      if (localStorage.getItem(PROMPT_DISMISSED_KEY) === '1') return;
    } catch (e) {}

    const info = getLangInfo(targetCode);
    const copy = TOAST_COPY[targetCode] || {
      auto: `Auto-translated to ${info.label}`,
      orig: 'Original PT-BR'
    };
    const regionTag = countryCode ? ` (${countryCode})` : '';

    const mountToast = () => {
      if (!document.body || document.getElementById('bm-lang-toast')) return;
      const toast = document.createElement('div');
      toast.id = 'bm-lang-toast';
      toast.className = 'notranslate';
      toast.setAttribute('translate', 'no');
      toast.setAttribute('role', 'region');
      toast.setAttribute('aria-label', 'Region auto-translation notice');

      toast.innerHTML = `
        <span>${info.flag} ${copy.auto}${regionTag}</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="bm-toast-btn" id="bm-toast-revert">${copy.orig}</button>
          <button type="button" class="bm-toast-close" id="bm-toast-dismiss" aria-label="Dismiss">&times;</button>
        </div>
      `;

      document.body.appendChild(toast);

      toast.querySelector('#bm-toast-revert').addEventListener('click', () => {
        toast.remove();
        applyLanguage('pt');
      });

      toast.querySelector('#bm-toast-dismiss').addEventListener('click', () => {
        try { localStorage.setItem(PROMPT_DISMISSED_KEY, '1'); } catch (e) {}
        toast.remove();
      });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountToast);
    } else {
      mountToast();
    }
  }

  async function autoDetectRegionAndTranslate(hadUrlLang) {
    if (isSearchBot()) return;
    if (hadUrlLang) return;
    if (getNativeLang() !== 'pt') return;
    if (getCookieLang() || getStoredLang()) return;

    const region = await detectVisitorRegion();
    if (!region || !region.lang) return;

    // If user manually chose a language while GeoIP was in flight, respect that choice
    if (getCookieLang() || getStoredLang()) return;

    if (region.lang === 'pt') {
      saveStoredLang('pt');
      return;
    }

    const applyDetected = () => {
      applyLanguage(region.lang, { allowReload: false });
      showAutoTranslatedToast(region.lang, region.country);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', applyDetected);
    } else {
      applyDetected();
    }
  }

  function boot() {
    injectStyles();

    const nativeLang = getNativeLang();
    let hadUrlLang = false;

    try {
      const url = new URL(window.location.href);
      const urlLang = normalizeLang(url.searchParams.get('lang'));
      if (urlLang) {
        hadUrlLang = true;
        saveStoredLang(urlLang);
        if (urlLang === nativeLang) {
          clearGoogTransCookie();
        } else if (nativeLang === 'pt' || urlLang !== 'pt') {
          setGoogTransCookie(nativeLang, urlLang);
        }
        if (window.location.protocol !== 'file:' && window.history && window.history.replaceState) {
          url.searchParams.delete('lang');
          const clean = url.pathname + (url.search ? url.search : '') + (url.hash ? url.hash : '');
          window.history.replaceState(window.history.state, '', clean);
        }
      }
    } catch (e) {}

    const active = getActiveLang();
    if (active && active !== nativeLang && !(nativeLang === 'en' && active === 'pt')) {
      setGoogTransCookie(nativeLang, active);
      const startTranslate = () => {
        ensureGoogleTranslateLoaded();
        triggerGoogleCombo(active, { allowReload: false });
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startTranslate);
      } else {
        startTranslate();
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initUI);
    } else {
      initUI();
    }

    autoDetectRegionAndTranslate(hadUrlLang);

    // Re-bind when navbar.html or tool_back_button injects DOM asynchronously
    try {
      const obs = new MutationObserver(() => {
        const navWrap = document.getElementById('bm-lang-switcher');
        const toolWrap = document.getElementById('bitmundo-tool-lang-wrap');
        if ((navWrap && !navWrap.dataset.bmBound) || (toolWrap && !toolWrap.dataset.bmBound)) {
          initUI();
        }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#bm-lang-switcher') && !e.target.closest('#bitmundo-tool-lang-wrap')) {
        closeAllMenus();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllMenus();
    });
  }

  function onPjaxSwap() {
    initUI();
    const active = getActiveLang();
    const nativeLang = getNativeLang();
    if (active && active !== nativeLang && !(nativeLang === 'en' && active === 'pt')) {
      setGoogTransCookie(nativeLang, active);
      ensureGoogleTranslateLoaded();
      triggerGoogleCombo(active, { allowReload: false });
    }
  }

  window.BitMundoTranslator = {
    setLanguage: applyLanguage,
    getLanguage: getActiveLang,
    detectRegion: detectVisitorRegion,
    resolveLangFromCountry: resolveLangFromCountry,
    initUI: initUI,
    protectNoTranslate: protectNoTranslate,
    onPjaxSwap: onPjaxSwap,
    getSupportedLanguages: () => ALL_LANGUAGES.slice()
  };

  boot();
})();
